package sshlogin

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSSHSocketTargetAndListenerFallback(t *testing.T) {
	now := time.Now()
	ports, peers := parseSockets([]byte(strings.Join([]string{
		"LISTEN 0 128 0.0.0.0:2222 0.0.0.0:* users:((\"sshd\",pid=2,fd=3))",
		"LISTEN 0 128 [::]:2222 [::]:* users:((\"sshd\",pid=2,fd=4))",
		"ESTAB 0 0 192.0.2.10:2222 198.51.100.1:40101 users:((\"sshd\",pid=10,fd=3))",
		"ESTAB 0 0 [::ffff:192.0.2.11]:2222 [::ffff:198.51.100.1]:40102 users:((\"sshd-session\",pid=11,fd=3))",
		"ESTAB 0 0 [2001:db8::12]:2222 [2001:db8:1::1]:40103 users:((\"dropbear\",pid=12,fd=3))",
		"ESTAB 0 0 192.0.2.11:2222 198.51.100.1:40104 users:((\"sshd\",pid=13,fd=3))",
		"ESTAB 0 0 192.0.2.12:2222 198.51.100.1:40104 users:((\"sshd\",pid=14,fd=3))",
		"ESTAB 0 0 0.0.0.0:2222 198.51.100.1:40105 users:((\"sshd\",pid=15,fd=3))",
		"ESTAB 0 0 192.0.2.13:1111 198.51.100.1:40106 users:((\"other\",pid=16,fd=3))",
	}, "\n")))
	if len(ports) != 1 || ports[0] != 2222 {
		t.Fatal(ports)
	}
	for i, want := range []string{"192.0.2.10", "192.0.2.11", "2001:db8::12", "", "", "", ""} {
		e := Event{Time: now.UnixMilli(), SourceIP: "198.51.100.1", SourcePort: uint16(40101 + i)}
		if i == 2 {
			e.SourceIP = "2001:db8:1::1"
		}
		events := []Event{e}
		resolvePorts(events, ports, peers, now.Add(-time.Minute))
		if events[0].TargetIP != want || events[0].Port != 2222 {
			t.Errorf("%d: %+v", i, events[0])
		}
	}
	events := []Event{{Time: now.Add(-time.Hour).UnixMilli(), SourceIP: "198.51.100.1", SourcePort: 40101}, {Time: now.UnixMilli(), SourceIP: "198.51.100.1", SourcePort: 40107}}
	resolvePorts(events, []uint16{22, 2222}, peers, now.Add(-time.Minute))
	if events[0].TargetIP != "" || events[1].TargetIP != "" || events[1].Port != 0 {
		t.Fatalf("guessed target or listener: %+v", events)
	}
}

func TestSSHShortConnectionTargets(t *testing.T) {
	now := time.Now()
	const conn = "Connection from 198.51.100.1 port 45678 on 192.0.2.10 port 2222"
	const login = "Failed password for alice from 198.51.100.1 port 45678 ssh2"
	var hints connectionHints
	if _, ok := hints.parse("41", conn, now); ok {
		t.Fatal("connection became login")
	}
	for _, tc := range []struct {
		pid, msg string
		after    time.Duration
		want     string
	}{
		{"40", login, 0, ""}, {"41", strings.Replace(login, "45678", "45679", 1), 0, ""},
		{"41", strings.Replace(login, "198.51.100.1", "198.51.100.2", 1), 0, ""},
		{"41", login, -time.Second, ""}, {"41", login, time.Second, "192.0.2.10"},
		{"41", login, 4 * time.Minute, ""},
	} {
		e, ok := hints.parse(tc.pid, tc.msg, now.Add(tc.after))
		if !ok || e.TargetIP != tc.want || e.Port != 0 {
			t.Fatalf("%+v -> %+v", tc, e)
		}
	}
	// A PID-matched connection line can identify a short-lived connection,
	// but must not select a port or make it eligible for blocking.
	path := filepath.Join(t.TempDir(), "auth.log")
	log := "Dec 10 14:00:00 host sshd[41]: " + conn + "\nDec 10 14:00:01 host sshd[41]: " + login + "\n"
	if err := os.WriteFile(path, []byte(log), 0600); err != nil {
		t.Fatal(err)
	}
	c := collector{Cursor: cursor{Source: path, Started: true}}
	events, err := c.poll(context.Background(), 10)
	if err != nil || len(events) != 1 || events[0].TargetIP != "192.0.2.10" || events[0].Port != 0 {
		t.Fatalf("%+v %v", events, err)
	}
	p := initialPolicy()
	p.Enabled = true
	p.AutoBan = true
	if p.Protected(events[0]) {
		t.Fatal("log hint triggered a ban")
	}
	data, err := json.Marshal(events)
	if err != nil || !strings.Contains(string(data), "\"target_ip\":\"192.0.2.10\"") {
		t.Fatal(string(data), err)
	}
}

func TestSSHJournalTargetWithIPv6(t *testing.T) {
	path := journalFixture(t, 0)
	var rows strings.Builder
	for i, msg := range []string{
		"Connection from 2001:db8::11 port 42123 on 2001:db8::22 port 22",
		"Accepted publickey for user from 2001:db8::11 port 42123 ssh2",
	} {
		fmt.Fprintf(&rows, "{\"__CURSOR\":\"r%d\",\"__REALTIME_TIMESTAMP\":\"2000000\",\"_PID\":\"777\",\"MESSAGE\":%q}\n", i+1, msg)
	}
	if err := os.WriteFile(filepath.Join(filepath.Dir(path), "rows"), []byte(rows.String()), 0600); err != nil {
		t.Fatal(err)
	}
	c := collector{Cursor: cursor{Source: "journal", Started: true, Offset: 1000000}}
	defer c.closeJournal()
	events := collectJournalEvents(t, &c, 1, 10)
	if len(events) != 1 || !events[0].Success || events[0].TargetIP != "2001:db8::22" {
		t.Fatal(events)
	}
}

func TestSSHNativeCountsAcrossTargetsAndDeduplicates(t *testing.T) {
	now := time.Now()
	p := initialPolicy()
	p.Enabled = true
	p.AutoBan = true
	p.MaxRetry = 3
	p.Allowlist = []string{"192.0.2.0/24"}
	a := Event{ID: "A", TargetIP: "203.0.113.1", SourceIP: "198.51.100.1", Port: 22, Time: now.UnixMilli()}
	b, c, ignored, allowed, ok, other := a, a, a, a, a, a
	b.ID = "B"
	b.TargetIP = "203.0.113.2"
	c.ID = "C"
	c.TargetIP = ""
	ignored.ID = "D"
	ignored.Port = 23
	allowed.ID = "E"
	allowed.SourceIP = "192.0.2.1"
	ok.ID = "F"
	ok.Success = true
	other.ID = "G"
	other.SourceIP = "198.51.100.2"
	events := newLoginEvents(p, []Event{a, b, b, c, ignored, allowed, ok, other}, []Event{a})
	if len(events) != 5 {
		t.Fatalf("unexpected events %+v", events)
	}
	state := nativeState{}
	batch := state.startBatch(p, now)
	for _, e := range events {
		if err := batch.observe(e); err != nil {
			t.Fatal(err)
		}
	}
	if len(state.Bans) != 0 || batch.total != 3 || len(state.Failures[a.SourceIP]) != 2 {
		t.Fatalf("incorrect failures: %+v", state)
	}
	if err := batch.observe(a); err != nil {
		t.Fatal(err)
	}
	if state.Bans[a.SourceIP] != now.Add(time.Hour).UnixMilli() || len(state.Bans) != 1 || batch.total != 1 {
		t.Fatalf("incorrect ban: %+v", state)
	}
	if err := state.unban(a.SourceIP); err != nil || len(state.Bans) != 0 {
		t.Fatal(err, state)
	}
}

func TestSSHNativeBatchWindowBoundary(t *testing.T) {
	now := time.Now()
	p := initialPolicy()
	p.AutoBan = true
	p.Enabled = true
	p.MaxRetry = 2
	state := nativeState{}
	batch := state.startBatch(p, now)
	e := Event{SourceIP: "192.0.2.2", Port: 22, Time: now.Add(-time.Duration(p.FindTime) * time.Second).UnixMilli()}
	if err := batch.observe(e); err != nil || batch.total != 1 {
		t.Fatal(err, batch.total)
	}
	e.Time = now.UnixMilli()
	if err := batch.observe(e); err != nil || batch.total != 1 || len(state.Bans) != 0 {
		t.Fatal(err, state)
	}
	if err := batch.observe(e); err != nil || batch.total != 0 || len(state.Bans) != 1 {
		t.Fatal(err, state)
	}
}

func TestSSHTargetDoesNotAffectSourceActions(t *testing.T) {
	now := time.Now()
	p := initialPolicy()
	p.AutoBan = true
	p.Enabled = true
	p.Allowlist = []string{"203.0.113.0/24"}
	e := Event{ID: "same", SourceIP: "198.51.100.12", Port: 22, Time: now.UnixMilli()}
	original := fb5EventLine(p, e, now)
	if original == "" {
		t.Fatal("missing baseline failure")
	}
	for _, target := range []string{"203.0.113.2", "127.0.0.1", "10.1.0.2", ""} {
		e.TargetIP = target
		if !p.Protected(e) || fb5EventLine(p, e, now) != original {
			t.Fatalf("target %q changed the source decision", target)
		}
	}
	e.SourceIP = "203.0.113.1"
	e.TargetIP = "198.51.100.1"
	if p.Protected(e) || fb5EventLine(p, e, now) != "" {
		t.Fatal("target overrode source allowlist")
	}
}
