package sshlogin

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Exercise the real child-process boundary, including a reader blocked behind
// a full queue. The fixture journal has multiple entries per microsecond.
func journalFixture(t *testing.T, total int) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("JOURNAL_TEST_DIR", dir)
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	var rows strings.Builder
	for i := 1; i <= total; i++ {
		fmt.Fprintf(&rows, "{\"__CURSOR\":\"r%d\",\"__REALTIME_TIMESTAMP\":\"2000000\",\"MESSAGE\":\"Failed password for fixture from 192.0.2.8 port 50000 ssh2\"}\n", i)
	}
	if err := os.WriteFile(filepath.Join(dir, "rows"), []byte(rows.String()), 0600); err != nil {
		t.Fatal(err)
	}
	script := `#!/bin/sh
set -eu
d="$JOURNAL_TEST_DIR"
printf '%s\n' "$*" >> "$d/calls"
for arg do
 case "$arg" in
  --after-cursor=missing) exit 1 ;;
  --after-cursor=r*) skip=${arg#--after-cursor=r} ;;
  --since=@2.000000) skip=0 ;;
 esac
done
tail -n "+$((skip+1))" "$d/rows"
exec sleep 60
`
	if err := os.WriteFile(filepath.Join(dir, "journalctl"), []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	return filepath.Join(dir, "calls")
}

func collectJournalEvents(t *testing.T, c *collector, count, limit int) []Event {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	var got []Event
	for len(got) < count && time.Now().Before(deadline) {
		// A poll may drain only part of the available burst. Stop exactly at
		// the checkpoint, even when the next poll has a full batch ready.
		remaining := min(limit, count-len(got))
		batch, err := c.poll(context.Background(), remaining)
		if len(batch) > remaining {
			t.Fatalf("poll returned %d events, limit %d", len(batch), remaining)
		}
		if err != nil {
			t.Fatal(err)
		}
		got = append(got, batch...)
		if len(batch) == 0 {
			time.Sleep(5 * time.Millisecond)
		}
	}
	if len(got) != count {
		t.Fatalf("got %d events, want %d", len(got), count)
	}
	return got
}

func TestJournalIdleReuseBurstAndCheckpoint(t *testing.T) {
	calls := journalFixture(t, 160)
	c := collector{Cursor: cursor{Source: "journal", Started: true, Journal: "r5", Offset: 2000000}}
	defer c.closeJournal()
	first := collectJournalEvents(t, &c, 7, 7)
	if first[0].ID != eventID("r6") || c.Cursor.Journal != "r12" {
		t.Fatal("incorrect initial checkpoint")
	}
	saved := c.Cursor
	c.closeJournal() // discard prefetched entries, as on restart or save failure
	c.Cursor = saved
	rest := collectJournalEvents(t, &c, 148, 4)
	for i, ev := range rest {
		if ev.ID != eventID(fmt.Sprint("r", i+13)) || ev.Success {
			t.Fatalf("unexpected event %d", i)
		}
	}
	for i := 0; i < 20; i++ {
		ev, err := c.poll(context.Background(), 20)
		if len(ev) != 0 || err != nil {
			t.Fatal("idle poll", ev, err)
		}
	}
	log, err := os.ReadFile(calls)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(log)), "\n")
	if len(lines) != 2 || !strings.Contains(lines[0], "--after-cursor=r5") || !strings.Contains(lines[1], "--after-cursor=r12") {
		t.Fatal(lines)
	}
	for _, f := range []string{"--follow", "--no-tail", "_COMM=sshd", "_COMM=dropbear"} {
		if !strings.Contains(lines[0], f) {
			t.Fatal("missing follower option", f)
		}
	}
}

func TestJournalMissingCursorRecoveryAndCancellation(t *testing.T) {
	calls := journalFixture(t, 100)
	c := collector{Cursor: cursor{Source: "journal", Started: true, Journal: "missing", Offset: 2000000}}
	defer c.closeJournal()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	deadline := time.Now().Add(5 * time.Second)
	for c.retryAt.IsZero() && time.Now().Before(deadline) {
		_, _ = c.poll(ctx, 1)
		time.Sleep(5 * time.Millisecond)
	}
	if c.retryAt.IsZero() || !c.retryByTime || c.Cursor.Journal != "missing" {
		t.Fatal("lost resume position after cursor failure")
	}
	for i := 0; i < 10; i++ {
		_, _ = c.poll(ctx, 1)
	}
	log, _ := os.ReadFile(calls)
	if strings.Count(string(log), "\n") != 1 {
		t.Fatal("failed journal query spawned repeatedly", string(log))
	}
	c.retryAt = time.Time{}
	_, err := c.poll(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	e := collectJournalEvents(t, &c, 2, 1)
	if e[0].ID != eventID("r1") || e[1].ID != eventID("r2") {
		t.Fatal("same-time entries lost")
	}
	log, _ = os.ReadFile(calls)
	if !strings.Contains(string(log), "--since=@2.000000") {
		t.Fatal(string(log))
	}
	f := c.follow
	cancel()
	select {
	case <-f.done:
	case <-time.After(2 * time.Second):
		t.Fatal("cancel failed to reap blocked reader")
	}
}

func TestJournalLegacyCursorWithoutTimestamp(t *testing.T) {
	calls := journalFixture(t, 0)
	c := collector{Cursor: cursor{Source: "journal", Started: true, Journal: "missing"}}
	defer c.closeJournal()
	start := time.Now().UnixMicro()
	deadline := time.Now().Add(5 * time.Second)
	for c.retryAt.IsZero() && time.Now().Before(deadline) {
		_, _ = c.poll(context.Background(), 1)
		time.Sleep(5 * time.Millisecond)
	}
	if !c.retryByTime || c.Cursor.Offset < start || c.Cursor.Offset > time.Now().UnixMicro() {
		t.Fatal("legacy cursor has no bounded recovery point")
	}
	cmds, err := os.ReadFile(calls)
	if err != nil || !strings.Contains(string(cmds), "--after-cursor=missing") {
		t.Fatal("legacy cursor was not tried first", err)
	}
}
