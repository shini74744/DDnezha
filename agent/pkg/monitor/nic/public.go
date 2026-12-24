package nic

import (
	"net/netip"
	"slices"
	"strings"

	"github.com/shirou/gopsutil/v4/net"
)

// Global unicast alone includes shared, documentation and benchmark space.
// Exclude special-purpose blocks, including transition mechanisms. A route
// via NAT is not evidence that the device owns a public address.
var specialRanges = [...]netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001::/23"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("3fff::/20"),
}

var globalIPv6 = netip.MustParsePrefix("2000::/3")

func publicAddress(raw string) bool {
	var ip netip.Addr
	if strings.Contains(raw, "/") {
		p, err := netip.ParsePrefix(raw)
		if err != nil {
			return false
		}
		ip = p.Addr()
	} else {
		ip, _ = netip.ParseAddr(raw)
	}
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.Zone() != "" || (ip.Is6() && !globalIPv6.Contains(ip)) {
		return false
	}
	for _, block := range specialRanges {
		if block.Contains(ip) {
			return false
		}
	}
	return true
}

// Only inspect link metadata for public candidates. No route lookups, DNS,
// probes or permanent cache: changes to addresses are seen on the next sample.
func publicDevice(info net.InterfaceStat, attached func(string, int) bool) bool {
	if info.Index <= 0 || info.Name == "" || !slices.Contains(info.Flags, "up") ||
		slices.Contains(info.Flags, "loopback") || slices.Contains(info.Flags, "pointtopoint") {
		return false
	}
	for _, addr := range info.Addrs {
		if publicAddress(addr.Addr) {
			return attached(info.Name, info.Index)
		}
	}
	return false
}
