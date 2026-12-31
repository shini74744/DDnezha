//go:build linux

package scenario

import (
	"context"
	"errors"
	"os"
	"testing"

	processharness "github.com/nezhahq/nezha/integration/agentcompat/internal/process"
)

func TestAgentCollectorWindows(t *testing.T) {
	n := 0
	w, err := sampleAgentQuietWindow(context.Background(), func(ctx context.Context) (processharness.Window, error) {
		n++
		if n == 1 {
			return processharness.Window{PID: 1}, errCollectorActive
		}
		return processharness.Window{PID: 2}, nil
	})
	if err != nil || n != 2 || w.PID != 2 {
		t.Fatal("did not acquire a fresh window", w, err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	_, err = sampleAgentQuietWindow(ctx, func(context.Context) (processharness.Window, error) {
		cancel()
		return processharness.Window{}, errCollectorActive
	})
	if !errors.Is(err, context.Canceled) || !errors.Is(err, errCollectorActive) {
		t.Fatal("unbounded collector", err)
	}
	n = 0
	_, err = sampleAgentQuietWindow(context.Background(), func(context.Context) (processharness.Window, error) {
		n++
		return processharness.Window{}, ErrStressResourceDrift
	})
	if n != 1 || !errors.Is(err, ErrStressResourceDrift) {
		t.Fatal("did not preserve drift error", err)
	}
	if err := observeSocketCollector(context.Background(), processharness.Sample{DescendantCount: 1, DescendantPIDs: []int{os.Getpid()}}); err != nil {
		t.Fatal("unrelated process", err)
	}
}
