package nic

import (
	"context"
	"net/netip"

	"github.com/shirou/gopsutil/v4/net"
)

// Route information is only used for the admin inventory, never sampling.
// Multiple destinations can select different interfaces under policy routing.
type egressRoute struct {
	index int
	ipv6  bool
}

func publicRoutes(ctx context.Context, lookup func(netip.Addr) int) []egressRoute {
	var routes []egressRoute
	for _, addr := range [...]string{
		"1.1.1.1", "2606:4700:4700::1111",
		"8.8.8.8", "2001:4860:4860::8888",
		"93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946",
	} {
		if ctx.Err() != nil {
			break
		}
		dst := netip.MustParseAddr(addr)
		if index := lookup(dst); index > 0 {
			routes = append(routes, egressRoute{index, dst.Is6()})
		}
	}
	return routes
}

func markEgress(rows []Interface, metadata []net.InterfaceStat, routes []egressRoute) {
	if len(routes) == 0 {
		return
	}
	indices := make(map[string]int, len(metadata))
	for _, info := range metadata {
		indices[info.Name] = info.Index
	}
	for i := range rows {
		row := &rows[i]
		index := indices[row.Name]
		if index <= 0 || row.State == "down" || row.Kind == "loopback" || row.Kind == "dummy" {
			continue
		}
		for _, route := range routes {
			if route.index == index {
				if route.ipv6 {
					row.EgressIPv6 = true
				} else {
					row.EgressIPv4 = true
				}
			}
		}
	}
}
