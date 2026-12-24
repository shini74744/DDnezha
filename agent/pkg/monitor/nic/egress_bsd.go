//go:build darwin || freebsd

package nic

import (
	"context"
	"syscall"

	"golang.org/x/net/route"
)

// On BSD only mark explicit, usable default routes. Do not infer an
// uplink from a public-looking address or an adapter name.
func lookupEgress(ctx context.Context) []egressRoute {
	raw, err := route.FetchRIB(syscall.AF_UNSPEC, route.RIBTypeRoute, 0)
	if err != nil || ctx.Err() != nil {
		return nil
	}
	messages, err := route.ParseRIB(route.RIBTypeRoute, raw)
	if err != nil {
		return nil
	}
	var routes []egressRoute
	for _, m := range messages {
		r, ok := m.(*route.RouteMessage)
		if !ok || r.Err != nil || r.Index <= 0 || len(r.Addrs) <= syscall.RTAX_NETMASK ||
			r.Flags&syscall.RTF_UP == 0 || r.Flags&(syscall.RTF_REJECT|syscall.RTF_BLACKHOLE|syscall.RTF_HOST) != 0 {
			continue
		}
		switch dst := r.Addrs[syscall.RTAX_DST].(type) {
		case *route.Inet4Addr:
			mask, ok := r.Addrs[syscall.RTAX_NETMASK].(*route.Inet4Addr)
			if ok && dst.IP == [4]byte{} && mask.IP == [4]byte{} {
				routes = append(routes, egressRoute{r.Index, false})
			}
		case *route.Inet6Addr:
			mask, ok := r.Addrs[syscall.RTAX_NETMASK].(*route.Inet6Addr)
			if ok && dst.IP == [16]byte{} && mask.IP == [16]byte{} {
				routes = append(routes, egressRoute{r.Index, true})
			}
		}
	}
	return routes
}
