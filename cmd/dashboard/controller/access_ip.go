package controller

import (
	"bufio"
	"github.com/gin-gonic/gin"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// https://www.cloudflare.com/ips/ — used only to identify an immediate
// Cloudflare hop. Never grant access merely because a visitor sent a header.
var accessCloudflare = func() []netip.Prefix {
	var out []netip.Prefix
	for _, v := range strings.Fields(`173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22
 141.101.64.0/18 108.162.192.0/18 190.93.240.0/20 188.114.96.0/20 197.234.240.0/22 198.41.128.0/17
 162.158.0.0/15 104.16.0.0/13 104.24.0.0/14 172.64.0.0/13 131.0.72.0/22
 2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32 2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32`) {
		out = append(out, netip.MustParsePrefix(v))
	}
	return out
}()

func accessAddress(s string) netip.Addr {
	a, err := netip.ParseAddr(strings.TrimSpace(s))
	if err != nil || a.Zone() != "" {
		return netip.Addr{}
	}
	return a.Unmap()
}
func accessClient(c *gin.Context, header string) netip.Addr {
	peer := accessAddress(c.RemoteIP())
	if !peer.IsValid() || header == "" || header == model.ConfigUsePeerIP {
		return peer
	}
	single := func(name string) netip.Addr {
		vals := c.Request.Header.Values(name)
		if len(vals) != 1 {
			return netip.Addr{}
		}
		return accessAddress(vals[0])
	}
	if strings.EqualFold(header, "CF-Connecting-IP") {
		// A loopback reverse proxy overwrites X-Real-IP with its remote peer.
		hop := peer
		if peer.IsLoopback() {
			hop = single("X-Real-IP")
		}
		for _, p := range accessCloudflare {
			if p.Contains(hop) {
				return single(header)
			}
		}
		return hop
	}
	// Trust the configured header only at a local reverse proxy. For an
	// appended XFF chain use the nearest sender, not the user-controlled first value.
	if !peer.IsLoopback() {
		return peer
	}
	if strings.EqualFold(header, "X-Forwarded-For") {
		vals := c.Request.Header.Values(header)
		if len(vals) == 0 {
			return netip.Addr{}
		}
		v := vals[len(vals)-1]
		return accessAddress(v[strings.LastIndexByte(v, ',')+1:])
	}
	return single(header)
}

// Both the online-user list and access controls use the address resolved
// for this request by waf.RealIp. No online-user registry lookup is needed.
func onlineVisitorIP(c *gin.Context) string {
	if ip := c.GetString(model.CtxKeyRealIPStr); ip != "" {
		return ip
	}
	return c.RemoteIP()
}
func accessVisitor(c *gin.Context, header string) netip.Addr {
	ip := accessAddress(onlineVisitorIP(c))
	// Verify the proxy boundary before relying on the address for authorization.
	if ip != accessClient(c, header) {
		return netip.Addr{}
	}
	return ip
}
func allowedWeb(c *gin.Context) (front, back bool) {
	settingsMutationMu.Lock()
	cfg := singleton.Conf
	f, b, header := cfg.FrontendWhitelist, cfg.BackendWhitelist, cfg.WebRealIPHeader
	settingsMutationMu.Unlock()
	if !f.Enabled && !b.Enabled {
		return true, true
	}
	ip := accessVisitor(c, header)
	return f.Allows(ip), b.Allows(ip)
}
func denyWebIP(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	if strings.HasPrefix(c.Request.URL.Path, "/api/") || strings.HasPrefix(c.Request.URL.Path, "/mcp") {
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"success": false, "error": "当前 IP 无权访问此区域"})
		return
	}
	c.Abort()
	c.Data(http.StatusForbidden, "text/html; charset=utf-8", []byte(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>访问受限</title><style>html{color-scheme:light dark}body{font:16px system-ui;display:grid;place-content:center;min-height:90vh;margin:0 24px;text-align:center}h1{font-size:1.4rem}p{opacity:.72}</style><main><h1>访问受限</h1><p>当前 IP 不在访问白名单中，请联系管理员。</p></main></html>`))
}
func backendIP(c *gin.Context) {
	if _, ok := allowedWeb(c); !ok {
		denyWebIP(c)
	}
}
func frontendIP(c *gin.Context) {
	if ok, _ := allowedWeb(c); !ok {
		denyWebIP(c)
	}
}
func commonIP(c *gin.Context) {
	if front, back := allowedWeb(c); !front && !back {
		denyWebIP(c)
	}
}
func pageIP(c *gin.Context) bool {
	path := c.Request.URL.Path
	if path == "/dashboard" || strings.HasPrefix(path, "/dashboard/") {
		backendIP(c)
	} else {
		frontendIP(c)
	}
	return !c.IsAborted()
}

// When a backend address is excluded, optional identity must not reveal
// admin data on the front end, even with cookies issued before the change.
func siteIdentity(auth gin.HandlerFunc, requireLogin bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		if _, back := allowedWeb(c); back {
			auth(c)
			return
		}
		if requireLogin || c.GetHeader("Authorization") != "" {
			denyWebIP(c)
			return
		}
		c.Next()
	}
}

// Caller identity and IP policy are resolved by the route group. A verified
// backend account can read shared resources without a front-end cookie,
// but an anonymous request must independently pass the front-end checks.
func sharedDataGate(c *gin.Context) {
	front, back := allowedWeb(c)
	if _, signed := c.Get(model.CtxKeyAuthorizedUser); signed {
		if !back {
			denyWebIP(c)
			return
		}
		if APITokenFromContext(c) == nil && !checkBackendAccess(c, currentBackendAccessConfig(), "/dashboard/") {
			return
		}
		return
	}
	if !front {
		denyWebIP(c)
		return
	}
	requireFrontCookie(c)
}

func privateResponse(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
}

// Recheck before publishing a new snapshot, including access-window changes,
// password rotations and allowlist edits made after the WebSocket upgrade.
func watchWebIP(c *gin.Context) bool {
	f, b := allowedWeb(c)
	if !f || !frontUnlocked(c) {
		return false
	}
	_, signed := c.Get(model.CtxKeyAuthorizedUser)
	if !signed {
		return true
	}
	if !b {
		return false
	}
	if APITokenFromContext(c) != nil {
		return true
	}
	cfg := currentBackendAccessConfig()
	return !backendPasswordRequiredAt(cfg, time.Now()) || validBackendCookie(c, cfg)
}

// Track upgraded connections, including web terminals and file streams.
// Only hold the registry lock while registering or taking a snapshot.
type panelSocket struct {
	gin.ResponseWriter
	addr netip.Addr
	conn net.Conn
}

var panelSockets = struct {
	sync.Mutex
	active map[*panelSocket]struct{}
}{active: make(map[*panelSocket]struct{})}

func (w *panelSocket) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	conn, b, err := w.ResponseWriter.Hijack()
	if err != nil {
		return conn, b, err
	}
	w.conn = conn
	panelSockets.Lock()
	panelSockets.active[w] = struct{}{}
	panelSockets.Unlock()
	settingsMutationMu.Lock()
	ok := singleton.Conf.BackendWhitelist.Allows(w.addr)
	settingsMutationMu.Unlock()
	if !ok {
		_ = conn.Close()
	}
	return conn, b, nil
}
func guardPanelSockets(c *gin.Context) {
	if !strings.EqualFold(c.GetHeader("Upgrade"), "websocket") {
		return
	}
	settingsMutationMu.Lock()
	addr := accessVisitor(c, singleton.Conf.WebRealIPHeader)
	settingsMutationMu.Unlock()
	w := &panelSocket{ResponseWriter: c.Writer, addr: addr}
	c.Writer = w
	defer func() {
		panelSockets.Lock()
		delete(panelSockets.active, w)
		panelSockets.Unlock()
		c.Writer = w.ResponseWriter
	}()
	c.Next()
}
func dropExcludedSockets(list model.AccessWhitelist) {
	if !list.Enabled {
		return
	}
	var denied []net.Conn
	panelSockets.Lock()
	for w := range panelSockets.active {
		if !list.Allows(w.addr) {
			denied = append(denied, w.conn)
		}
	}
	panelSockets.Unlock()
	for _, c := range denied {
		_ = c.Close()
	}
}
func auxiliaryIP(c *gin.Context) {
	path := c.Request.URL.Path
	switch {
	case path == "/mcp", strings.HasPrefix(path, "/mcp/"), strings.HasPrefix(path, "/telegram-terminal/"), strings.HasPrefix(path, "/api/v1/telegram-terminal/"), strings.HasPrefix(path, "/agentcompat/"), strings.HasPrefix(path, "/debug/"), strings.HasPrefix(path, "/swagger/"):
		backendIP(c)
		if !c.IsAborted() {
			guardPanelSockets(c)
		}
	case path == accessSkyPath, path == accessDustPath, path == accessCloudPath:
		commonIP(c)
	}
}
