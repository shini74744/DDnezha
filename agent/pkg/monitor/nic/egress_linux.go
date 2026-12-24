package nic

import (
	"context"
	"encoding/binary"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/mdlayher/netlink"
	"github.com/shirou/gopsutil/v4/net"
	"golang.org/x/sys/unix"
)

// Resolve all routes locally in the agent's namespace under a single deadline.
// No packets are sent to the destinations and no addresses leave the host.
func annotateRoutes(ctx context.Context, rows []Interface, metadata []net.InterfaceStat) {
	conn, err := netlink.Dial(unix.NETLINK_ROUTE, nil)
	if err != nil {
		return
	}
	defer conn.Close()
	deadline := time.Now().Add(150 * time.Millisecond)
	if d, ok := ctx.Deadline(); ok && d.Before(deadline) {
		deadline = d
	}
	if conn.SetDeadline(deadline) != nil {
		return
	}
	lookup := func(dst, src netip.Addr, input int) int {
		if time.Now().After(deadline) {
			return 0
		}
		header := make([]byte, unix.SizeofRtMsg)
		header[0] = unix.AF_INET
		if dst.Is6() {
			header[0] = unix.AF_INET6
		}
		header[1] = byte(dst.BitLen())
		request := []netlink.Attribute{{Type: unix.RTA_DST, Data: dst.AsSlice()}}
		if input > 0 {
			header[2] = byte(src.BitLen())
			request = append(request,
				netlink.Attribute{Type: unix.RTA_SRC, Data: src.AsSlice()},
				netlink.Attribute{Type: unix.RTA_IIF, Data: binary.NativeEndian.AppendUint32(nil, uint32(input))})
		}
		attrs, err := netlink.MarshalAttributes(request)
		if err != nil {
			return 0
		}
		messages, err := conn.Execute(netlink.Message{
			Header: netlink.Header{Type: unix.RTM_GETROUTE, Flags: netlink.Request},
			Data:   append(header, attrs...),
		})
		if err != nil || len(messages) != 1 {
			return 0
		}
		return routeDevice(messages[0], header[0])
	}
	markEgress(rows, metadata, publicRoutes(ctx, func(dst netip.Addr) int {
		return lookup(dst, netip.Addr{}, 0)
	}))
	markBridgeRoutes(ctx, rows, metadata, "/proc/sys/net", lookup)
}

// A bridge next to a WAN is not evidence of double counting. Only flag
// interfaces for which forwarding is enabled AND an ingress route resolves.
func markBridgeRoutes(ctx context.Context, rows []Interface, metadata []net.InterfaceStat, sysRoot string,
	lookup func(dst, src netip.Addr, input int) int) {
	byName := make(map[string]net.InterfaceStat, len(metadata))
	byIndex := make(map[int]string, len(metadata))
	for _, info := range metadata {
		byName[info.Name], byIndex[info.Index] = info, info.Name
	}
	remaining := 48
	for i := range rows {
		if ctx.Err() != nil || remaining == 0 {
			break
		}
		row := &rows[i]
		info := byName[row.Name]
		if row.Kind != "bridge" || row.State != "up" || info.Index <= 0 ||
			filepath.Base(row.Name) != row.Name || row.Name == "." || row.Name == ".." {
			continue
		}
		for _, addr := range info.Addrs {
			src := bridgeSource(addr.Addr)
			if !src.IsValid() || remaining == 0 {
				continue
			}
			family := "ipv4"
			if src.Is6() {
				family = "ipv6"
			}
			flag, _ := os.ReadFile(filepath.Join(sysRoot, family, "conf", row.Name, "forwarding"))
			if len(flag) == 0 || flag[0] != '1' {
				continue
			}
			routes := publicRoutes(ctx, func(dst netip.Addr) int {
				if remaining == 0 || dst.Is6() != src.Is6() {
					return 0
				}
				remaining--
				return lookup(dst, src, info.Index)
			})
			for _, route := range routes {
				out := byIndex[route.index]
				if out != "" && out != row.Name && !slices.Contains(row.ForwardTo, out) {
					row.ForwardTo = append(row.ForwardTo, out)
				}
			}
		}
	}
}

// A synthetic source in the bridge subnet allows an input-interface route
// lookup without inspecting neighbors or contacting any guest.
func bridgeSource(cidr string) netip.Addr {
	prefix, err := netip.ParsePrefix(cidr)
	if err != nil || !prefix.Addr().IsGlobalUnicast() || prefix.Bits() == 0 ||
		prefix.Bits() >= prefix.Addr().BitLen()-1 {
		return netip.Addr{}
	}
	src := prefix.Masked().Addr().Next()
	if src == prefix.Addr() {
		src = src.Next()
	}
	return src
}

func routeDevice(msg netlink.Message, family byte) int {
	// rtmsg.rtm_type is byte 7. Ignore local, blackhole and unreachable routes.
	if msg.Header.Type != unix.RTM_NEWROUTE || len(msg.Data) < unix.SizeofRtMsg ||
		msg.Data[0] != family || msg.Data[7] != unix.RTN_UNICAST {
		return 0
	}
	attrs, err := netlink.NewAttributeDecoder(msg.Data[unix.SizeofRtMsg:])
	if err != nil {
		return 0
	}
	var index int
	for attrs.Next() {
		if attrs.Type() == unix.RTA_OIF {
			index = int(attrs.Uint32())
		}
	}
	if attrs.Err() != nil {
		return 0
	}
	return index
}
