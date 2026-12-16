package controller

import (
	"github.com/gin-gonic/gin"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"log"
	"time"
)

var publishLoginNotice = singleton.PublishLoginNotice

// Fixed outcomes only; no request bodies, errors, tokens or second-factor codes.
func loginNotice(c *gin.Context, uid uint64, account, method string, reason singleton.LoginNoticeReason) {
	if reason != singleton.LoginSucceeded {
		auditLogin(c, uid, `failed`)
	} else if uid != 0 && singleton.DB != nil {
		// Only a completed sign-in updates the pair, never token refresh or profile edits.
		ip := ""
		if addr := accessAddress(onlineVisitorIP(c)); addr.IsValid() {
			ip = addr.String()
		}
		now := time.Now()
		if err := singleton.DB.Model(&model.User{}).Where("id = ? AND (last_login_at IS NULL OR last_login_at < ?)", uid, now).
			UpdateColumns(map[string]any{"last_login_ip": ip, "last_login_at": now}).Error; err != nil {
			log.Printf("NEZHA>> failed to record latest login for user %d", uid)
		}
	}
	publishLoginNotice(singleton.LoginNotice{UserID: uid, Account: account, Method: method,
		IP: c.GetString(model.CtxKeyRealIPStr), Reason: reason})
}

// This helper is only used for failed password-login requests. The event is
// transient; delivery requires an explicit recipient opt-in and current access.
func passwordLoginFailureNotice(c *gin.Context, uid uint64, account, password string, reason singleton.LoginNoticeReason) {
	if reason != singleton.LoginSucceeded {
		auditLogin(c, uid, `failed`)
	}
	event := singleton.LoginNotice{UserID: uid, Account: account, Method: "账号密码", IP: c.GetString(model.CtxKeyRealIPStr), Reason: reason}
	if reason != singleton.LoginSucceeded {
		event.AttemptedPassword = singleton.NewLoginAttemptPassword(password)
	}
	publishLoginNotice(event)
}
