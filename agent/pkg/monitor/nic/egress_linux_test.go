package nic

import (
	"context"
	"encoding/binary"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/mdlayher/netlink"
	"github.com/shirou/gopsutil/v4/net"
	"golang.org/x/sys/unix"
)

func TestRouteDeviceRequiresValidUnicast(t *testing.T) {
	for _, tt := range []struct {
		kind, family byte
		index        []byte
		want         int
	}{
		{unix.RTN_UNICAST, unix.AF_INET, binary.NativeEndian.AppendUint32(nil, 91), 91},
		{unix.RTN_UNICAST, unix.AF_INET, []byte{1}, 0},
		{unix.RTN_UNICAST, unix.AF_INET6, binary.NativeEndian.AppendUint32(nil, 91), 0},
		{unix.RTN_LOCAL, unix.AF_INET, binary.NativeEndian.AppendUint32(nil, 91), 0},
		{unix.RTN_BLACKHOLE, unix.AF_INET, binary.NativeEndian.AppendUint32(nil, 91), 0},
	} {
		attrs, err := netlink.MarshalAttributes([]netlink.Attribute{{Type: unix.RTA_OIF, Data: tt.index}})
		if err != nil {
			t.Fatal(err)
		}
		msg := netlink.Message{Header: netlink.Header{Type: unix.RTM_NEWROUTE}, Data: append(make([]byte, unix.SizeofRtMsg), attrs...)}
		msg.Data[0], msg.Data[7] = tt.family, tt.kind
		if got := routeDevice(msg, unix.AF_INET); got != tt.want {
			t.Errorf("got %d want %d", got, tt.want)
		}
	}
	if routeDevice(netlink.Message{}, unix.AF_INET) != 0 {
		t.Error("empty response produced a label")
	}
}

func TestForwardingNeedsEnabledBridgeAndMatchingRoute(t *testing.T) {
	root := t.TempDir()
	conf := filepath.Join(root, "ipv4", "conf", "br0")
	if err := os.MkdirAll(conf, 0700); err != nil {
		t.Fatal(err)
	}
	metadata := []net.InterfaceStat{
		{Name: "br0", Index: 5, Addrs: []net.InterfaceAddr{{Addr: "10.0.0.1/24"}, {Addr: "fe80::1/64"}}},
		{Name: "wan", Index: 3},
	}
	for _, tc := range []struct {
		flag, state string
		index       int
		want        []string
	}{
		{"1", "up", 3, []string{"wan"}},
		{"0", "up", 3, nil},
		{"1", "down", 3, nil},
		{"1", "up", 0, nil},
		{"1", "up", 5, nil},
		{"1", "up", 99, nil},
	} {
		if err := os.WriteFile(filepath.Join(conf, "forwarding"), []byte(tc.flag), 0600); err != nil {
			t.Fatal(err)
		}
		rows := []Interface{{Name: "br0", Kind: "bridge", State: tc.state}, {Name: "wan", State: "up"}}
		markBridgeRoutes(context.Background(), rows, metadata, root, func(dst, src netip.Addr, input int) int {
			if !dst.Is4() || input != 5 || src.String() != "10.0.0.2" || tc.flag != "1" || tc.state != "up" {
				t.Fatalf("unexpected lookup %v %v %v", dst, src, input)
			}
			return tc.index
		})
		if !slices.Equal(rows[0].ForwardTo, tc.want) {
			t.Fatalf("got %v, want %v", rows[0].ForwardTo, tc.want)
		}
	}
}

func TestBridgeSourceSkipsInvalidSubnets(t *testing.T) {
	for _, cidr := range []string{"bad", "127.0.0.1/8", "fe80::1/64", "10.0.0.1/32", "10.0.0.0/31", "::1/128"} {
		if bridgeSource(cidr).IsValid() {
			t.Fatalf("unexpected source for %s", cidr)
		}
	}
	if got := bridgeSource("fd01::1/64").String(); got != "fd01::2" {
		t.Fatal(got)
	}
}
