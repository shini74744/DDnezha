package disk

import (
	"context"
	"path/filepath"
	"testing"
)

func TestReportMissingChosenDiskAlongsideValidPath(t *testing.T) {
	dir := t.TempDir()
	_, err := GetState(context.WithValue(context.Background(), DiskKey, []string{dir, filepath.Join(dir, "missing")}))
	if err == nil {
		t.Fatal("missing explicit partition was silently ignored")
	}
	_, err = GetState(context.WithValue(context.Background(), DiskKey, []string{dir}))
	if err != nil {
		t.Fatal(err)
	}
}
