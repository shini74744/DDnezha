//go:build !linux

package nic

import (
	"context"

	"github.com/shirou/gopsutil/v4/net"
)

func annotateRoutes(ctx context.Context, rows []Interface, metadata []net.InterfaceStat) {
	markEgress(rows, metadata, lookupEgress(ctx))
}

// Non-Linux platforms still enumerate the same interface names used by the
// traffic sampler. Unknown hardware types remain unknown instead of guessing
// from user-editable adapter names.
func decorateInterfaces(_ []Interface) {}
