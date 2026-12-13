package controller

import (
	"net/http"
	"strings"
	"testing"
	"time"

	signedjwt "github.com/golang-jwt/jwt/v4"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"github.com/stretchr/testify/require"
)

func TestBackendExpiredLoginRearmsGateOnce(t *testing.T) {
	installBackendTest(t)
	cfg := currentBackendAccessConfig()
	const dest = "/dashboard/login?reason=expired"
	c, w := backendTestContext("192.0.2.1", "GET", dest, "")
	c.Request.AddCookie(&http.Cookie{Name: backendPasswordCookie, Value: issueBackendToken(c, cfg, "access", time.Hour)})
	require.False(t, checkBackendAccess(c, cfg, dest))
	require.Equal(t, 403, w.Code)
	require.Contains(t, w.Body.String(), "登录已过期")
	require.Contains(t, w.Body.String(), `name="next" value="/dashboard/login"`)
	require.Less(t, w.Result().Cookies()[0].MaxAge, 0)
	unlocked := postBackendTest("192.0.2.1", "fixture-backend")
	require.Equal(t, 303, unlocked.Code)
	next, _ := backendTestContext("192.0.2.1", "GET", "/dashboard/login", "")
	next.Request.AddCookie(unlocked.Result().Cookies()[0])
	require.True(t, checkBackendAccess(next, cfg, "/dashboard/login"))
	cfg.Hash = ""
	require.True(t, checkBackendAccess(next, cfg, dest))
}
func TestBackendSessionKeepsFixedDeadlineAndProtectsOtherTabs(t *testing.T) {
	installBackendTest(t)
	cfg := currentBackendAccessConfig()
	require.NoError(t, singleton.DB.AutoMigrate(&model.JWTSession{}))
	c, w := backendTestContext("192.0.2.1", "POST", "/api/v1/login", "")
	access := issueBackendToken(c, cfg, "access", 7*time.Minute)
	c.Request.AddCookie(&http.Cookie{Name: backendPasswordCookie, Value: access})
	until := backendSessionDeadline(c, time.Now().Add(time.Hour), true)
	require.WithinDuration(t, time.Now().Add(7*time.Minute), until, 2*time.Second)
	paired := w.Result().Cookies()[0]
	require.Equal(t, strings.Split(access, ".")[0], strings.Split(paired.Value, ".")[0])
	require.True(t, paired.HttpOnly)
	const dest = "/dashboard/login?reason=expired"
	token, err := signedjwt.NewWithClaims(signedjwt.SigningMethodHS256, signedjwt.MapClaims{jwtClaimKeyID: "current", "exp": time.Now().Add(time.Hour).Unix()}).SignedString([]byte(cfg.Secret))
	require.NoError(t, err)
	require.NoError(t, singleton.DB.Create(&model.JWTSession{KeyID: "current", UserID: 1, ExpiresAt: until}).Error)
	live, resp := backendTestContext("192.0.2.1", "GET", dest, "")
	live.Request.AddCookie(paired)
	live.Request.AddCookie(&http.Cookie{Name: "nz-jwt", Value: token})
	require.True(t, checkBackendAccess(live, cfg, dest))
	require.Empty(t, resp.Result().Cookies())
	require.True(t, streamSessionActive("current"))
	missing, recheck := backendTestContext("192.0.2.1", "GET", "/dashboard/", "")
	missing.Request.AddCookie(paired)
	require.False(t, checkBackendAccess(missing, cfg, "/dashboard/"))
	require.Contains(t, recheck.Body.String(), "登录已过期")
	require.True(t, streamSessionActive("current"))
}
