package monitor

import (
	"context"
	"errors"
	"testing"

	"github.com/nezhahq/agent/model"
	"github.com/nezhahq/agent/pkg/monitor/nic"
	pb "github.com/nezhahq/agent/proto"
)

func TestReportConfigurationIssuesWithoutChangingCounters(t *testing.T) {
	cfg := &model.AgentConfig{NICAllowlist: map[string]bool{"missing": true, "eth0": true}, HardDrivePartitionAllowlist: []string{"/data", "/data"}}
	saved := captureMonitorTestState()
	t.Cleanup(saved.restore)
	origConn, origProcs := connStateProbe, processIDsProbe
	t.Cleanup(func() { connStateProbe, processIDsProbe = origConn, origProcs })
	failure := errors.New("fixture failure")
	connStateProbe = func(context.Context) ([]uint64, error) { return nil, failure }
	processIDsProbe = func() ([]int32, error) { return nil, failure }
	diskStateProbe = func(context.Context) (uint64, error) { return 222, failure }
	sample := nic.Sample{In: 64, Out: 17, Interfaces: map[string]nic.Counter{"eth0": {Index: 2, In: 64, Out: 17}}}
	nicStateProbe = func(context.Context) (nic.Sample, error) { return sample, nil }
	TrackNetworkSpeed(cfg)
	report := GetState(cfg, false, false).PB()
	want := uint32(pb.ConfigIssue_NIC_MISSING | pb.ConfigIssue_DISK_DUPLICATE | pb.ConfigIssue_DISK_READ_FAILED |
		pb.ConfigIssue_CONNECTION_READ_FAILED | pb.ConfigIssue_PROCESS_READ_FAILED)
	if report.ConfigIssues != want || report.NetInTransfer != 64 || report.NetOutTransfer != 17 || report.DiskUsed != 222 {
		t.Fatalf("unexpected report %v", report)
	}
	cfg.HardDrivePartitionAllowlist = nil
	diskStateProbe = func(context.Context) (uint64, error) { return 333, nil }
	nicStateProbe = func(context.Context) (nic.Sample, error) { return nic.Sample{}, failure }
	TrackNetworkSpeed(cfg)
	report = GetState(cfg, true, true).PB()
	if report.ConfigIssues != uint32(pb.ConfigIssue_NIC_READ_FAILED) || report.NetInTransfer != 64 {
		t.Fatalf("read error lost baseline or disabled probes reported errors: %v", report)
	}
	delete(cfg.NICAllowlist, "missing")
	nicStateProbe = func(context.Context) (nic.Sample, error) { return sample, nil }
	TrackNetworkSpeed(cfg)
	if GetState(cfg, true, true).ConfigIssues != 0 {
		t.Fatal("recovered sample still flagged")
	}
	stateLock.Lock()
	statDataFetchAttempts[GPU] = maxDeviceDataFetchAttempts
	statDataFetchAttempts[Temperatures] = maxDeviceDataFetchAttempts
	stateLock.Unlock()
	if GetState(cfg, true, true).ConfigIssues != 0 {
		t.Fatal("disabled GPU or temperature check reported errors")
	}
	cfg.GPU, cfg.Temperature = true, true
	done := make(chan struct{})
	temperatureUpdated = func() { close(done) }
	updateTempStatus.Store(false)
	issues := GetState(cfg, true, true).ConfigIssues
	<-done
	if issues != uint32(pb.ConfigIssue_GPU_READ_FAILED|pb.ConfigIssue_TEMPERATURE_READ_FAILED) {
		t.Fatalf("missing optional probe warnings: %d", issues)
	}
}
