package nic

import (
	"context"
	"net/netip"

	"golang.org/x/sys/windows"
)

func lookupEgress(ctx context.Context) []egressRoute {
	return publicRoutes(ctx, func(dst netip.Addr) int {
		var sa windows.Sockaddr
		if dst.Is4() {
			sa = &windows.SockaddrInet4{Addr: dst.As4()}
		} else {
			sa = &windows.SockaddrInet6{Addr: dst.As16()}
		}
		var index uint32
		if windows.GetBestInterfaceEx(sa, &index) != nil {
			return 0
		}
		return int(index)
	})
}
