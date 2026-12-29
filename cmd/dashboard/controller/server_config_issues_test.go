package controller

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/nezhahq/nezha/model"
	pb "github.com/nezhahq/nezha/proto"
	"github.com/stretchr/testify/require"
)

func TestConfigurationWarnings(t *testing.T) {
	now := time.Now()
	s := &model.Server{}
	state := &model.HostState{}
	rt := model.RuntimeSnapshot{State: state, Host: &model.Host{Version: "1.0.16"}, LastActive: now}
	check := func(want ...string) {
		t.Helper()
		require.ElementsMatch(t, want, serverConfigIssues(s, rt, map[uint64]*model.Service{}, now))
	}
	check()
	state.NetworkCounterEpoch = "sample"
	check("nic_empty")
	rt.Host.Version = "v1.0.5"
	check()
	rt.Host.Version = "v1.0.16"
	rt.LastActive = now.Add(-time.Hour)
	check()
	rt.LastActive = now
	state.NetworkInterfaces = []model.NetworkInterfaceSpeed{{Name: "eth0", CountersAvailable: true}}
	check()
	s.HomeNetworkInterfacesRaw = `["old0"]`
	s.ServicePreferencesRaw = `[{"service_id":99}]`
	check("services_missing", "home_missing")
	s.HomeNetworkInterfacesRaw = `["eth0"]`
	s.ServicePreferencesRaw = `[{"service_id":1,"color":"not-a-color"}]`
	check("services_invalid")
	s.ServicePreferencesRaw = "[]"
	state.ConfigIssues = uint32(pb.ConfigIssue_DISK_READ_FAILED | pb.ConfigIssue_DISK_DUPLICATE | pb.ConfigIssue_NIC_MISSING |
		pb.ConfigIssue_GPU_READ_FAILED | pb.ConfigIssue_TEMPERATURE_READ_FAILED | pb.ConfigIssue_PROCESS_READ_FAILED | pb.ConfigIssue_CONNECTION_READ_FAILED)
	check("disk_failed", "disk_duplicate", "nic_missing", "gpu_failed", "temperature_failed", "processes_failed", "connections_failed")
	decoded := model.PB2State(state.PB())
	require.Equal(t, state.ConfigIssues, decoded.ConfigIssues)
	raw, err := json.Marshal(&decoded)
	require.NoError(t, err)
	require.NotContains(t, string(raw), "config_issues")
	require.NotContains(t, string(raw), "ConfigIssues")
	state.NetworkInterfaces = nil
	state.ConfigIssues = uint32(pb.ConfigIssue_NIC_READ_FAILED)
	check("nic_failed")
	state.ConfigIssues = 0
	state.NetworkInterfaces = []model.NetworkInterfaceSpeed{{Name: "eth0"}}
	check()
}
