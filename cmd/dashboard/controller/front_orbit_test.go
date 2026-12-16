package controller

import (
	"crypto/sha256"
	"encoding/base64"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOrbitGateThemeIsolation(t *testing.T) {
	for _, tt := range []struct {
		name  string
		page  accessPasswordPage
		orbit bool
	}{
		{"public", accessPasswordPage{Site: "Test", Next: "/"}, true},
		{"retry", accessPasswordPage{Message: "retry", Next: "/"}, true},
		{"paper", accessPasswordPage{Paper: true}, false},
		{"admin", accessPasswordPage{Backend: true}, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest("GET", "/", nil)
			serveAccessPasswordPage(c, tt.page, 200)
			raw := w.Body.String()
			require.Equal(t, tt.orbit, strings.Contains(raw, `id="orbit-earth"`))
			require.Equal(t, tt.orbit, strings.Contains(raw, accessCloudPath))
			require.NotContains(t, raw, "preview-choice")
			require.Contains(t, raw, `type="password"`)
			if !tt.orbit {
				return
			}
			require.Contains(t, raw, `action="/api/v1/frontend-auth"`)
			require.Contains(t, raw, accessSkyPath)
			require.Contains(t, raw, `class="sky-source"`)
			policy := w.Header().Get("Content-Security-Policy")
			require.Contains(t, policy, "img-src 'self'")
			digest := sha256.Sum256([]byte(strings.ReplaceAll(orbitJS, "\r\n", "\n")))
			require.Contains(t, policy, "script-src 'sha256-"+base64.StdEncoding.EncodeToString(digest[:])+"'")
			require.NotContains(t, policy, "script-src 'unsafe-inline'")
			require.Equal(t, "no-store", w.Header().Get("Cache-Control"))
		})
	}
}

func TestOrbitSkyFiles(t *testing.T) {
	r := gin.New()
	registerAccessSky(r)
	for _, tt := range []struct {
		path, mime string
		payload    []byte
	}{
		{accessCloudPath, "image/jpeg", accessCloudPhoto},
		{accessSkyPath, "image/webp", accessSkyPhoto},
		{accessDustPath, "image/webp", accessSkyDust},
	} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			w := httptest.NewRecorder()
			r.ServeHTTP(w, httptest.NewRequest(method, tt.path, nil))
			require.Equal(t, 200, w.Code)
			require.Equal(t, tt.mime, w.Header().Get("Content-Type"))
			require.Contains(t, w.Header().Get("Cache-Control"), "immutable")
			if method == http.MethodGet {
				require.Equal(t, tt.payload, w.Body.Bytes())
			} else {
				require.Empty(t, w.Body.Bytes())
			}
		}
	}
}
