package nic

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

func deviceBacked(name string, index int) bool {
	return linuxDevice("/sys/class/net", name, index)
}

// Virtio, Xen, Hyper-V and SR-IOV guest NICs have a backing device, unlike
// bridges, veth pairs, tunnels, VLANs and other software-created links.
func linuxDevice(root, name string, index int) bool {
	if name == "" || name == "." || name == ".." || filepath.Base(name) != name {
		return false
	}
	dir := filepath.Join(root, name)
	if _, err := os.Stat(filepath.Join(dir, "device")); err != nil {
		return false
	}
	if _, err := os.Lstat(filepath.Join(dir, "master")); !os.IsNotExist(err) {
		return false
	}
	// Reject stacked links and a same-name replacement during enumeration.
	want := strconv.Itoa(index)
	for _, attr := range []string{"ifindex", "iflink"} {
		data, err := os.ReadFile(filepath.Join(dir, attr))
		if err != nil || strings.TrimSpace(string(data)) != want {
			return false
		}
	}
	return true
}
