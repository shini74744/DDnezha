package nic

import (
	"strings"

	"golang.org/x/sys/windows"
)

func deviceBacked(_ string, index int) bool {
	row := windows.MibIfRow2{InterfaceIndex: uint32(index)}
	if windows.GetIfEntry2Ex(windows.MibIfTableNormal, &row) != nil ||
		(row.Type != windows.IF_TYPE_ETHERNET_CSMACD && row.Type != windows.IF_TYPE_IEEE80211) {
		return false
	}
	const hardwareInterface = 1
	if row.InterfaceAndOperStatusFlags&hardwareInterface != 0 {
		return true
	}
	// Use the system device description, not a user-editable alias.
	driver := strings.ToLower(windows.UTF16ToString(row.Description[:]))
	for _, guest := range []string{"virtio", "vmxnet3", "hyper-v network adapter", "xenserver pv", "xen net", "amazon elastic network adapter", "google virtual ethernet"} {
		if strings.Contains(driver, guest) {
			return true
		}
	}
	return false
}
