package model

import (
	"os"
	"path/filepath"
	"testing"
)

func TestInstallNICSelection(t *testing.T) {
	const original = "00000000-0000-0000-0000-000000000111"
	const next = "00000000-0000-0000-0000-000000000222"
	for _, tc := range []struct {
		name, id, key               string
		install, fresh, wantDefault bool
	}{
		{"fresh", next, "new", true, true, true},
		{"new identity", next, "new", true, false, true},
		{"replacement same UUID", original, "new", true, false, true},
		{"service repair", original, "old", true, false, false},
		{"normal startup", original, "old", false, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "config.yml")
			if !tc.fresh {
				text := "server: fixture.invalid:443\nclient_secret: old\nuuid: " + original + "\nnic_allowlist:\n  eth0: false\n  old0: true\nnic_selection_reset_id: previous\nreport_delay: 4\n"
				if err := os.WriteFile(path, []byte(text), 0600); err != nil {
					t.Fatal(err)
				}
			}
			t.Setenv("DDNZ_UUID", tc.id)
			t.Setenv("DDNZ_CLIENT_SECRET", tc.key)
			t.Setenv("DDNZ_SERVER", "fixture.invalid:443")
			var cfg AgentConfig
			if err := cfg.Read(path); err != nil {
				t.Fatal(err)
			}
			if tc.install {
				if err := cfg.ReadForInstall(path); err != nil {
					t.Fatal(err)
				}
				if err := cfg.Save(); err != nil {
					t.Fatal(err)
				}
			}
			var loaded AgentConfig
			if err := loaded.Read(path); err != nil {
				t.Fatal(err)
			}
			if loaded.UUID != tc.id || loaded.ClientSecret != tc.key || (!tc.fresh && loaded.ReportDelay != 4) {
				t.Fatal("unexpected identity or unrelated setting")
			}
			if tc.wantDefault {
				if len(loaded.NICAllowlist) != 0 || loaded.NICSelectionResetID != "" {
					t.Fatal("inherited old NIC selection")
				}
			} else if !loaded.NICAllowlist["old0"] || loaded.NICSelectionResetID != "previous" {
				t.Fatal("lost manual selection")
			}
		})
	}
}
