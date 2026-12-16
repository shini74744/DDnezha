package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"github.com/gin-gonic/gin"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"golang.org/x/crypto/bcrypt"
	"io"
	"net/http"
)

type accessPasswordSettings struct {
	FrontendWhitelist model.AccessWhitelist        `json:"frontend_ip_allowlist"`
	BackendWhitelist  model.AccessWhitelist        `json:"backend_ip_allowlist"`
	ClientIP          string                       `json:"client_ip"`
	FrontendSchedule  model.AccessPasswordSchedule `json:"frontend_password_schedule"`
	BackendSchedule   model.AccessPasswordSchedule `json:"backend_password_schedule"`
	FrontendRequired  bool                         `json:"frontend_password_required"`
	BackendRequired   bool                         `json:"backend_password_required"`
	Failures          int                          `json:"backend_password_failures"`
	BanMinutes        int                          `json:"backend_password_ban_minutes"`
}

func accessPasswordSettingsLocked() accessPasswordSettings {
	cfg := backendAccessConfigLocked()
	return accessPasswordSettings{FrontendRequired: singleton.Conf.FrontendPasswordHash != "", BackendRequired: cfg.Hash != "", Failures: cfg.Failures, BanMinutes: cfg.BanMinutes, FrontendSchedule: singleton.Conf.FrontendPasswordSchedule.WithDefaults(), BackendSchedule: cfg.Schedule.WithDefaults()}
}
func accessSettingsFor(c *gin.Context) accessPasswordSettings {
	c.Header("Cache-Control", "private, no-store")
	s := accessPasswordSettingsLocked()
	s.FrontendWhitelist = singleton.Conf.FrontendWhitelist
	s.BackendWhitelist = singleton.Conf.BackendWhitelist
	if ip := accessVisitor(c, singleton.Conf.WebRealIPHeader); ip.IsValid() {
		s.ClientIP = ip.String()
	}
	return s
}
func getAccessPasswordSettings(c *gin.Context) (any, error) {
	settingsMutationMu.Lock()
	defer settingsMutationMu.Unlock()
	return accessSettingsFor(c), nil
}
func updateAccessPasswordSettings(c *gin.Context) (any, error) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	var form struct {
		FrontendWhitelist *model.AccessWhitelist        `json:"frontend_ip_allowlist"`
		BackendWhitelist  *model.AccessWhitelist        `json:"backend_ip_allowlist"`
		FrontendSchedule  *model.AccessPasswordSchedule `json:"frontend_password_schedule"`
		BackendSchedule   *model.AccessPasswordSchedule `json:"backend_password_schedule"`
		Frontend          *string                       `json:"frontend_password"`
		ClearFrontend     bool                          `json:"clear_frontend_password"`
		Backend           *string                       `json:"backend_password"`
		ClearBackend      bool                          `json:"clear_backend_password"`
		Failures          *int                          `json:"backend_password_failures"`
		BanMinutes        *int                          `json:"backend_password_ban_minutes"`
	}
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&form); err != nil {
		return nil, err
	}
	var trailing any
	if decoder.Decode(&trailing) != io.EOF {
		return nil, errors.New("unexpected trailing JSON")
	}
	if form.FrontendWhitelist == nil && form.BackendWhitelist == nil && form.Frontend == nil && form.Backend == nil && !form.ClearFrontend && !form.ClearBackend && form.Failures == nil && form.BanMinutes == nil && form.FrontendSchedule == nil && form.BackendSchedule == nil {
		return nil, errors.New("请选择要修改的访问设置")
	}
	if form.Failures != nil && (*form.Failures < 1 || *form.Failures > 100) {
		return nil, errors.New("错误次数应为 1–100 次")
	}
	if form.BanMinutes != nil && (*form.BanMinutes < 1 || *form.BanMinutes > 10080) {
		return nil, errors.New("封禁时长应为 1–10080 分钟")
	}
	for _, schedule := range []*model.AccessPasswordSchedule{form.FrontendSchedule, form.BackendSchedule} {
		if schedule != nil {
			if err := schedule.Validate(); err != nil {
				return nil, err
			}
			*schedule = schedule.WithDefaults()
		}
	}
	for i, list := range []*model.AccessWhitelist{form.FrontendWhitelist, form.BackendWhitelist} {
		if list != nil {
			if err := list.Normalize(); err != nil {
				return nil, fmt.Errorf("%s白名单 · %w", []string{"前台", "后台"}[i], err)
			}
		}
	}
	hash := func(password *string, clear bool) (string, error) {
		if clear && password != nil && *password != "" {
			return "", errors.New("设置新密码与清除密码不能同时选择")
		}
		if password == nil || *password == "" {
			return "", nil
		}
		if len(*password) > 72 {
			return "", errors.New("密码最多 72 字节")
		}
		value, err := bcrypt.GenerateFromPassword([]byte(*password), bcrypt.DefaultCost)
		return string(value), err
	}
	front, err := hash(form.Frontend, form.ClearFrontend)
	if err != nil {
		return nil, err
	}
	back, err := hash(form.Backend, form.ClearBackend)
	if err != nil {
		return nil, err
	}
	settingsMutationMu.Lock()
	defer settingsMutationMu.Unlock()
	conf := singleton.Conf
	ip := accessVisitor(c, conf.WebRealIPHeader)
	if !conf.BackendWhitelist.Allows(ip) {
		return nil, errors.New("访问权限已变化，请重新加载")
	}
	if form.BackendWhitelist != nil && !form.BackendWhitelist.Allows(ip) {
		return nil, errors.New("后台白名单必须包含当前 IP 或所在网段，以免失去访问权限")
	}
	oldF, oldB := conf.FrontendWhitelist, conf.BackendWhitelist
	if form.FrontendWhitelist != nil {
		conf.FrontendWhitelist = *form.FrontendWhitelist
	}
	if form.BackendWhitelist != nil {
		conf.BackendWhitelist = *form.BackendWhitelist
	}
	oldFrontSchedule, oldBackSchedule := conf.FrontendPasswordSchedule, conf.BackendPasswordSchedule
	oldFront, oldBack, oldFailures, oldMinutes := conf.FrontendPasswordHash, conf.BackendPasswordHash, conf.BackendPasswordFailures, conf.BackendPasswordBanMinutes
	if form.ClearFrontend {
		conf.FrontendPasswordHash = ""
	} else if front != "" {
		conf.FrontendPasswordHash = front
	}
	if form.ClearBackend {
		conf.BackendPasswordHash = ""
	} else if back != "" {
		conf.BackendPasswordHash = back
	}
	if form.Failures != nil {
		conf.BackendPasswordFailures = *form.Failures
	}
	if form.BanMinutes != nil {
		conf.BackendPasswordBanMinutes = *form.BanMinutes
	}
	if form.FrontendSchedule != nil {
		conf.FrontendPasswordSchedule = *form.FrontendSchedule
	}
	if form.BackendSchedule != nil {
		conf.BackendPasswordSchedule = *form.BackendSchedule
	}
	if err := conf.Save(); err != nil {
		conf.FrontendWhitelist, conf.BackendWhitelist = oldF, oldB
		conf.FrontendPasswordSchedule, conf.BackendPasswordSchedule = oldFrontSchedule, oldBackSchedule
		conf.FrontendPasswordHash, conf.BackendPasswordHash, conf.BackendPasswordFailures, conf.BackendPasswordBanMinutes = oldFront, oldBack, oldFailures, oldMinutes
		return nil, err
	}
	if form.BackendWhitelist != nil {
		dropExcludedSockets(conf.BackendWhitelist)
	}
	// Keep the saving browser usable after enabling or rotating the entry password.
	if back != "" {
		writeBackendCookie(c, backendAccessConfigLocked())
	}
	if form.ClearBackend {
		c.SetSameSite(http.SameSiteLaxMode)
		c.SetCookie(backendPasswordCookie, "", -1, "/", "", accessCookieSecure(c), true)
	}
	return accessSettingsFor(c), nil
}
