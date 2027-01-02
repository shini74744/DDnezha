package controller

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

func TestDashboardAssetRevalidation(t *testing.T) {
	t.Chdir(t.TempDir())
	previous := singleton.Conf
	t.Cleanup(func() { singleton.Conf = previous })
	singleton.Conf = &singleton.ConfigClass{Config: &model.Config{ConfigDashboard: model.ConfigDashboard{AdminTemplate: "admin-dist"}}}

	const asset = "admin-dist/assets/module.js"
	const url = "/dashboard/assets/module.js"
	const script = "export default 42"
	if err := os.MkdirAll("admin-dist/assets", 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(asset, []byte(script), 0600); err != nil {
		t.Fatal(err)
	}

	router := gin.New()
	router.NoRoute(fallbackToFrontend(fstest.MapFS{
		"admin-dist/index.html":      {Data: []byte("<html>Dashboard</html>")},
		"admin-dist/assets/other.js": {Data: []byte("export default 0")},
	}))

	get := func(path string, headers http.Header, status int, body string) http.Header {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, path, nil)
		if headers != nil {
			r.Header = headers
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != status || w.Body.String() != body {
			t.Errorf("%s: got %d %q, want %d %q", path, w.Code, w.Body.String(), status, body)
		}
		return w.Header()
	}
	first := get(url, nil, http.StatusOK, script)
	modified, err := http.ParseTime(first.Get("Last-Modified"))
	if err != nil || !strings.Contains(first.Get("Content-Type"), "javascript") {
		t.Fatalf("unexpected script headers: %v", first)
	}

	// An empty 200 replaces the browser's cached module with an unusable script.
	fresh := http.Header{"If-Modified-Since": {modified.Format(http.TimeFormat)}}
	get(url, fresh, http.StatusNotModified, "")
	stale := http.Header{"If-Modified-Since": {modified.Add(-time.Second).Format(http.TimeFormat)}}
	get(url, stale, http.StatusOK, script)
	get(url, http.Header{"Range": {"bytes=0-5"}}, http.StatusPartialContent, "export")
	get("/dashboard/assets/other.js", fresh, http.StatusOK, "export default 0")
	get("/dashboard/settings/api-tokens", nil, http.StatusOK, "<html>Dashboard</html>")
	get("/dashboard/missing-page", nil, http.StatusNotFound, "<html>Dashboard</html>")
}
