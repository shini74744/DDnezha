package nic

import (
	"path/filepath"
	"testing"
)

func TestLinuxPublicDeviceEvidence(t *testing.T) {
	sys, _, write, mkdir := auditFixture(t)
	root := filepath.Join(sys, "ens3")
	write(filepath.Join(root, "ifindex"), "2\n")
	write(filepath.Join(root, "iflink"), "2\n")
	if linuxDevice(sys, "ens3", 2) || linuxDevice(sys, "../ens3", 2) {
		t.Fatal("software or invalid device accepted")
	}
	mkdir(filepath.Join(root, "device"))
	if !linuxDevice(sys, "ens3", 2) || linuxDevice(sys, "ens3", 3) {
		t.Fatal("VPS NIC lost or wrong identity accepted")
	}
	write(filepath.Join(root, "iflink"), "3")
	if linuxDevice(sys, "ens3", 2) {
		t.Fatal("stacked device accepted")
	}
	write(filepath.Join(root, "iflink"), "2")
	mkdir(filepath.Join(root, "master"))
	if linuxDevice(sys, "ens3", 2) {
		t.Fatal("bridge or bond member accepted")
	}
}
