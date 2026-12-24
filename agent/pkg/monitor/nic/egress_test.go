package nic

import (
	"context"
	"encoding/json"
	"net/netip"
	"reflect"
	"strings"
	"testing"

	"github.com/shirou/gopsutil/v4/net"
)

func TestEgressOnlyAnnotatesInventory(t *testing.T) {
	metadata := []net.InterfaceStat{
		{Index: 2, Name: "ens3"}, {Index: 7, Name: "wg0"}, {Index: 8, Name: "wan2"},
		{Index: 1, Name: "lo"}, {Index: 3, Name: "down0"},
	}
	counters := []net.IOCountersStat{{Name: "ens3", BytesSent: 100}, {Name: "wg0", BytesRecv: 200}, {Name: "wan2", BytesRecv: 300}}
	selection := map[string]bool{"ens3": false, "wg0": true}
	before := sampleCounters(counters, metadata, selection)
	rows := []Interface{
		{Name: "ens3", State: "up", DefaultMonitored: true},
		{Name: "wg0", State: "up", Monitored: true},
		{Name: "wan2", State: "up"},
		{Name: "lo", Kind: "loopback"}, {Name: "down0", State: "down"}, {Name: "missing"},
	}
	want := append([]Interface(nil), rows...)
	want[0].EgressIPv4 = true
	want[1].EgressIPv6 = true
	want[2].EgressIPv4 = true
	want[2].EgressIPv6 = true
	routes := publicRoutes(context.Background(), func(addr netip.Addr) int {
		switch addr.String() {
		case "1.1.1.1":
			return 2
		case "2606:4700:4700::1111":
			return 7
		default:
			return 8
		}
	})
	markEgress(rows, metadata, append(routes, egressRoute{1, false}, egressRoute{3, true}, egressRoute{0, true}))
	if !reflect.DeepEqual(rows, want) || !reflect.DeepEqual(before, sampleCounters(counters, metadata, selection)) {
		t.Fatalf("unexpected labels or selection change: %+v", rows)
	}
	data, err := json.Marshal(rows)
	if err != nil || strings.Contains(string(data), "1.1.1.1") ||
		strings.Count(string(data), "\"egress_ipv4\"") != 2 || strings.Count(string(data), "\"egress_ipv6\"") != 2 {
		t.Fatalf("unexpected metadata: %s", data)
	}
}

func TestUnavailableRouteLeavesInventoryUntouched(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	publicRoutes(ctx, func(netip.Addr) int { t.Fatal("lookup on canceled context"); return 1 })
	routes := publicRoutes(context.Background(), func(netip.Addr) int { return 0 })
	rows := []Interface{{Name: "ens3", State: "up", Monitored: true}}
	original := rows[0]
	markEgress(rows, []net.InterfaceStat{{Name: "ens3", Index: 2}}, routes)
	if len(routes) != 0 || !reflect.DeepEqual(rows[0], original) {
		t.Fatal("unavailable route should not change inventory")
	}
}
