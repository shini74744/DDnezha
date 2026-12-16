package model

import (
	"fmt"
	"net/netip"
	"strings"
)

// AccessWhitelist is private panel configuration. Build a replacement on
// validation so concurrent readers never observe partly edited prefixes.
type AccessWhitelist struct {
	Enabled  bool     `koanf:"enabled" json:"enabled"`
	Entries  []string `koanf:"entries" json:"entries"`
	prefixes []netip.Prefix
}

func (l *AccessWhitelist) Normalize() error {
	if len(l.Entries) > 256 {
		return fmt.Errorf("每组最多 256 条 IP 或网段")
	}
	next := AccessWhitelist{Enabled: l.Enabled, Entries: []string{}}
	seen := make(map[netip.Prefix]bool)
	for i, s := range l.Entries {
		s = strings.TrimSpace(s)
		if s == "" {
			continue
		}
		p, err := netip.ParsePrefix(s)
		if err != nil {
			a, e := netip.ParseAddr(s)
			if e != nil || a.Zone() != "" {
				return fmt.Errorf("第 %d 条不是有效的 IPv4、IPv6 或 CIDR 网段", i+1)
			}
			a = a.Unmap()
			p = netip.PrefixFrom(a, a.BitLen())
		}
		if p.Addr().Is4In6() {
			if p.Bits() < 96 {
				return fmt.Errorf("第 %d 条 IPv4 映射网段无效", i+1)
			}
			p = netip.PrefixFrom(p.Addr().Unmap(), p.Bits()-96)
		}
		if p.Bits() == 0 {
			return fmt.Errorf("第 %d 条包含所有地址，如需允许全部访问请关闭白名单", i+1)
		}
		if p.Masked() != p {
			return fmt.Errorf("第 %d 条不是网段起始地址，请确认是否要允许 %s", i+1, p.Masked())
		}
		if seen[p] {
			continue
		}
		seen[p] = true
		name := p.String()
		if p.Bits() == p.Addr().BitLen() {
			name = p.Addr().String()
		}
		next.Entries = append(next.Entries, name)
		next.prefixes = append(next.prefixes, p)
	}
	if next.Enabled && len(next.Entries) == 0 {
		return fmt.Errorf("启用白名单前，请至少填写一条 IP 或网段")
	}
	*l = next
	return nil
}
func (l AccessWhitelist) Allows(ip netip.Addr) bool {
	if !l.Enabled {
		return true
	}
	if !ip.IsValid() || ip.Zone() != "" {
		return false
	}
	ip = ip.Unmap()
	for _, p := range l.prefixes {
		if p.Contains(ip) {
			return true
		}
	}
	return false
}
