package controller

import (
	"encoding/json"
	"github.com/gin-gonic/gin"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/pkg/i18n"
	"github.com/nezhahq/nezha/service/singleton"
	"github.com/pquerna/otp/totp"
	"github.com/stretchr/testify/require"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestDangerProtectedOperations(t *testing.T) {
	u, r := totpControllerFixture(t)
	previous := singleton.Localizer
	t.Cleanup(func() { singleton.Localizer = previous })
	singleton.Localizer = i18n.NewLocalizer("en_US", "nezha", "translations", i18n.Translations)
	require.NoError(t, singleton.DB.AutoMigrate(&model.AdminActionLog{}, &model.APIToken{}))
	u.Role = model.RoleAdmin
	p := dangerPolicy{Enabled: true, Method: "password", Validity: "once", Revision: "first"}
	for k := range dangerLabels {
		if k != "policy" {
			p.Actions = append(p.Actions, k)
		}
	}
	policy, _ := json.Marshal(p)
	u.DangerPolicy = string(policy)
	session := "session-a"
	pat := false
	g := r.Group("/api/v1", func(c *gin.Context) {
		c.Set(model.CtxKeyAuthorizedUser, u)
		c.Set(jwtClaimKeyID, session)
		if pat {
			c.Set(apiTokenCtxKey, &model.APIToken{})
		}
	}, adminAudit, requireDanger)
	g.POST("/profile/danger/verify", commonHandler(verifyDanger))
	g.GET("/admin-operation-logs", adminHandler(adminLogs))
	var called int
	business := func(c *gin.Context) {
		called++
		if c.FullPath() == "/api/v1/terminal" {
			permitTerminal(c, "stream")
		}
		c.Set("action-success", true)
		c.JSON(200, gin.H{"done": true})
	}
	routes := []string{"GET /ssh-login", "GET /ssh-login/:id/events", "GET /ssh-login/:id/bans", "POST /ssh-login/ip-action", "POST /ssh-login/unban", "PUT /ssh-login", "POST /terminal", "POST /terminal-sessions/resume", "POST /terminal-sessions/tmux/attach", "POST /terminal-sessions/tmux/create", "POST /terminal-sessions/tmux/window/create", "POST /terminal-sessions/tmux/install", "POST /terminal-sessions/tmux/end", "POST /terminal-sessions/tmux/window/end", "POST /user", "POST /batch-delete/server", "POST /force-update/server", "POST /profile", "POST /profile/totp/disable", "POST /profile/totp/policy", "POST /profile/totp/github", "POST /profile/totp/recovery", "GET /server/config/:id", "POST /server/config", "POST /server/replacement-command", "POST /agent-credentials/issue", "POST /agent-credentials/migrate", "POST /agent-credentials/reuse", "POST /agent-credentials/delete", "POST /waf/credentials/admit", "POST /waf/release-uuid", "PATCH /setting", "POST /cron", "PATCH /cron/:id", "POST /cron/:id/manual", "POST /api-tokens", "PUT /backup/plan", "POST /backup/run", "POST /backup/deliveries/:id/authorize", "PUT /profile/danger"}
	request := func(route, body, ticket string, expect int) map[string]any {
		m, url, _ := strings.Cut(route, " ")
		req := httptest.NewRequest(m, "/api/v1"+strings.ReplaceAll(url, ":id", "23"), strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Nezha-Action-Proof", ticket)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		require.Equal(t, expect, w.Code, route)
		var data map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &data)
		return data
	}
	for _, route := range routes {
		m, path, _ := strings.Cut(route, " ")
		g.Handle(m, path, business)
		out := request(route, `{"scopes":["nezha:server:exec"]}`, "", 428)
		require.NotEmpty(t, out["challenge"], route)
		pat = true
		request(route, `{"scopes":["nezha:server:exec"]}`, "", 403)
		pat = false
	}
	g.GET("/ws/terminal/:id", business)
	g.GET("/backup/deliveries/:id/download", business)
	request("GET /ws/terminal/stream", "", "", 403)
	request("GET /backup/deliveries/9/download", "", "", 403)
	require.Zero(t, called)
	verify := func(ch any, proof string) map[string]any {
		data, _ := json.Marshal(gin.H{"challenge": ch, "proof": proof})
		return request("POST /profile/danger/verify", string(data), "", 200)
	}
	challenge := request("POST /terminal", `{"server_id":4}`, "", 428)["challenge"]
	require.NotEqual(t, true, verify(challenge, "invalid")["success"])
	require.NotEqual(t, true, verify(challenge, totpTestPassword)["success"])
	challenge = request("POST /terminal", `{"server_id":4}`, "", 428)["challenge"]
	session = "session-b"
	require.NotEqual(t, true, verify(challenge, totpTestPassword)["success"])
	session = "session-a"
	proof := verify(challenge, totpTestPassword)["data"].(map[string]any)["ticket"].(string)
	request("POST /terminal", `{"server_id":5}`, proof, 428)
	request("POST /batch-delete/server", "[4]", proof, 428)
	request("POST /terminal", `{"server_id":4}`, proof, 200)
	request("POST /terminal", `{"server_id":4}`, proof, 428)
	session = "other"
	request("GET /ws/terminal/stream", "", "", 403)
	session = "session-a"
	request("GET /ws/terminal/stream", "", "", 200)
	request("GET /ws/terminal/stream", "", "", 403)
	require.Equal(t, 2, called)
	request("POST /api-tokens", `{"scopes":["nezha:inventory:read"]}`, "", 200)
	request("POST /api-tokens", `{"scopes":["nezha:inventory:read","nezha:admin:*"]}`, "", 428)
	require.Equal(t, 3, called)
	prepare := func(route string) string {
		t.Helper()
		ch := request(route, "", "", 428)["challenge"]
		permit := verify(ch, totpTestPassword)["data"].(map[string]any)["ticket"].(string)
		data := request(route, "", permit, 200)
		require.Equal(t, true, data["success"])
		return data["data"].(map[string]any)["ticket"].(string)
	}
	for _, path := range []string{"/ssh-login/prepare", "/cron/prepare", "/cron/:id/prepare", "/cron/:id/manual/prepare"} {
		g.POST(path, commonHandler(prepareDangerAction))
	}
	view := prepare("POST /ssh-login/prepare")
	create := prepare("POST /cron/prepare")
	edit := prepare("POST /cron/23/prepare")
	execute := prepare("POST /cron/23/manual/prepare")
	require.Equal(t, 3, called, "preparing never executes an action")
	request("GET /ssh-login?summary=1", "", view, 200)
	request("GET /ssh-login/23/events", "", view, 200)
	request("GET /ssh-login/23/bans", "", view, 200)
	request("POST /ssh-login/prepare", "", view, 428)
	request("PUT /ssh-login", "{}", view, 428)
	request("POST /ssh-login/unban", "{}", view, 428)
	request("POST /terminal", "{}", view, 428)
	request("GET /ssh-login", "", create, 428)
	session = "another"
	request("GET /ssh-login", "", view, 428)
	request("POST /cron", "{}", create, 428)
	session = "session-a"
	request("PATCH /cron/23", "{}", create, 428)
	request("PATCH /cron/24", "{}", edit, 428)
	request("POST /cron/23/manual", "", edit, 428)
	request("PATCH /cron/23", "{}", execute, 428)
	for route, token := range map[string]string{"POST /cron": create, "PATCH /cron/23": edit, "POST /cron/23/manual": execute} {
		request(route, "{}", token, 200)
		request(route, "{}", token, 428)
	}
	dangerTickets.Lock()
	delete(dangerTickets.streams, "ssh-view:"+view)
	dangerTickets.Unlock()
	request("GET /ssh-login", "", view, 428)
	audit := request("GET /admin-operation-logs", "", "", 200)
	require.Equal(t, true, audit["success"])
	var rows []model.AdminActionLog
	require.NoError(t, singleton.DB.Find(&rows).Error)
	b, _ := json.Marshal(rows)
	for _, s := range []string{proof, view, create, edit, execute, challenge.(string), totpTestPassword, "session-a", "server_id", "invalid"} {
		require.NotContains(t, string(b), s)
	}
	require.Contains(t, string(b), "#4")
	pat = true
	require.NotEqual(t, true, request("GET /admin-operation-logs", "", "", 200)["success"])
	pat = false
	u.Role = model.RoleMember
	require.NotEqual(t, true, request("GET /admin-operation-logs", "", "", 200)["success"])
}
func TestDangerAtomicScopeAndExpiry(t *testing.T) {
	now := time.Now()
	g := dangerGrant{Scope: dangerScope{UID: 42, Version: 4, Revision: "v1", Session: "session", Action: "ssh"}, Until: now.Add(time.Minute)}
	for _, validity := range []string{"once", "10m", "session"} {
		s := dangerStore{pending: map[string]dangerGrant{}, ready: map[string]dangerGrant{"permit": g}, trusted: map[dangerScope]time.Time{}}
		var wins atomic.Int32
		var wg sync.WaitGroup
		for range 20 {
			wg.Go(func() {
				if ok, _ := s.authorize(g, "permit", validity, now); ok {
					wins.Add(1)
				}
			})
		}
		wg.Wait()
		require.Equal(t, int32(1), wins.Load())
		for _, change := range []func(*dangerScope){func(p *dangerScope) { p.UID++ }, func(p *dangerScope) { p.Session += "2" }, func(p *dangerScope) { p.Version++ }, func(p *dangerScope) { p.Revision += "A" }, func(p *dangerScope) { p.Action = "delete" }} {
			v := g
			change(&v.Scope)
			ok, _ := s.authorize(v, "", validity, now)
			require.False(t, ok)
		}
		ok, _ := s.authorize(g, "", validity, now.Add(599*time.Second))
		require.Equal(t, validity != "once", ok)
		ok, _ = s.authorize(g, "", validity, now.Add(600*time.Second))
		require.Equal(t, validity == "session", ok)
		s.ready["late"] = g
		ok, _ = s.authorize(g, "late", validity, now.Add(61*time.Second))
		require.False(t, ok)
	}
}
func TestDangerTOTPAndReplay(t *testing.T) {
	u, _ := totpControllerFixture(t)
	secret := enableControllerTOTP(t, u)
	code, err := totp.GenerateCode(secret, time.Now())
	require.NoError(t, err)
	p := dangerPolicy{Enabled: true, Method: "totp", Validity: "once", Revision: "v3", Actions: []string{"ssh"}}
	policy, _ := json.Marshal(p)
	u.DangerPolicy = string(policy)
	run := func(proof string) error {
		c := totpContext(t, u, "", "")
		g := dangerGrant{Scope: scopeFor(c, u, p, "ssh"), Method: "totp", Until: time.Now().Add(time.Minute)}
		dangerTickets.add(dangerTickets.pending, "totp-fixture", g)
		c.Request = httptest.NewRequest("POST", "/api/v1/profile/danger/verify", strings.NewReader(`{"challenge":"totp-fixture","proof":"`+proof+`"}`))
		_, err := verifyDanger(c)
		return err
	}
	require.Error(t, run("bad"))
	require.NoError(t, run(code))
	require.Error(t, run(code))
	_, err = disableTOTP(totpContext(t, u, totpTestPassword, code))
	require.ErrorContains(t, err, "切换")
}

func TestDangerCombinedProof(t *testing.T) {
	u, _ := totpControllerFixture(t)
	secret := enableControllerTOTP(t, u)
	p := dangerPolicy{Enabled: true, Method: passwordAndTOTP, Validity: "once", Revision: "v4", Actions: []string{"ssh_security"}}
	require.True(t, p.valid())
	policy, _ := json.Marshal(p)
	u.DangerPolicy = string(policy)
	run := func(password, code string) error {
		c := totpContext(t, u, "", "")
		g := dangerGrant{Scope: scopeFor(c, u, p, "ssh_security"), Method: passwordAndTOTP, Until: time.Now().Add(time.Minute)}
		require.True(t, dangerTickets.add(dangerTickets.pending, "combined-fixture", g))
		body, _ := json.Marshal(gin.H{"challenge": "combined-fixture", "proof": password, "code": code, "method": "password"})
		c.Request = httptest.NewRequest("POST", "/api/v1/profile/danger/verify", strings.NewReader(string(body)))
		_, err := verifyDanger(c)
		return err
	}
	code, err := totp.GenerateCode(secret, time.Now())
	require.NoError(t, err)
	require.Error(t, run(totpTestPassword, ""))
	require.Error(t, run("", code))
	require.Error(t, run("wrong", code))
	require.NoError(t, run(totpTestPassword, code))
	require.Error(t, run(totpTestPassword, code))
	_, err = disableTOTP(totpContext(t, u, totpTestPassword, code))
	require.ErrorContains(t, err, "切换")
}

func TestSSHChoiceIndependentFromTerminal(t *testing.T) {
	u := &model.User{}
	p, err := readDanger(u)
	require.NoError(t, err)
	require.False(t, p.Enabled)
	require.Contains(t, p.Actions, "ssh_security")
	for _, tc := range []struct {
		actions                      []string
		explicit, terminal, security bool
	}{
		{[]string{"commands"}, false, false, true},
		{[]string{"ssh"}, false, true, true},
		{[]string{"ssh"}, true, true, false},
		{[]string{"ssh_security"}, true, false, true},
	} {
		raw, err := json.Marshal(dangerPolicy{Enabled: true, Method: "password", Validity: "once", Revision: "test", Actions: tc.actions, SSHChoice: tc.explicit})
		require.NoError(t, err)
		u.DangerPolicy = string(raw)
		p, err := readDanger(u)
		require.NoError(t, err)
		require.Equal(t, tc.security, p.protects("ssh_security"))
		require.Equal(t, tc.terminal, p.protects("ssh"))
	}
}
