package nic

import (
	"testing"

	"github.com/shirou/gopsutil/v4/net"
)

func TestPublicAddresses(t *testing.T) {
	for _, ip := range []string{"8.8.4.4/32", "1.1.1.1", "100.128.1.1/16", "::ffff:8.8.8.8/128", "2606:4700:4700::1111/128", "2001:4860:4860::8888/64"} {
		if !publicAddress(ip) {
			t.Errorf("missed public address %q", ip)
		}
	}
	for _, ip := range []string{"", "bad", "8.8.8.8/33", "0.1.2.3", "127.0.0.1/8", "10.0.0.2/24", "172.31.1.1", "192.168.1.2",
		"100.64.0.1", "100.127.255.254/10", "169.254.1.1", "192.0.0.1", "192.0.2.1", "192.88.99.3", "198.19.0.1", "198.51.100.1",
		"203.0.113.1", "224.0.0.1", "240.0.0.1", "255.255.255.255", "::", "::1", "fe80::1%eth0", "fd00::2/64", "ff02::1",
		"::ffff:10.1.2.3", "64:ff9b::101:101", "2001::1", "2001:2::1", "2001:db8::8/64", "2002:102:304::", "3fff::1", "4000::1"} {
		if publicAddress(ip) {
			t.Errorf("selected special address %q", ip)
		}
	}
}

func TestDefaultReevaluatesAddressesAndHonorsOverrides(t *testing.T) {
	lookups := 0
	device := func(name string, index int) bool {
		lookups++
		return name == "ens3" && index == 2
	}
	n := net.InterfaceStat{Name: "ens3", Index: 2, Flags: []string{"up"}, Addrs: []net.InterfaceAddr{{Addr: "10.2.0.1/24"}}}
	if publicDevice(n, device) || lookups != 0 {
		t.Fatal("private-only device selected or probed")
	}
	n.Addrs = append(n.Addrs, net.InterfaceAddr{Addr: "2001:4860::1/64"}, net.InterfaceAddr{Addr: "1.1.1.1/32"})
	if !publicDevice(n, device) || lookups != 1 {
		t.Fatal("dual-stack device must match exactly once")
	}
	for _, flags := range [][]string{{"up", "pointtopoint"}, {"up", "loopback"}, {"down"}, nil} {
		n.Flags = flags
		if publicDevice(n, device) {
			t.Fatalf("ineligible flags %v", flags)
		}
	}
	n.Flags = []string{"up"}
	n.Name = "veth-test"
	if publicDevice(n, device) {
		t.Fatal("software device with public address selected")
	}
	n.Name = "ens3"
	n.Addrs = n.Addrs[:1]
	if publicDevice(n, device) {
		t.Fatal("cached stale selection")
	}
	// An egress hint never overrides the address rule.
	inv := buildInventory([]net.IOCountersStat{{Name: n.Name}}, []net.InterfaceStat{n}, nil)
	markEgress(inv.Interfaces, []net.InterfaceStat{n}, []egressRoute{{index: 2}})
	if inv.DefaultPolicy != "public_device" || !inv.Interfaces[0].EgressIPv4 || inv.Interfaces[0].Monitored {
		t.Fatalf("NAT leaked into defaults: %+v", inv)
	}
}
