package sshlogin

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"os/exec"
	"strconv"
	"time"
)

// The runner owns the durable cursor. Prefetching an entry does not acknowledge it.
type journalEntry struct {
	cursor string
	at     int64
	event  Event
	parsed bool
}

type journalFollower struct {
	entries chan journalEntry
	cancel  context.CancelFunc
	done    chan struct{}
}

func startJournal(ctx context.Context, pos cursor, byTime bool) (*journalFollower, error) {
	args := []string{"--no-pager", "--follow", "--no-tail", "-o", "json",
		"_COMM=sshd", "+", "_COMM=sshd-session", "+", "_COMM=sshd-auth", "+", "_COMM=dropbear"}
	if pos.Journal != "" && !byTime {
		args = append(args, "--after-cursor="+pos.Journal)
	} else {
		// Include the last microsecond: distinct entries may share a timestamp.
		args = append(args, "--since=@"+strconv.FormatFloat(float64(pos.Offset)/1e6, 'f', 6, 64))
	}

	ctx, cancel := context.WithCancel(ctx)
	cmd := exec.CommandContext(ctx, "journalctl", args...)
	cmd.WaitDelay = time.Second
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	if err = cmd.Start(); err != nil {
		cancel()
		pipe.Close()
		return nil, err
	}
	f := &journalFollower{entries: make(chan journalEntry, 32), cancel: cancel, done: make(chan struct{})}
	go func() {
		defer close(f.done)
		defer close(f.entries)
		stopClose := context.AfterFunc(ctx, func() { _ = pipe.Close() })
		scan := bufio.NewScanner(pipe)
		scan.Buffer(make([]byte, 4096), 131072)
		var hints connectionHints
	read:
		for scan.Scan() {
			var row struct {
				PID     string `json:"_PID"`
				Cursor  string `json:"__CURSOR"`
				Time    string `json:"__REALTIME_TIMESTAMP"`
				Message string `json:"MESSAGE"`
			}
			if json.Unmarshal(scan.Bytes(), &row) != nil || row.Cursor == "" {
				continue
			}
			ts, err := strconv.ParseInt(row.Time, 10, 64)
			if err != nil || ts <= 0 {
				continue
			}
			entry := journalEntry{cursor: row.Cursor, at: ts}
			entry.event, entry.parsed = hints.parse(row.PID, row.Message, time.UnixMicro(ts))
			if entry.parsed {
				entry.event.ID = eventID(row.Cursor)
			}
			select {
			case f.entries <- entry:
			case <-ctx.Done():
				break read
			}
		}
		cancel()
		_ = cmd.Wait()
		stopClose()
	}()
	return f, nil
}

func (c *collector) closeJournal() {
	if c.follow != nil {
		c.follow.cancel()
		<-c.follow.done
		c.follow = nil
	}
	c.retryDelay = 0
	c.retryAt = time.Time{}
	c.retryByTime = false
}

var errJournalStopped = errors.New("SSH 日志跟踪已中断，将从上次记录处重试")

func (c *collector) retryJournal() {
	if c.retryDelay == 0 {
		c.retryDelay = 2 * time.Second
	} else {
		c.retryDelay = min(2*c.retryDelay, time.Minute)
	}
	c.retryAt = time.Now().Add(c.retryDelay)
}

func (c *collector) journal(ctx context.Context, limit int) ([]Event, error) {
	if c.follow == nil {
		if time.Now().Before(c.retryAt) {
			return nil, errJournalStopped
		}
		// Older agents could save an initial journal cursor without its timestamp.
		// Try that cursor first, but keep a bounded restart point if it was vacuumed.
		if c.Cursor.Offset <= 0 {
			c.Cursor.Offset = time.Now().UnixMicro()
		}
		f, err := startJournal(ctx, c.Cursor, c.retryByTime)
		if err != nil {
			c.retryJournal()
			return nil, errJournalStopped
		}
		c.follow = f
	}
	var events []Event
	for lines := 0; lines < 4096 && len(events) < limit; lines++ {
		select {
		case entry, ok := <-c.follow.entries:
			if !ok {
				c.follow = nil
				c.retryByTime = c.Cursor.Offset > 0 && c.Cursor.Journal != ""
				c.retryJournal()
				if lines > 0 {
					return events, nil
				}
				return nil, errJournalStopped
			}
			c.retryDelay = 0
			if entry.cursor == c.Cursor.Journal {
				continue
			}
			c.Cursor.Journal = entry.cursor
			c.Cursor.Offset = entry.at
			if entry.parsed {
				events = append(events, entry.event)
			}
		default:
			return events, nil
		}
	}
	return events, nil
}
