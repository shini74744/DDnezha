//go:build !linux && !windows

package nic

import "strings"

// Darwin and FreeBSD release targets. Restrict fallbacks to known hardware
// and guest NIC driver names with numeric units. Unknowns remain selectable.
func deviceBacked(name string, _ int) bool {
	driver := strings.TrimRight(name, "0123456789")
	if driver == name {
		return false
	}
	switch driver {
	case "en", "em", "igb", "igc", "ix", "ixl", "ixv", "ice", "re", "bge", "bce", "bnxt", "ena", "gve",
		"vtnet", "vmx", "xn", "hn", "mlxen", "mce", "cxgbe", "aq", "ue", "wlan", "eth":
		return true
	}
	return false
}
