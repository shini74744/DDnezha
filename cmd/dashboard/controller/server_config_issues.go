package controller

import (
	"encoding/json"
	"time"

	"github.com/nezhahq/nezha/model"
	pb "github.com/nezhahq/nezha/proto"
	"github.com/nezhahq/nezha/service/singleton"
)

// Only fixed diagnostic codes leave this endpoint. It never dispatches a
// config task, reads a secret or acknowledges a previous notification.
type configReminders struct {
	Notices map[uint64]string   `json:"notices"`
	Issues  map[uint64][]string `json:"issues"`
}

func collectConfigIssues(servers []*model.Server) map[uint64][]string {
	var services map[uint64]*model.Service
	if singleton.ServiceSentinelShared != nil {
		services = make(map[uint64]*model.Service)
		for _, service := range singleton.ServiceSentinelShared.GetSortedList() {
			if service != nil {
				services[service.ID] = service
			}
		}
	}
	result := make(map[uint64][]string)
	now := time.Now()
	for _, server := range servers {
		if codes := serverConfigIssues(server, server.RuntimeSnapshot(), services, now); len(codes) != 0 {
			result[server.ID] = codes
		}
	}
	return result
}

func serverConfigIssues(s *model.Server, rt model.RuntimeSnapshot, services map[uint64]*model.Service, now time.Time) []string {
	var codes []string
	var home []string
	if raw := s.HomeNetworkInterfacesRaw; raw != "" && raw != "[]" {
		err := json.Unmarshal([]byte(raw), &home)
		normalized, invalid := model.NormalizeHomeNetworkNames(home)
		if err != nil || invalid != nil || len(normalized) != len(home) {
			codes = append(codes, "home_invalid")
			home = nil
		}
	}
	if raw := s.ServicePreferencesRaw; raw != "" && raw != "[]" {
		selected, err := s.ServicePreferences()
		if _, invalid := model.NormalizeServerServices(selected); err != nil || invalid != nil {
			codes = append(codes, "services_invalid")
		} else if services != nil {
			for _, pref := range selected {
				svc := services[pref.ServiceID]
				if svc == nil || !serviceOwnedForServer(svc, s) {
					codes = append(codes, "services_missing")
					break
				}
			}
		}
	}
	st := rt.State
	if st == nil || rt.LastActive.IsZero() || now.Sub(rt.LastActive) > model.OnlineActiveWindow {
		return codes
	}
	for _, issue := range []struct {
		flag pb.ConfigIssue
		code string
	}{
		{pb.ConfigIssue_NIC_READ_FAILED, "nic_failed"},
		{pb.ConfigIssue_NIC_MISSING, "nic_missing"},
		{pb.ConfigIssue_DISK_READ_FAILED, "disk_failed"},
		{pb.ConfigIssue_DISK_DUPLICATE, "disk_duplicate"},
		{pb.ConfigIssue_CONNECTION_READ_FAILED, "connections_failed"},
		{pb.ConfigIssue_PROCESS_READ_FAILED, "processes_failed"},
		{pb.ConfigIssue_GPU_READ_FAILED, "gpu_failed"},
		{pb.ConfigIssue_TEMPERATURE_READ_FAILED, "temperature_failed"},
	} {
		if st.ConfigIssues&uint32(issue.flag) != 0 {
			codes = append(codes, issue.code)
		}
	}
	// An empty report before the first successful sample (or on an older
	// Agent without per-interface reporting) is not a missing selection.
	if st.NetworkCounterEpoch == "" || st.ConfigIssues&uint32(pb.ConfigIssue_NIC_READ_FAILED) != 0 {
		return codes
	}
	if len(st.NetworkInterfaces) == 0 && rt.Host != nil && compareSemver(rt.Host.Version, "1.0.16") >= 0 &&
		st.ConfigIssues&uint32(pb.ConfigIssue_NIC_MISSING) == 0 && st.NetInTransfer == 0 && st.NetOutTransfer == 0 {
		codes = append(codes, "nic_empty")
	}
	if len(home) > 0 && len(st.NetworkInterfaces) < model.MaxNetworkInterfaceRates &&
		(len(st.NetworkInterfaces) > 0 || (rt.Host != nil && compareSemver(rt.Host.Version, "1.0.16") >= 0)) {
		seen := make(map[string]bool, len(st.NetworkInterfaces))
		for _, row := range st.NetworkInterfaces {
			seen[row.Name] = true
		}
		for _, name := range home {
			if !seen[name] {
				codes = append(codes, "home_missing")
				break
			}
		}
	}
	return codes
}
