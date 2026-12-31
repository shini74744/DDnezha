package sshlogin

import (
	"net/netip"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// A socket may have disappeared before the next poll. OpenSSH at VERBOSE
// also records "Connection from ... port ... on ... port ...". Only associate
// that record with the same daemon PID and exact client endpoint, never just
// the host address, and never feed this hint into the port or ban decision.
type connectionHint struct {
	peer   netip.AddrPort
	target netip.Addr
	at     int64
}

type connectionHints map[uint32]connectionHint

func localTarget(raw string, peer netip.Addr) netip.Addr {
	ip, err := netip.ParseAddr(strings.Trim(raw, "[]"))
	if err != nil || ip.Zone() != "" {
		return netip.Addr{}
	}
	ip = ip.Unmap()
	if ip.IsUnspecified() || ip.IsMulticast() || ip.Is4() != peer.Unmap().Is4() {
		return netip.Addr{}
	}
	return ip
}

func clientEndpoint(ip, port string) netip.AddrPort {
	a, err := netip.ParseAddr(strings.Trim(ip, "[]"))
	if err != nil || a.Zone() != "" || a.Unmap().IsUnspecified() {
		return netip.AddrPort{}
	}
	p, err := strconv.ParseUint(port, 10, 16)
	if err != nil || p == 0 {
		return netip.AddrPort{}
	}
	return netip.AddrPortFrom(a.Unmap(), uint16(p))
}

func (h *connectionHints) parse(pid, message string, at time.Time) (Event, bool) {
	e, ok := Parse(message, at)
	if !ok && !strings.HasPrefix(message, "Connection from ") {
		return e, false
	}
	id, err := strconv.ParseUint(pid, 10, 32)
	if err != nil || id == 0 {
		return e, ok
	}
	key := uint32(id)
	if !ok {
		delete(*h, key)
		f := strings.Fields(message)
		if len(f) < 9 || f[3] != "port" || f[5] != "on" || f[7] != "port" {
			return e, false
		}
		port, err := strconv.ParseUint(f[8], 10, 16)
		peer := clientEndpoint(f[2], f[4])
		if err != nil || port == 0 || !peer.IsValid() {
			return e, false
		}
		target := localTarget(f[6], peer.Addr())
		if !target.IsValid() {
			return e, false
		}
		if *h == nil {
			*h = make(connectionHints)
		}
		// Bound memory even if connections never reach authentication.
		if len(*h) >= 4096 {
			clear(*h)
		}
		(*h)[key] = connectionHint{peer, target, at.UnixMilli()}
		return e, false
	}
	if hint, found := (*h)[key]; found {
		age := e.Time - hint.at
		if age >= 0 && age <= int64(3*time.Minute/time.Millisecond) && e.SourcePort == hint.peer.Port() && e.SourceIP == hint.peer.Addr().String() {
			e.TargetIP = hint.target.String()
		}
		if e.Success || age > int64(3*time.Minute/time.Millisecond) {
			delete(*h, key)
		}
	}
	return e, true
}

type sshEndpoint struct {
	port   uint16
	target netip.Addr
}

var daemonSocket = regexp.MustCompile(`"(?:sshd(?:-session|-auth)?|dropbear)"`)

// Keep the existing listener/peer port lookup independent of target IP.
// Several local addresses can simultaneously have the same client tuple.
func parseSockets(out []byte) ([]uint16, map[netip.AddrPort]sshEndpoint) {
	ports := []uint16{}
	seen := map[uint16]bool{}
	peers := map[netip.AddrPort]sshEndpoint{}
	for line := range strings.SplitSeq(string(out), "\n") {
		if !strings.Contains(line, "\"sshd") && !strings.Contains(line, "\"dropbear") {
			continue
		}
		f := strings.Fields(line)
		if len(f) < 6 {
			continue
		}
		i := strings.LastIndexByte(f[3], ':')
		if i < 0 {
			continue
		}
		n, err := strconv.ParseUint(f[3][i+1:], 10, 16)
		if err != nil || n == 0 {
			continue
		}
		port := uint16(n)
		if f[0] == "LISTEN" {
			if !seen[port] {
				ports = append(ports, port)
				seen[port] = true
			}
			continue
		}
		j := strings.LastIndexByte(f[4], ':')
		if j < 1 {
			continue
		}
		peer := clientEndpoint(f[4][:j], f[4][j+1:])
		if !peer.IsValid() {
			continue
		}
		var target netip.Addr
		if daemonSocket.MatchString(line) {
			target = localTarget(f[3][:i], peer.Addr())
		}
		if prior, exists := peers[peer]; exists && prior.target != target {
			target = netip.Addr{}
		}
		peers[peer] = sshEndpoint{port, target}
	}
	return ports, peers
}
