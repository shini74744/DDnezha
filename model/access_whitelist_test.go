package model

import (
	"github.com/stretchr/testify/require"
	"net/netip"
	"testing"
)

func TestAccessWhitelist(t *testing.T) {
	list := AccessWhitelist{Enabled: true, Entries: []string{"192.0.2.1", "::ffff:192.0.2.1", "192.0.2.1/32", "2001:db8::/32", "198.51.100.0/24"}}
	require.NoError(t, list.Normalize())
	require.Len(t, list.Entries, 3)
	for _, ip := range []string{"192.0.2.1", "::ffff:192.0.2.1", "198.51.100.255", "2001:db8:ff::1"} {
		require.True(t, list.Allows(netip.MustParseAddr(ip)))
	}
	for _, ip := range []string{"192.0.2.11", "2001:db9::1", "198.51.101.1"} {
		require.False(t, list.Allows(netip.MustParseAddr(ip)))
	}
	for _, s := range []string{"", "local", "::/0", "0.0.0.0/0", "fe80::1%lo", "198.51.100.1/24", "::ffff:192.0.2.1/80"} {
		bad := AccessWhitelist{Enabled: true, Entries: []string{s}}
		require.Error(t, bad.Normalize(), s)
		require.False(t, bad.Allows(netip.MustParseAddr("192.0.2.1")))
	}
}
