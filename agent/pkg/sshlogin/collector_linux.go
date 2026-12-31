package sshlogin

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type cursor struct {
	Source   string
	Offset   int64
	Inode    uint64
	Journal  string
	Started  bool
	SkipLine bool
	Shared   bool
}
type collector struct {
	hints       connectionHints
	Cursor      cursor
	follow      *journalFollower
	retryAt     time.Time
	retryDelay  time.Duration
	retryByTime bool
}

var trustedFileLine = regexp.MustCompile(`^(.*?)\s(?:sshd(?:-session|-auth)?|dropbear)\[([0-9]+)\]: (.*)$`)

// Shared syslog must have an SSH daemon in the header, not inside another app message.
var trustedSharedFileLine = regexp.MustCompile("^((?:[A-Za-z]{3}\\s+[0-9]{1,2}\\s+[0-9]{2}:[0-9]{2}:[0-9]{2}|[0-9]{4}-[0-9]{2}-[0-9]{2}T[^\\s]+)\\s+\\S+(?:\\s+[a-z][a-z0-9]*\\.[a-z]+)?)\\s+(?:sshd(?:-session|-auth)?|dropbear)\\[([0-9]+)\\]: (.*)$")

func run(ctx context.Context, name string, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.WaitDelay = time.Second
	out := &boundedBuffer{max: 8 << 20}
	cmd.Stdout = out
	cmd.Stderr = io.Discard
	err := cmd.Run()
	return out.Bytes(), err
}

type boundedBuffer struct {
	bytes.Buffer
	max int
}

func (b *boundedBuffer) Write(p []byte) (int, error) {
	if len(p) > b.max-b.Len() {
		return 0, fmt.Errorf("output limit")
	}
	return b.Buffer.Write(p)
}
func inode(f os.FileInfo) uint64 {
	if st, ok := f.Sys().(*syscall.Stat_t); ok {
		return st.Ino
	}
	return 0
}
func (c *collector) initializeFile(path string, shared bool) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() {
		return false
	}
	// Start at the current end: enabling monitoring must not replay old failures.
	c.Cursor = cursor{Source: path, Offset: st.Size(), Inode: inode(st), Started: true, Shared: shared}
	return true
}
func (c *collector) initialize(ctx context.Context) error {
	return c.initializeSources(ctx, []string{"/var/log/auth.log", "/var/log/secure"}, []string{"/var/log/messages"}, run)
}
func (c *collector) initializeSources(ctx context.Context, dedicated, shared []string, journal func(context.Context, string, ...string) ([]byte, error)) error {
	for _, path := range dedicated {
		if c.initializeFile(path, false) {
			return nil
		}
	}
	out, err := journal(ctx, "journalctl", "--no-pager", "-o", "json", "-n", "1", "_COMM=sshd", "+", "_COMM=sshd-session", "+", "_COMM=sshd-auth", "+", "_COMM=dropbear")
	if err != nil {
		// Alpine's BusyBox syslog writes SSH events here without journald.
		for _, path := range shared {
			if c.initializeFile(path, true) {
				return nil
			}
		}
		return fmt.Errorf("无法读取 SSH 日志")
	}
	c.Cursor = cursor{Source: "journal", Started: true}
	for _, line := range bytes.Split(out, []byte("\n")) {
		var item map[string]json.RawMessage
		if json.Unmarshal(line, &item) == nil {
			_ = json.Unmarshal(item["__CURSOR"], &c.Cursor.Journal)
			var stamp string
			if json.Unmarshal(item["__REALTIME_TIMESTAMP"], &stamp) == nil {
				c.Cursor.Offset, _ = strconv.ParseInt(stamp, 10, 64)
			}
		}
	}
	// An empty journal starts at now, never at the beginning of stored history.
	if c.Cursor.Journal == "" {
		c.Cursor.Offset = time.Now().UnixMicro()
	}
	return nil
}
func parseFileTime(prefix string, now time.Time) time.Time {
	fields := strings.Fields(prefix)
	if len(fields) == 0 {
		return now
	}
	if t, e := time.Parse(time.RFC3339Nano, fields[0]); e == nil {
		return t
	}
	if len(fields) >= 3 {
		raw := fmt.Sprintf("%d %s", now.Year(), strings.Join(fields[:3], " "))
		if t, e := time.ParseInLocation("2006 Jan 2 15:04:05", raw, time.Local); e == nil {
			if t.After(now.Add(24 * time.Hour)) {
				t = t.AddDate(-1, 0, 0)
			}
			return t
		}
	}
	return now
}
func eventID(source string) string {
	sum := sha256.Sum256([]byte(source))
	return hex.EncodeToString(sum[:])
}
func (c *collector) poll(ctx context.Context, limit int) ([]Event, error) {
	if limit <= 0 {
		return nil, nil
	}
	if !c.Cursor.Started {
		return nil, c.initialize(ctx)
	}
	if c.Cursor.Source == "journal" {
		return c.journal(ctx, limit)
	}
	return c.file(limit)
}
func (c *collector) file(limit int) ([]Event, error) {
	path := c.Cursor.Source
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("无法读取 SSH 日志")
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() {
		return nil, fmt.Errorf("SSH 日志不可用")
	}
	if inode(st) != c.Cursor.Inode {
		// Drain an uncompressed rotation with the previous inode before switching.
		matches, _ := filepath.Glob(path + "*")
		for _, old := range matches {
			info, e := os.Stat(old)
			if e == nil && inode(info) == c.Cursor.Inode && info.Size() > c.Cursor.Offset {
				current := c.Cursor.Source
				c.Cursor.Source = old
				events, e := c.file(limit)
				c.Cursor.Source = current
				return events, e
			}
		}
		c.Cursor.Inode = inode(st)
		c.Cursor.Offset = 0
	}
	if st.Size() < c.Cursor.Offset {
		c.Cursor.Offset = 0
	}
	if _, err = f.Seek(c.Cursor.Offset, io.SeekStart); err != nil {
		return nil, err
	}
	reader := bufio.NewReaderSize(f, 65536)
	events := []Event{}
	consumed := 0
	for consumed < 2<<20 && len(events) < limit {
		chunk, e := reader.ReadSlice('\n')
		consumed += len(chunk)
		if e == bufio.ErrBufferFull {
			c.Cursor.Offset += int64(len(chunk))
			c.Cursor.SkipLine = true
			continue
		}
		if e != nil {
			if c.Cursor.SkipLine {
				c.Cursor.Offset += int64(len(chunk))
			}
			break
		}
		offset := c.Cursor.Offset
		c.Cursor.Offset += int64(len(chunk))
		if c.Cursor.SkipLine {
			c.Cursor.SkipLine = false
			continue
		}
		line := string(chunk)
		pattern := trustedFileLine
		if c.Cursor.Shared {
			pattern = trustedSharedFileLine
		}
		m := pattern.FindStringSubmatch(strings.TrimSuffix(line, "\n"))
		if m == nil {
			continue
		}
		event, ok := c.hints.parse(m[2], m[3], parseFileTime(m[1], time.Now()))
		if !ok {
			continue
		}
		event.ID = eventID(fmt.Sprintf("%s/%d/%d/%s", path, c.Cursor.Inode, offset, line))
		events = append(events, event)
	}
	return events, nil
}

// ss identifies destination ports from sockets rather than the "port" in auth logs.
func sockets(ctx context.Context) ([]uint16, map[netip.AddrPort]sshEndpoint) {
	out, err := run(ctx, "ss", "-H", "-ntap")
	if err != nil {
		return []uint16{}, nil
	}
	return parseSockets(out)
}

func resolvePorts(events []Event, ports []uint16, peers map[netip.AddrPort]sshEndpoint, stableSince time.Time) {
	now := time.Now()
	oldest := now.Add(-15 * time.Second).UnixMilli()
	for i := range events {
		e := &events[i]
		ip, err := netip.ParseAddr(e.SourceIP)
		if err != nil {
			continue
		}
		if ep, ok := peers[netip.AddrPortFrom(ip.Unmap(), e.SourcePort)]; ok && ep.port != 0 {
			e.Port = ep.port
			// A replayed event must not inherit an address from a newer connection.
			if e.TargetIP == "" && ep.target.IsValid() && e.Time >= oldest && e.Time <= now.Add(time.Second).UnixMilli() {
				e.TargetIP = ep.target.String()
			}
		} else if len(ports) == 1 && !stableSince.IsZero() && e.Time >= stableSince.UnixMilli() && e.Time >= oldest {
			e.Port = ports[0]
		}
	}
}
