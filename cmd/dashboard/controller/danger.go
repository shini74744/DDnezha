package controller

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"golang.org/x/crypto/bcrypt"
)

type dangerPolicy struct {
	Enabled   bool     `json:"enabled"`
	Method    string   `json:"method"`
	Validity  string   `json:"validity"`
	Actions   []string `json:"actions"`
	Revision  string   `json:"revision"`
	SSHChoice bool     `json:"ssh_security_configured"`
}

// #nosec G101 -- Dangerous action IDs map to public UI labels only.
var dangerLabels = map[string]string{
	"ssh": "连接网页 SSH", "commands": "执行命令或更改任务", "delete": "删除服务器",
	"agent": "更新或卸载 Agent", "token": "创建高权限 API 令牌", "password": "修改账号密码",
	"totp": "更改身份验证器保护", "restore": "备份与恢复包", "credentials": "访问或更改 Agent 认证配置",
	"policy": "修改危险操作二次验证", "ssh_security": "SSH 安全",
}

const passwordAndTOTP = "password_totp"

func (p dangerPolicy) needsTOTP() bool {
	return p.Method == "totp" || p.Method == passwordAndTOTP
}

func (p dangerPolicy) valid() bool {
	if p.Method != "password" && !p.needsTOTP() || p.Validity != "once" && p.Validity != "10m" && p.Validity != "session" {
		return false
	}
	if p.Enabled && len(p.Actions) == 0 || len(p.Actions) > len(dangerLabels)-1 {
		return false
	}
	for i, k := range p.Actions {
		if dangerLabels[k] == "" || k == "policy" || slices.Contains(p.Actions[:i], k) {
			return false
		}
	}
	return true
}
func readDanger(u *model.User) (dangerPolicy, error) {
	p := dangerPolicy{}
	if u.DangerPolicy == "" {
		return dangerPolicy{Method: "password", Validity: "once", Actions: []string{"ssh_security"}, SSHChoice: true}, nil
	}
	if json.Unmarshal([]byte(u.DangerPolicy), &p) != nil || !p.valid() || p.Revision == "" {
		return p, errors.New("无法读取二次验证策略")
	}
	// Legacy policies have no explicit SSH security choice. Never infer it
	// from web terminal permissions, or re-enable a saved opt-out.
	if !p.SSHChoice {
		if !slices.Contains(p.Actions, "ssh_security") {
			p.Actions = append(p.Actions, "ssh_security")
		}
		p.SSHChoice = true
	}
	return p, nil
}
func (p dangerPolicy) protects(action string) bool {
	return p.Enabled && slices.Contains(p.Actions, action)
}
func dangerRestricted(u *model.User, action string) bool {
	p, err := readDanger(u)
	return err != nil || p.protects(action)
}
func getDanger(c *gin.Context) (dangerPolicy, error) {
	c.Header("Cache-Control", "no-store")
	return readDanger(c.MustGet(model.CtxKeyAuthorizedUser).(*model.User))
}
func setDanger(c *gin.Context) (dangerPolicy, error) {
	u := c.MustGet(model.CtxKeyAuthorizedUser).(*model.User)
	prev, err := readDanger(u)
	if err != nil {
		return prev, err
	}
	var p dangerPolicy
	if c.ShouldBindJSON(&p) != nil || !p.valid() || p.Revision != prev.Revision {
		return prev, errors.New("设置已变化或无效，请刷新后重试")
	}
	if p.Enabled && p.needsTOTP() && !u.TOTPEnabled {
		return prev, errors.New("请先绑定身份验证器")
	}
	if !c.GetBool("danger-verified") {
		return prev, errors.New("请先验证身份")
	}
	p.SSHChoice = true
	p.Revision = rand.Text()
	data, _ := json.Marshal(p)
	res := singleton.DB.Model(&model.User{}).Where("id = ? AND token_version = ? AND COALESCE(danger_policy,'') = ? AND totp_enabled = ?", u.ID, u.TokenVersion, u.DangerPolicy, u.TOTPEnabled).UpdateColumn("danger_policy", string(data))
	if res.Error != nil || res.RowsAffected != 1 {
		return prev, errors.New("设置已变化，请刷新后重试")
	}
	return p, nil
}

// Tickets only live in process memory. An unverified challenge is never a grant.
// A restart or eviction can only require a new verification.
type dangerScope struct {
	UID, Version              uint64
	Session, Revision, Action string
}
type dangerGrant struct {
	Scope  dangerScope
	Digest [32]byte
	Method string
	Until  time.Time
}
type dangerStore struct {
	sync.Mutex
	pending, ready, streams map[string]dangerGrant
	trusted                 map[dangerScope]time.Time
	nextSweep               time.Time
}

var dangerTickets = dangerStore{
	pending: map[string]dangerGrant{}, ready: map[string]dangerGrant{}, streams: map[string]dangerGrant{}, trusted: map[dangerScope]time.Time{},
}

func (s *dangerStore) sweep(now time.Time) {
	if now.Before(s.nextSweep) {
		return
	}
	s.nextSweep = now.Add(15 * time.Second)
	for _, pool := range []map[string]dangerGrant{s.pending, s.ready, s.streams} {
		for k, g := range pool {
			if !now.Before(g.Until) {
				delete(pool, k)
			}
		}
	}
	for k, t := range s.trusted {
		if !now.Before(t) {
			delete(s.trusted, k)
		}
	}
}
func scopeFor(c *gin.Context, u *model.User, p dangerPolicy, action string) dangerScope {
	return dangerScope{u.ID, u.TokenVersion, c.GetString(jwtClaimKeyID), p.Revision, action}
}
func (s *dangerStore) authorize(g dangerGrant, ticket, validity string, now time.Time) (bool, string) {
	s.Lock()
	defer s.Unlock()
	s.sweep(now)
	if ticket != "" {
		v, ok := s.ready[ticket]
		if ok && v.Scope == g.Scope && v.Digest == g.Digest && now.Before(v.Until) {
			delete(s.ready, ticket)
			if g.Scope.Action != "policy" && validity != "once" && len(s.trusted) < 16384 {
				until := now.Add(365 * 24 * time.Hour) // upper bound on otherwise unreachable session entries
				if validity == "10m" {
					until = v.Until.Add(9 * time.Minute)
				}
				s.trusted[g.Scope] = until
			}
			return true, ""
		}
	} else if now.Before(s.trusted[g.Scope]) {
		return true, ""
	}
	if len(s.pending) >= 8192 {
		return false, ""
	}
	id := rand.Text()
	s.pending[id] = g
	return false, id
}
func (s *dangerStore) take(pool map[string]dangerGrant, id string, scope dangerScope, now time.Time) (dangerGrant, bool) {
	s.Lock()
	defer s.Unlock()
	g, ok := pool[id]
	if scope.Action == "" {
		scope.Action = g.Scope.Action
	}
	if !ok || g.Scope != scope || !now.Before(g.Until) {
		return dangerGrant{}, false
	}
	delete(pool, id)
	return g, true
}
func (s *dangerStore) add(pool map[string]dangerGrant, id string, g dangerGrant) bool {
	s.Lock()
	defer s.Unlock()
	s.sweep(time.Now())
	if len(pool) >= 8192 {
		return false
	}
	pool[id] = g
	return true
}
func verifyDanger(c *gin.Context) (gin.H, error) {
	c.Header("Cache-Control", "no-store")
	u := c.MustGet(model.CtxKeyAuthorizedUser).(*model.User)
	p, err := readDanger(u)
	var form struct {
		Challenge string `json:"challenge"`
		Proof     string `json:"proof"`
		Code      string `json:"code"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
	if err != nil || c.GetString(jwtClaimKeyID) == "" || APITokenFromContext(c) != nil || c.ShouldBindJSON(&form) != nil || len(form.Proof) > 72 || len(form.Code) > 64 {
		return nil, errors.New("验证请求无效")
	}
	g, ok := dangerTickets.take(dangerTickets.pending, form.Challenge, scopeFor(c, u, p, ""), time.Now())
	if !ok {
		return nil, errors.New("验证已失效，请重新操作")
	}
	c.Set("danger-action", g.Scope.Action)
	// The server-issued challenge determines the required factors. Check the
	// password first so a mistyped password never consumes a valid TOTP.
	switch g.Method {
	case "password", passwordAndTOTP:
		if !dangerPasswordAllowed(u.ID, time.Now()) {
			return nil, errors.New("验证过于频繁，请稍后重试")
		}
		if len(form.Proof) == 0 || bcrypt.CompareHashAndPassword([]byte(u.Password), []byte(form.Proof)) != nil {
			return nil, errors.New("当前账号密码不正确")
		}
		dangerAttempts.Lock()
		delete(dangerAttempts.counts, u.ID)
		dangerAttempts.Unlock()
	case "totp":
		form.Code = form.Proof
	default:
		return nil, errors.New("验证方式无效")
	}
	if g.Method != "password" {
		if !u.TOTPEnabled || (len(form.Code) != 6 && g.Scope.Action != "policy") || singleton.VerifyUserTOTP(singleton.DB, u, form.Code, time.Now()) != nil {
			return nil, errors.New("动态码无效、已使用或操作过于频繁")
		}
	}
	id := rand.Text()
	g.Until = time.Now().Add(time.Minute)
	if !dangerTickets.add(dangerTickets.ready, id, g) {
		return nil, errors.New("验证繁忙，请稍后再试")
	}
	return gin.H{"ticket": id}, nil
}

var dangerAttempts = struct {
	sync.Mutex
	counts map[uint64][]time.Time
}{counts: map[uint64][]time.Time{}}

func dangerPasswordAllowed(id uint64, now time.Time) bool {
	dangerAttempts.Lock()
	defer dangerAttempts.Unlock()
	ts := dangerAttempts.counts[id]
	for len(ts) > 0 && now.Sub(ts[0]) >= time.Minute {
		ts = ts[1:]
	}
	if len(ts) >= 8 {
		return false
	}
	dangerAttempts.counts[id] = append(ts, now)
	return true
}

func sensitiveRoute(c *gin.Context, p dangerPolicy) string {
	route := strings.TrimPrefix(c.FullPath(), "/api/v1")
	switch route {
	case "/profile/danger":
		if c.Request.Method == "PUT" {
			return "policy"
		}
	case "/user":
		if c.Request.Method == "POST" {
			return "user"
		}
	case "/profile":
		if c.Request.Method == "POST" {
			return "password"
		}
	case "/profile/totp/disable", "/profile/totp/policy", "/profile/totp/github", "/profile/totp/recovery":
		return "totp"
	case "/terminal", "/ws/terminal/:id", "/terminal-sessions/resume", "/terminal-sessions/tmux/create", "/terminal-sessions/tmux/attach", "/terminal-sessions/tmux/install", "/terminal-sessions/tmux/end", "/terminal-sessions/tmux/window/end", "/terminal-sessions/tmux/window/create":
		return "ssh"
	case "/ssh-login", "/ssh-login/prepare", "/ssh-login/:id/events", "/ssh-login/:id/bans", "/ssh-login/ip-action", "/ssh-login/unban":
		return "ssh_security"
	case "/batch-delete/server":
		if p.protects("delete") {
			return "delete"
		}
		return "agent"
	case "/force-update/server":
		return "agent"
	case "/cron", "/cron/:id", "/cron/:id/manual", "/cron/prepare", "/cron/:id/prepare", "/cron/:id/manual/prepare":
		if c.Request.Method != "GET" {
			return "commands"
		}
	case "/agent-credentials/issue", "/agent-credentials/reuse", "/agent-credentials/delete", "/agent-credentials/migrate", "/waf/credentials/admit", "/waf/release-uuid", "/server/replacement-command", "/server/config/:id", "/server/config", "/setting":
		return "credentials"
	case "/api-tokens":
		if c.Request.Method != "POST" {
			return ""
		}
		var req struct {
			Scopes []string `json:"scopes"`
		}
		if c.ShouldBindJSON(&req) != nil || len(req.Scopes) == 0 {
			return "token"
		}
		for _, s := range req.Scopes {
			n, ok := model.NormalizeIncomingScope(strings.TrimSpace(s))
			if !ok || !strings.HasSuffix(n, ":read") || n == model.ScopeServerRead {
				return "token"
			}
		}
	default:
		if strings.HasPrefix(route, "/backup/") && (c.Request.Method != "GET" || strings.HasSuffix(route, "/command") || strings.HasSuffix(route, "/download")) {
			return "restore"
		}
	}
	return ""
}

func dangerBody(c *gin.Context) ([]byte, error) {
	if c.Request.Body == nil {
		return nil, nil
	}
	raw, err := io.ReadAll(c.Request.Body)
	c.Request.Body = io.NopCloser(bytes.NewReader(raw))
	return raw, err
}

func requireDanger(c *gin.Context) {
	u := c.MustGet(model.CtxKeyAuthorizedUser).(*model.User)
	p, err := readDanger(u)
	route := c.FullPath()
	isPolicy := route == "/api/v1/profile/danger" && c.Request.Method == "PUT"
	if err != nil {
		c.AbortWithStatusJSON(403, gin.H{"error": err.Error()})
		return
	}
	if !p.Enabled && !isPolicy {
		return
	}
	var raw []byte
	if route == "/api/v1/api-tokens" && c.Request.Method == "POST" {
		raw, err = dangerBody(c)
		if err != nil {
			c.AbortWithStatus(400)
			return
		}
	}
	action := sensitiveRoute(c, p)
	if route == "/api/v1/api-tokens" && c.Request.Method == "POST" {
		c.Request.Body = io.NopCloser(bytes.NewReader(raw))
	}
	if !isPolicy && action != "user" && !p.protects(action) {
		return
	}
	c.Set("danger-action", action)
	c.Header("Cache-Control", "no-store")
	scope := scopeFor(c, u, p, action)
	if scope.Session == "" || APITokenFromContext(c) != nil {
		c.AbortWithStatus(403)
		return
	}
	if route == "/api/v1/ws/terminal/:id" || route == "/api/v1/backup/deliveries/:id/download" {
		key := "ssh:" + c.Param("id")
		if action == "restore" {
			cookie, _ := c.Cookie("nz-backup-proof")
			key = "backup:" + c.Param("id") + ":" + cookie
		}
		if _, ok := dangerTickets.take(dangerTickets.streams, key, scope, time.Now()); !ok {
			c.AbortWithStatus(403)
			return
		}
		c.Set("danger-verified", true)
		return
	}
	if action == "totp" && p.needsTOTP() {
		// The original handlers verify password AND atomically consume the submitted
		// TOTP. Do not consume that code twice or lower their existing requirements.
		return
	}
	// One verified visit can poll the summary, events and bans. It cannot
	// authorize changes, another entry, or a terminal connection.
	if action == "ssh_security" && c.Request.Method == http.MethodGet && p.Validity == "once" {
		if dangerTickets.canReadSSH(c.GetHeader("X-Nezha-Action-Proof"), scope, time.Now()) {
			c.Set("danger-verified", true)
			return
		}
	}
	if action == "commands" && p.Validity == "once" && !strings.HasSuffix(route, "/prepare") {
		if ticket := c.GetHeader("X-Nezha-Action-Proof"); ticket != "" {
			if _, ok := dangerTickets.take(dangerTickets.streams, cronActionKey(c, ticket), scope, time.Now()); ok {
				c.Set("danger-verified", true)
				return
			}
		}
	}
	raw, err = dangerBody(c)
	if err != nil {
		c.AbortWithStatus(400)
		return
	}
	method := p.Method
	if isPolicy && !p.Enabled {
		var next dangerPolicy
		if json.Unmarshal(raw, &next) != nil || !next.valid() {
			c.AbortWithStatus(400)
			return
		}
		method = next.Method
	}
	now := time.Now()
	digest := sha256.Sum256([]byte(fmt.Sprintf("%q %q %q %x", c.Request.Method, c.Request.URL.RequestURI(), c.Request.Header.Get("Content-Type"), sha256.Sum256(raw))))
	g := dangerGrant{Scope: scope, Digest: digest, Method: method, Until: now.Add(3 * time.Minute)}
	ok, id := dangerTickets.authorize(g, c.GetHeader("X-Nezha-Action-Proof"), p.Validity, now)
	if ok {
		c.Set("danger-verified", true)
		return
	}
	if id == "" {
		c.AbortWithStatus(429)
		return
	}
	label := dangerLabels[action]
	switch route {
	case "/api/v1/ssh-login/prepare":
		label = "进入 SSH 安全"
	case "/api/v1/cron/prepare":
		label = "新建任务"
	case "/api/v1/cron/:id/prepare":
		label = "编辑任务"
	case "/api/v1/cron/:id/manual/prepare":
		label = "手动执行任务"
	}
	if action == "user" {
		label = "添加面板账号"
	}
	c.AbortWithStatusJSON(http.StatusPreconditionRequired, gin.H{"challenge": id, "action": action, "label": label, "method": method, "validity": p.Validity})
}

// Each preparation route corresponds to one mutation. Include both the
// registered route and concrete id so editing never authorizes a manual run.
func cronActionKey(c *gin.Context, ticket string) string {
	return fmt.Sprintf("cron:%q:%q:%s", strings.TrimSuffix(c.FullPath(), "/prepare"), c.Param("id"), ticket)
}

func (s *dangerStore) canReadSSH(ticket string, scope dangerScope, now time.Time) bool {
	s.Lock()
	defer s.Unlock()
	g, ok := s.streams["ssh-view:"+ticket]
	return ok && ticket != "" && g.Scope == scope && now.Before(g.Until)
}

// No settings or tasks are read, changed or executed here. Longer-lived policies already
// have a trusted action scope. A single-use form grant expires after 10 min.
func prepareDangerAction(c *gin.Context) (gin.H, error) {
	c.Header("Cache-Control", "no-store")
	u := c.MustGet(model.CtxKeyAuthorizedUser).(*model.User)
	p, err := readDanger(u)
	if err != nil {
		return nil, err
	}
	action := sensitiveRoute(c, p)
	if action != "commands" && action != "ssh_security" {
		return nil, errors.New("无法识别操作")
	}
	if !p.protects(action) {
		return gin.H{"ticket": ""}, nil
	}
	if !c.GetBool("danger-verified") {
		return nil, errors.New("请先验证身份")
	}
	if p.Validity != "once" {
		return gin.H{"ticket": ""}, nil
	}
	id := rand.Text()
	key := cronActionKey(c, id)
	if action == "ssh_security" {
		key = "ssh-view:" + id
	}
	g := dangerGrant{Scope: scopeFor(c, u, p, action), Until: time.Now().Add(10 * time.Minute)}
	if !dangerTickets.add(dangerTickets.streams, key, g) {
		return nil, errors.New("验证繁忙，请稍后再试")
	}
	return gin.H{"ticket": id}, nil
}

func permitTerminal(c *gin.Context, id string) {
	if !c.GetBool("danger-verified") {
		return
	}
	u := c.MustGet(model.CtxKeyAuthorizedUser).(*model.User)
	p, err := readDanger(u)
	if err != nil || !p.protects("ssh") {
		return
	}
	dangerTickets.add(dangerTickets.streams, "ssh:"+id, dangerGrant{Scope: scopeFor(c, u, p, "ssh"), Until: time.Now().Add(45 * time.Second)})
}
func permitBackup(c *gin.Context) (any, error) {
	if !c.GetBool("danger-verified") {
		return nil, nil
	}
	u := c.MustGet(model.CtxKeyAuthorizedUser).(*model.User)
	p, err := readDanger(u)
	if err != nil {
		return nil, err
	}
	id := rand.Text()
	if !dangerTickets.add(dangerTickets.streams, "backup:"+c.Param("id")+":"+id, dangerGrant{Scope: scopeFor(c, u, p, "restore"), Until: time.Now().Add(time.Minute)}) {
		return nil, errors.New("请稍后重试")
	}
	c.SetSameSite(http.SameSiteStrictMode)
	c.SetCookie("nz-backup-proof", id, 60, "/api/v1/backup/deliveries/"+c.Param("id")+"/download", "", c.Request.TLS != nil || c.GetHeader("X-Forwarded-Proto") == "https", true)
	return nil, nil
}
