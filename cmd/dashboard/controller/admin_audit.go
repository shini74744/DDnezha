package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"github.com/gin-gonic/gin"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"log"
	"net"
	"strconv"
	"strings"
	"time"
)

// #nosec G101 -- The keys are request route templates and the values are audit display labels.
var adminOperations = map[string]string{
	"/agent-credentials/issue": "签发 Agent 凭证", "/agent-credentials/reuse": "重新签发 Agent 凭证", "/agent-credentials/delete": "删除 Agent 凭证", "/agent-credentials/migrate": "迁移 Agent 凭证",
	"/waf/credentials/admit": "允许 Agent 注册", "/waf/release-uuid": "解除 UUID 限制", "/server/replacement-command": "生成替换安装命令",
	"/terminal-sessions/tmux/create": "创建 tmux 会话", "/terminal-sessions/tmux/attach": "接入 tmux 会话", "/terminal-sessions/tmux/install": "安装 tmux",
	"/terminal-sessions/keep": "修改会话保留", "/terminal-sessions/stop": "关闭会话",
	"/backup/plan": "保存备份计划", "/backup/targets": "修改备份目标", "/backup/targets/:id": "删除备份目标", "/backup/targets/:id/command": "查看备份对接命令",
	"/logout": "退出登录", "/profile": "修改账号密码", "/profile/danger": "修改危险操作验证", "/profile/danger/verify": "二次验证",
	"/profile/totp/setup": "设置身份验证器", "/profile/totp/confirm": "绑定身份验证器", "/profile/totp/cancel": "取消绑定流程",
	"/profile/totp/disable": "解除身份验证器", "/profile/totp/policy": "修改登录验证", "/profile/totp/github": "修改 GitHub 验证", "/profile/totp/recovery": "重新生成恢复码",
	"/batch-delete/server": "删除服务器并卸载 Agent", "/force-update/server": "更新 Agent", "/api-tokens": "API 令牌", "/api-tokens/:id": "撤销 API 令牌",
	"/terminal": "新建网页 SSH", "/terminal-sessions/resume": "恢复网页 SSH", "/ws/terminal/:id": "网页 SSH 连接", "/file": "文件管理",
	"/cron/:id/manual": "执行任务", "/cron": "创建任务", "/cron/:id": "修改任务", "/server/config/:id": "查看 Agent 配置", "/server/config": "修改 Agent 配置",
	"/ssh-login/prepare": "进入 SSH 安全",
	"/cron/prepare":      "打开新建任务表单", "/cron/:id/prepare": "打开编辑任务表单", "/cron/:id/manual/prepare": "打开任务执行确认",
	"/backup/deliveries/:id/download": "下载备份或恢复包", "/backup/deliveries/:id/authorize": "申请下载备份", "/backup/run": "立即备份",
	"/setting": "修改系统设置", "/setting/appearance": "修改前台美化", "/setting/dashboard-appearance": "修改后台美化", "/setting/access-passwords": "访问密码设置",
	"/setting/link-atlas": "修改链路星图", "/server/:id": "编辑服务器", "/user": "添加用户", "/batch-delete/user": "删除用户", "/maintenance": "系统维护",
}

// #nosec G101 -- The keys are resource names and the values are audit display labels.
var adminResources = map[string]string{
	"server": "服务器", "batch-delete": "批量删除", "terminal-sessions": "终端会话", "terminal-commands": "快捷命令", "agent-credentials": "Agent 认证",
	"server-group": "服务器分组", "logo": "厂商图标", "setting": "系统设置", "backup": "数据备份", "waf": "安全防护", "alert-rule": "告警规则", "service": "监控服务",
	"transfer": "迁移", "ddns": "动态域名", "nat": "内网穿透", "notification": "通知", "notification-group": "通知分组", "online-user": "在线用户",
	"server-expiry": "到期提醒", "ssh-login": "SSH 登录监控", "oauth2": "第三方登录",
}

func auditTarget(c *gin.Context, route string) string {
	ids := []uint64{}
	if n, err := strconv.ParseUint(c.Param("id"), 10, 64); err == nil && n != 0 {
		ids = append(ids, n)
	}
	if (strings.HasPrefix(route, "/batch-") || route == "/force-update/server" || route == "/server/config" || route == "/file" || route == "/terminal" || strings.HasPrefix(route, "/terminal-sessions/") || route == "/agent-credentials/migrate") && c.Request.ContentLength > 0 && c.Request.ContentLength <= 1<<20 {
		b, err := dangerBody(c)
		if err == nil {
			var list []uint64
			var v struct {
				IDs       []uint64 `json:"ids"`
				ServerIDs []uint64 `json:"server_ids"`
				ServerID  uint64   `json:"server_id"`
			}
			if json.Unmarshal(b, &list) == nil {
				ids = append(ids, list...)
			} else if json.Unmarshal(b, &v) == nil {
				if v.ServerID > 0 {
					ids = append(ids, v.ServerID)
				}
				ids = append(ids, v.IDs...)
				ids = append(ids, v.ServerIDs...)
			}
		}
	}
	if len(ids) == 0 {
		return ""
	}
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		out = append(out, "#"+strconv.FormatUint(id, 10))
	}
	return strings.Join(out, ", ")
}

func writeAudit(c *gin.Context, u *model.User, action, result, target string) {
	if u == nil || !u.Role.IsAdmin() || singleton.DB == nil {
		return
	}
	source := "网页"
	if APITokenFromContext(c) != nil {
		source = "API"
	}
	ip := net.ParseIP(c.GetString(model.CtxKeyRealIPStr))
	ipText := ""
	if ip != nil {
		ipText = ip.String()
	}
	row := model.AdminActionLog{UserID: u.ID, Username: u.Username, Source: source, IP: ipText, Action: action, Route: c.Request.Method + " " + c.FullPath(), Result: result, Target: target, Verified: c.GetBool("danger-verified")}
	if singleton.DB.Create(&row).Error != nil {
		log.Printf("NEZHA>> 管理员操作日志写入失败 user=%d route=%s", u.ID, row.Route)
	}
}
func auditLogin(c *gin.Context, id uint64, result string) {
	if singleton.DB == nil || id == 0 {
		return
	}
	var u model.User
	if singleton.DB.Select("id", "username", "role").First(&u, id).Error == nil {
		writeAudit(c, &u, "登录后台", result, "")
	}
}
func adminAudit(c *gin.Context) {
	raw, _ := c.Get(model.CtxKeyAuthorizedUser)
	u, ok := raw.(*model.User)
	if !ok || u == nil || !u.Role.IsAdmin() {
		return
	}
	route := strings.TrimPrefix(c.FullPath(), "/api/v1")
	if route == "/refresh-token" || route == "/terminal-sessions/tmux/install-status" || route == "/terminal-sessions/list" {
		return
	}
	if c.Request.Method == "GET" && route != "/server/config/:id" && route != "/backup/deliveries/:id/download" && route != "/backup/targets/:id/command" && route != "/ws/terminal/:id" && route != "/ws/file/:id" && route != "/notification/:id/editor" {
		return
	}
	action := adminOperations[route]
	if action == "" {
		category := adminResources[strings.Split(strings.TrimPrefix(route, "/"), "/")[0]]
		if category == "" {
			category = "后台操作"
		}
		action = category + " · " + route
	}
	target := auditTarget(c, route)
	actor := *u
	defer func() {
		result := "failed"
		if c.GetBool("action-success") {
			result = "success"
		} else if c.Writer.Status() == 428 {
			result = "challenge"
		} else if c.IsAborted() || c.Writer.Status() == 403 {
			result = "denied"
		}
		if k := c.GetString("danger-action"); k != "" && route == "/profile/danger/verify" {
			if k == "user" {
				action += " · 添加面板账号"
			} else {
				action += " · " + dangerLabels[k]
			}
		}
		if id := c.GetUint64("audit-id"); id != 0 {
			target = "#" + strconv.FormatUint(id, 10)
		}
		writeAudit(c, &actor, action, result, target)
	}()
	c.Next()
}

func adminLogs(c *gin.Context) (gin.H, error) {
	c.Header("Cache-Control", "no-store")
	if !callerIsAdmin(c) || APITokenFromContext(c) != nil || c.GetString(jwtClaimKeyID) == "" {
		return nil, errors.New("仅限已登录的管理员")
	}
	db := singleton.DB.Model(&model.AdminActionLog{})
	if q := strings.TrimSpace(c.Query("q")); q != "" {
		if len(q) > 128 {
			return nil, errors.New("查询内容过长")
		}
		pat := "%" + q + "%"
		db = db.Where("username LIKE ? OR action LIKE ? OR route LIKE ? OR target LIKE ? OR ip LIKE ?", pat, pat, pat, pat, pat)
	}
	if result := c.Query("result"); result != "" {
		db = db.Where("result = ?", result)
	}
	for _, field := range []string{"from", "to"} {
		if t := c.Query(field); t != "" {
			dt, e := time.Parse(time.RFC3339, t)
			if e != nil {
				return nil, fmt.Errorf("日期格式无效")
			}
			if field == "from" {
				db = db.Where("created_at >= ?", dt.Local())
			} else {
				db = db.Where("created_at < ?", dt.Local())
			}
		}
	}
	page, _ := strconv.Atoi(c.Query("page"))
	if page < 1 || page > 1000000 {
		page = 1
	}
	var total int64
	rows := []model.AdminActionLog{}
	if db.Count(&total).Error != nil || db.Order("id DESC").Offset((page-1)*30).Limit(30).Find(&rows).Error != nil {
		return nil, errors.New("无法读取操作日志")
	}
	return gin.H{"total": total, "items": rows}, nil
}
