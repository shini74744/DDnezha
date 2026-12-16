package controller

import (
	"encoding/json"
	"github.com/gin-gonic/gin"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"github.com/stretchr/testify/require"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestAllowlistAddressSources(t *testing.T) {
	for _, v := range []struct{ peer, key, real, header, want string }{
		{"192.0.2.4", "CF-Connecting-IP", "", "203.0.113.55", "192.0.2.4"},
		{"127.0.0.1", "CF-Connecting-IP", "192.0.2.5", "203.0.113.55", "192.0.2.5"},
		{"127.0.0.1", "CF-Connecting-IP", "104.16.0.2", "2001:db8::5", "2001:db8::5"},
		{"127.0.0.1", "CF-Connecting-IP", "", "203.0.113.55", "invalid IP"},
		{"127.0.0.1", "X-Forwarded-For", "", "192.0.2.5, 203.0.113.4", "203.0.113.4"},
		{"127.0.0.1", "X-Real-IP", "", "::ffff:192.0.2.8", "192.0.2.8"},
		{"127.0.0.1", model.ConfigUsePeerIP, "203.0.113.4", "", "127.0.0.1"},
	} {
		c, _ := backendTestContext(v.peer, "GET", "/", "")
		c.Request.Header.Set("X-Real-IP", v.real)
		c.Request.Header.Set(v.key, v.header)
		require.Equal(t, v.want, accessClient(c, v.key).String(), v.key)
	}
}
func TestAccessWhitelistPersistence(t *testing.T) {
	installBackendTest(t)
	path := filepath.Join(t.TempDir(), "config.yaml")
	require.NoError(t, os.WriteFile(path, []byte("jwt_secret_key: keep-key\nagent_secret_key: keep-agent\nuser_template: user-dist\n"), 0600))
	read := func() *model.Config {
		cfg := &model.Config{}
		require.NoError(t, cfg.Read(path, []model.FrontendTemplate{{Path: "user-dist"}}))
		singleton.Conf = &singleton.ConfigClass{Config: cfg}
		return cfg
	}
	cfg := read()
	require.False(t, cfg.FrontendWhitelist.Enabled || cfg.BackendWhitelist.Enabled)
	update := func(body string) error {
		c, _ := backendTestContext("192.0.2.1", "PATCH", "/api/v1/setting/access-passwords", body)
		_, err := updateAccessPasswordSettings(c)
		return err
	}
	require.Error(t, update(`{"backend_ip_allowlist":{"enabled":true,"entries":["203.0.113.4"]},"backend_password_failures":91}`))
	require.NotEqual(t, 91, cfg.BackendPasswordFailures)
	require.NoError(t, update(`{"frontend_ip_allowlist":{"enabled":true,"entries":["2001:db8:1::/48","203.0.113.4"]},"backend_ip_allowlist":{"enabled":true,"entries":["192.0.2.0/24"]}}`))
	require.NoError(t, update(`{"backend_password_failures":6}`))
	cfg = read()
	require.True(t, cfg.FrontendWhitelist.Enabled && cfg.BackendWhitelist.Enabled)
	for _, test := range []struct {
		ip          string
		front, back bool
	}{
		{"203.0.113.4", true, false}, {"192.0.2.12", false, true}, {"203.0.113.7", false, false},
	} {
		c, _ := backendTestContext(test.ip, "GET", "/", "")
		f, b := allowedWeb(c)
		require.Equal(t, test.front, f)
		require.Equal(t, test.back, b)
		require.Equal(t, f, pageIP(c))
		c, _ = backendTestContext(test.ip, "GET", "/dashboard/", "")
		require.Equal(t, b, pageIP(c))
	}
	require.True(t, cfg.FrontendWhitelist.Allows(netip.MustParseAddr("2001:db8:1::1234")))
	j, err := json.Marshal(cfg)
	require.NoError(t, err)
	require.NotContains(t, string(j), "ip_allowlist")
	require.NotContains(t, string(j), "203.0.113.4")
	require.Error(t, update(`{"frontend_ip_allowlist":{"enabled":true,"entries":[]}}`))
	require.True(t, cfg.FrontendWhitelist.Allows(netip.MustParseAddr("203.0.113.4")))
	require.NoError(t, update(`{"frontend_ip_allowlist":{"enabled":false,"entries":[]}}`))
	cfg = read()
	require.False(t, cfg.FrontendWhitelist.Enabled)
	require.Empty(t, cfg.FrontendWhitelist.Entries)
	require.True(t, cfg.BackendWhitelist.Enabled)
}
func TestAllowlistRevokesPanelStreams(t *testing.T) {
	a, b := net.Pipe()
	defer a.Close()
	defer b.Close()
	socket := &panelSocket{addr: netip.MustParseAddr("192.0.2.4"), conn: a}
	panelSockets.Lock()
	panelSockets.active[socket] = struct{}{}
	panelSockets.Unlock()
	defer func() { panelSockets.Lock(); delete(panelSockets.active, socket); panelSockets.Unlock() }()
	list := model.AccessWhitelist{Enabled: true, Entries: []string{"192.0.2.8"}}
	require.NoError(t, list.Normalize())
	dropExcludedSockets(list)
	_ = b.SetReadDeadline(time.Now().Add(time.Second))
	_, err := b.Read(make([]byte, 1))
	require.ErrorIs(t, err, io.EOF)
}

func TestSeparatedAccessAndStreamPolicy(t *testing.T) {
	installBackendTest(t)
	const addr = "192.0.2.1"
	cfg := singleton.Conf
	req := func() *gin.Context {
		c, _ := backendTestContext(addr, "GET", "/api/v1/setting", "")
		return c
	}
	guest := req()
	sharedDataGate(guest)
	require.Equal(t, 401, guest.Writer.Status())
	require.True(t, guest.IsAborted())
	require.False(t, watchWebIP(guest))
	// A signed-in browser cannot open front-only streams using a backend cookie.
	back := req()
	back.Set(model.CtxKeyAuthorizedUser, &model.User{Role: model.RoleAdmin})
	back.Request.AddCookie(&http.Cookie{Name: backendPasswordCookie, Value: issueBackendToken(back, currentBackendAccessConfig(), "access", time.Hour)})
	sharedDataGate(back)
	require.False(t, back.IsAborted())
	require.False(t, watchWebIP(back))
	frontendPasswordGate()(back)
	require.True(t, back.IsAborted())
	// Guest front verification does not convey backend authorization.
	front := req()
	front.Request.AddCookie(&http.Cookie{Name: frontendPasswordCookie, Value: frontendPasswordSignature()})
	sharedDataGate(front)
	require.False(t, front.IsAborted())
	require.True(t, watchWebIP(front))
	cfg.FrontendPasswordHash = "replaced"
	require.False(t, watchWebIP(front))
	backendPasswordGate()(front)
	require.True(t, front.IsAborted())
	// PATs must have passed authentication, IP and endpoint scope checks.
	token := req()
	token.Set(model.CtxKeyAuthorizedUser, &model.User{Role: model.RoleAdmin})
	token.Set(apiTokenCtxKey, &model.APIToken{})
	require.True(t, watchWebIP(token))
	restScopeMiddleware(model.ScopeInventoryRead)(token)
	require.True(t, token.IsAborted())
	cfg.FrontendWhitelist = model.AccessWhitelist{Enabled: true, Entries: []string{"192.0.2.2"}}
	require.NoError(t, cfg.FrontendWhitelist.Normalize())
	require.False(t, watchWebIP(token))
	noFront := req()
	sharedDataGate(noFront)
	require.Equal(t, 403, noFront.Writer.Status())
}
