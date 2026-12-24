//go:build !linux && !windows && !darwin && !freebsd

package nic

import "context"

func lookupEgress(context.Context) []egressRoute { return nil }
