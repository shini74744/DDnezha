package monitor

import (
	"context"
	"github.com/hashicorp/go-uuid"
	"github.com/nezhahq/agent/model"
	"github.com/nezhahq/agent/pkg/monitor/nic"
	"github.com/nezhahq/agent/pkg/util"
	pb "github.com/nezhahq/agent/proto"
	"sort"
	"time"
)

var networkNow = time.Now

// Guarded by metricLock together with counters and the sample timestamp.
var networkSample nic.Sample
var networkCounterEpoch string
var networkInterfaceSpeeds []model.NetworkInterfaceSpeed
var networkIssues uint32

func TrackNetworkSpeed(config *model.AgentConfig) {
	var allow map[string]bool
	if config != nil {
		allow = config.NICAllowlist
	}
	current, err := nicStateProbe(context.WithValue(context.Background(), nic.NICKey, allow))
	if err != nil {
		metricLock.Lock()
		networkIssues = uint32(pb.ConfigIssue_NIC_READ_FAILED)
		for i := range networkInterfaceSpeeds {
			networkInterfaceSpeeds[i].Available = false
			networkInterfaceSpeeds[i].CountersAvailable = false
		}
		metricLock.Unlock()
		return
	}
	now := uint64(networkNow().Unix())
	metricLock.Lock()
	defer metricLock.Unlock()
	networkIssues = 0
	for name, enabled := range allow {
		if _, present := current.Interfaces[name]; enabled && !present {
			networkIssues = uint32(pb.ConfigIssue_NIC_MISSING)
			break
		}
	}
	changed := networkCounterEpoch == "" || !current.ContinuousFrom(networkSample)
	if changed {
		epoch, err := uuid.GenerateUUID()
		if err != nil {
			return
		}
		networkCounterEpoch = epoch
		netInSpeed, netOutSpeed = 0, 0
	} else if diff := util.SubUintChecked(now, lastUpdateNetStats); diff > 0 {
		netInSpeed = (current.In - netInTransfer) / diff
		netOutSpeed = (current.Out - netOutTransfer) / diff
	}
	names := make([]string, 0, len(current.Interfaces))
	for name := range current.Interfaces {
		names = append(names, name)
	}
	sort.Strings(names)
	if len(names) > 256 {
		names = names[:256]
	}
	previous := make(map[string]model.NetworkInterfaceSpeed, len(networkInterfaceSpeeds))
	for _, row := range networkInterfaceSpeeds {
		previous[row.Name] = row
	}
	rates := make([]model.NetworkInterfaceSpeed, 0, len(names))
	diff := util.SubUintChecked(now, lastUpdateNetStats)
	for _, name := range names {
		row := model.NetworkInterfaceSpeed{Name: name}
		cur := current.Interfaces[name]
		old, ok := networkSample.Interfaces[name]
		continuous := ok && cur.Index == old.Index && cur.In >= old.In && cur.Out >= old.Out
		row.InTransfer, row.OutTransfer, row.CountersAvailable = cur.In, cur.Out, true
		row.CounterEpoch = previous[name].CounterEpoch
		if !continuous || row.CounterEpoch == "" {
			row.CounterEpoch, _ = uuid.GenerateUUID()
		}
		if !changed && diff > 0 && continuous {
			row.Available = true
			row.InSpeed = (cur.In - old.In) / diff
			row.OutSpeed = (cur.Out - old.Out) / diff
		}
		rates = append(rates, row)
	}
	networkInterfaceSpeeds = rates
	networkSample = current
	netInTransfer, netOutTransfer = current.In, current.Out
	lastUpdateNetStats = now
}
