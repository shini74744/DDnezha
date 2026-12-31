//go:build linux

package agent

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/nezhahq/nezha/integration/agentcompat/internal/client"
)

func TestTaskProbeReadiness(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	n := 0
	r, err := waitTaskProbe(ctx, func() (Readiness, error) {
		n++
		if n == 1 {
			return Readiness{}, &client.ToolFailure{Message: "agent offline"}
		}
		return Readiness{ServerID: 27}, nil
	})
	if err != nil || n != 2 || r.ServerID != 27 {
		t.Fatalf("readiness %v, probes %d", err, n)
	}
	for _, want := range []error{errors.New("agent offline"), &client.ToolFailure{Message: "forbidden"}, errors.New("identity mismatch")} {
		n = 0
		_, err = waitTaskProbe(ctx, func() (Readiness, error) { n++; return Readiness{}, want })
		if n != 1 || !errors.Is(err, want) {
			t.Fatalf("unexpected retry %d %v", n, err)
		}
	}
	_, err = waitTaskProbe(ctx, func() (Readiness, error) { cancel(); return Readiness{}, &client.ToolFailure{Message: "agent offline"} })
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, received %v", err)
	}
}
