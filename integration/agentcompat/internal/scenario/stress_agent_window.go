//go:build linux

package scenario

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"time"

	processharness "github.com/nezhahq/nezha/integration/agentcompat/internal/process"
)

var errCollectorActive = errors.New("agent socket collector running during sampling")

// The periodic SSH monitor runs ss with pipes. Require a full, uninterrupted
// sample window, never subtract FDs, drop individual samples or retry drift.
func observeSocketCollector(_ context.Context, s processharness.Sample) error {
	if s.DescendantCount != 1 || len(s.DescendantPIDs) != 1 {
		return nil
	}
	path, err := exec.LookPath("ss")
	if err != nil {
		return nil
	}
	bin, err := os.Stat(path)
	if err != nil {
		return nil
	}
	child, err := os.Stat(fmt.Sprintf("/proc/%d/exe", s.DescendantPIDs[0]))
	if err == nil && os.SameFile(bin, child) {
		return errCollectorActive
	}
	return nil
}

func sampleAgentQuietWindow(ctx context.Context, read func(context.Context) (processharness.Window, error)) (processharness.Window, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	for {
		w, err := read(ctx)
		if !errors.Is(err, errCollectorActive) {
			return w, err
		}
		select {
		case <-ctx.Done():
			return w, errors.Join(ctx.Err(), err)
		case <-time.After(25 * time.Millisecond):
		}
	}
}
