package controller

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"

	jwt "github.com/appleboy/gin-jwt/v2"
	"github.com/gin-contrib/pprof"
	"github.com/gin-gonic/gin"
	swaggerfiles "github.com/swaggo/files"
	ginSwagger "github.com/swaggo/gin-swagger"

	"github.com/nezhahq/nezha/cmd/dashboard/controller/waf"
	docs "github.com/nezhahq/nezha/cmd/dashboard/docs"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/pkg/utils"
	"github.com/nezhahq/nezha/service/singleton"
)

func ServeWeb(frontendDist fs.FS) http.Handler {
	gin.SetMode(gin.ReleaseMode)
	r := gin.Default()
	r.Use(waf.RealIp)
	r.Use(auxiliaryIP)

	if singleton.Conf.Debug {
		gin.SetMode(gin.DebugMode)
		pprof.Register(r)
	}
	if singleton.Conf.Debug {
		log.Printf("NEZHA>> Swagger(%s) UI available at http://localhost:%d/swagger/index.html", docs.SwaggerInfo.Version, singleton.Conf.ListenPort)
		r.GET("/swagger/*any", ginSwagger.WrapHandler(swaggerfiles.Handler))
	}

	r.Use(waf.Waf)
	r.Use(recordPath)

	routers(r, frontendDist)

	kickoffTransferGC()

	return r
}

func routers(r *gin.Engine, frontendDist fs.FS) {
	authMiddleware, err := jwt.New(initParams())
	if err != nil {
		log.Fatal("JWT Error:" + err.Error())
	}
	if err := authMiddleware.MiddlewareInit(); err != nil {
		log.Fatal("authMiddleware.MiddlewareInit Error:" + err.Error())
	}
	// /mcp — Model Context Protocol endpoint, authenticated by PAT only (闸 1 + 闸 2)。
	// 不放在 /api/v1 下：MCP client 配置 URL 更短，且 MCP transport 协议演进与 REST API
	// 解耦。鉴权一律走 apiTokenAuthMiddleware；不接受 JWT 以避免浏览器误触。
	// mcpOriginGuard 防止 DNS rebinding / 浏览器跨站调用。
	r.POST("/mcp", mcpOriginGuard(), apiTokenAuthMiddleware(), mcpEndpoint)
	// Streamable HTTP 规范要求：不实现 standalone SSE / session 时，GET / DELETE
	// 必须显式返回 405，让客户端走 POST-only 路径并跳过 session 终止流程。
	// 不显式注册时，Gin 会走 NoRoute → fallbackToFrontend，对 MCP 客户端是 HTML/404。
	r.GET("/mcp", mcpOriginGuard(), mcpMethodNotAllowed)
	r.DELETE("/mcp", mcpOriginGuard(), mcpMethodNotAllowed)
	r.GET("/mcp/download/:token", mcpOriginGuard(), transferDownloadHandler)
	r.POST("/mcp/upload/:token", mcpOriginGuard(), transferUploadHandler)
	registerAgentcompatRoutes(r)
	registerAccessSky(r)
	registerTelegramTerminalRoutes(r, frontendDist)

	api := r.Group("api/v1", privateResponse, ddnezhaRequestBodyLimitMiddleware())
	api.POST("/login", backendIP, backendPasswordGate(), authMiddleware.LoginHandler)
	api.POST("/oauth2/totp", backendIP, backendPasswordGate(), csrfMiddleware(), commonHandler(verifyOAuthTOTP(authMiddleware)))
	api.POST("/frontend-auth", frontendIP, frontendPasswordLogin)
	api.POST("/backend-auth", backendIP, backendPasswordLogin)
	api.GET("/oauth2/:provider", backendIP, backendPasswordGate(), commonHandler(oauth2redirect))

	fallbackAuthMw := fallbackAuthMiddleware(authMiddleware)
	api.GET("/login-options", backendIP, backendPasswordGate(), loginOptions)
	api.GET("/oauth2/callback", backendIP, backendPasswordGate(), fallbackAuthMw, commonHandler(oauth2callback(authMiddleware)))

	jwtMw := authMiddleware.MiddlewareFunc()
	patMw := apiTokenAuthMiddleware()
	authMw := jwtOrPATAuthMiddleware(patMw, jwtMw)
	// optional 路由：ForceAuth=true 走严格 PAT-or-JWT；ForceAuth=false 走
	// PAT-or-FallbackJWT，保证两种模式下 PAT 都会被解析，restScopeMiddleware
	// 才能按 scope 真实收口（否则匿名 PAT 请求会被当 guest，scope 失效）。
	optionalAuthMw := utils.IfOr(singleton.Conf.ForceAuth, authMw, patOrFallbackAuthMiddleware(patMw, fallbackAuthMw))

	siteAuth := siteIdentity(optionalAuthMw, singleton.Conf.ForceAuth)
	optionalAuth := api.Group("", frontendIP, siteAuth, frontendPasswordGate())
	optionalAuth.GET("/link-atlas/history", restScopeMiddleware(model.ScopeInventoryRead), commonHandler(getAtlasHistory))
	optionalAuth.GET("/link-atlas", restScopeMiddleware(model.ScopeInventoryRead), commonHandler(getLinkAtlas))
	optionalAuth.GET("/ws/server", restScopeMiddleware(model.ScopeInventoryRead), commonHandler(serverStream))
	// Shared data needs either an unlocked front end or a verified account
	// with backend access. The login screen has its own minimal bootstrap.
	shared := api.Group("", commonIP, siteAuth, sharedDataGate)
	shared.GET("/setting", restScopeMiddleware(model.ScopeAdminAll), commonHandler(listConfig))
	shared.GET("/server-group", restScopeMiddleware(model.ScopeInventoryRead), commonHandler(listServerGroup))
	shared.GET("/logo/assets/:name", restScopeMiddleware(model.ScopeInventoryRead), serveLogoAsset)
	shared.HEAD("/logo/assets/:name", restScopeMiddleware(model.ScopeInventoryRead), serveLogoAsset)

	optionalAuth.GET("/server-traffic", restScopeMiddleware(model.ScopeInventoryRead), commonHandler(showPlanTraffic))
	optionalAuth.GET("/service", restScopeMiddleware(model.ScopeServiceRead), commonHandler(showService))
	optionalAuth.GET("/service/server", restScopeMiddleware(model.ScopeServiceRead), commonHandler(listServerWithServices))
	optionalAuth.GET("/service/:id/history", restScopeMiddleware(model.ScopeServiceRead), commonHandler(getServiceHistory))
	optionalAuth.GET("/server/:id/service", restScopeMiddleware(model.ScopeServiceRead), commonHandler(listServerServices))
	optionalAuth.GET("/server/:id/online-history", restScopeMiddleware(model.ScopeServerRead), commonHandler(getServerOnlineHistory))
	optionalAuth.GET("/server/:id/metrics", restScopeMiddleware(model.ScopeServerRead), commonHandler(getServerMetrics))
	optionalAuth.GET("/server/:id/last-report", restScopeMiddleware(model.ScopeServerRead), commonHandler(getServerLastReport))
	optionalAuth.GET("/server/:id/bgp", restScopeMiddleware(model.ScopeServerRead), csrfMiddleware(), commonHandler(getBGP))
	optionalAuth.GET("/server/:id/return-route", restScopeMiddleware(model.ScopeServerRead), csrfMiddleware(), commonHandler(getReturnRoute))
	optionalAuth.GET("/server/:id/streaming", restScopeMiddleware(model.ScopeServerRead), csrfMiddleware(), commonHandler(getStreaming))
	optionalAuth.GET("/server/:id/latency", restScopeMiddleware(model.ScopeServerRead), csrfMiddleware(), commonHandler(getLatency))
	optionalAuth.GET("/server/:id/latency/history/:target", restScopeMiddleware(model.ScopeServerRead), csrfMiddleware(), commonHandler(getLatencyHistory))
	optionalAuth.GET("/server/:id/latency/snapshots/:at", restScopeMiddleware(model.ScopeServerRead), csrfMiddleware(), commonHandler(getLatencySnapshot))
	optionalAuth.GET("/server/:id/connectivity", restScopeMiddleware(model.ScopeServerRead), csrfMiddleware(), commonHandler(getConnectivity))

	// CSRF middleware applies group-wide. Safe methods short-circuit and
	// PAT bearer requests bypass — so the only callers gated are
	// cookie-JWT POST/PATCH/PUT/DELETE, which is exactly the H6 surface.
	frontAuth := api.Group("", frontendIP, backendIP, authMw, adminAudit, csrfMiddleware())
	auth := api.Group("", backendIP, guardPanelSockets, authMw, adminAudit, backendPasswordGate(), csrfMiddleware(), requireDanger)
	frontAuth.POST("/server/:id/bgp", restScopeMiddleware(model.ScopeServiceWrite), frontendPasswordGate(), commonHandler(startBGP))
	frontAuth.POST("/server/:id/return-route", restScopeMiddleware(model.ScopeServiceWrite), frontendPasswordGate(), commonHandler(startReturnRoute))
	frontAuth.POST("/server/:id/return-route/:target/:family", restScopeMiddleware(model.ScopeServiceWrite), frontendPasswordGate(), commonHandler(startReturnRouteTarget))
	frontAuth.POST("/server/:id/streaming", restScopeMiddleware(model.ScopeServiceWrite), frontendPasswordGate(), commonHandler(startStreaming))
	frontAuth.POST("/server/:id/connectivity/:target", restScopeMiddleware(model.ScopeServiceWrite), frontendPasswordGate(), commonHandler(startConnectivityTarget))
	frontAuth.POST("/server/:id/latency", restScopeMiddleware(model.ScopeServiceWrite), frontendPasswordGate(), commonHandler(startLatency))
	frontAuth.POST("/server/:id/connectivity", restScopeMiddleware(model.ScopeServiceWrite), frontendPasswordGate(), commonHandler(startConnectivity))

	// 「自我管理」类端点 — 显式禁止 PAT 访问（避免 PAT 自我提权链）。
	patForbidden := restPATForbiddenMiddleware()
	auth.POST("/refresh-token", patForbidden, authMiddleware.RefreshHandler)
	api.POST("/logout", commonIP, authMw, adminAudit, csrfMiddleware(), patForbidden, commonHandler(logout))
	auth.GET("/profile/danger", patForbidden, commonHandler(getDanger))
	auth.PUT("/profile/danger", patForbidden, commonHandler(setDanger))
	auth.POST("/profile/danger/verify", patForbidden, commonHandler(verifyDanger))
	auth.GET("/admin-operation-logs", patForbidden, adminHandler(adminLogs))
	auth.POST("/backup/deliveries/:id/authorize", patForbidden, adminHandler(permitBackup))
	auth.GET("/profile", patForbidden, commonHandler(getProfile))
	auth.POST("/profile", patForbidden, commonHandler(updateProfile))
	auth.GET("/profile/totp", patForbidden, commonHandler(getTOTPStatus))
	auth.POST("/profile/totp/setup", patForbidden, commonHandler(beginTOTP))
	auth.POST("/profile/totp/confirm", patForbidden, commonHandler(confirmTOTP))
	auth.POST("/profile/totp/cancel", patForbidden, commonHandler(cancelTOTP))
	auth.POST("/profile/totp/disable", patForbidden, commonHandler(disableTOTP))
	auth.POST("/profile/totp/recovery", patForbidden, commonHandler(regenerateTOTPRecovery))
	auth.POST("/profile/totp/github", patForbidden, commonHandler(updateTOTPGitHub))
	auth.POST("/profile/totp/policy", patForbidden, commonHandler(updateTOTPLoginPolicy))
	auth.POST("/oauth2/:provider/unbind", patForbidden, commonHandler(unbindOauth2))
	auth.GET("/api-tokens", patForbidden, commonHandler(listAPITokens))
	auth.POST("/api-tokens", patForbidden, commonHandler(createAPIToken))
	auth.DELETE("/api-tokens/:id", patForbidden, commonHandler(deleteAPIToken))

	// Personal saved text, not remote execution; browser session only, owner isolated.
	auth.GET("/terminal-commands", patForbidden, commonHandler(listTerminalCommands))
	auth.POST("/terminal-commands", patForbidden, commonHandler(createTerminalCommand))
	auth.PUT("/terminal-commands/:id", patForbidden, commonHandler(updateTerminalCommand))
	auth.DELETE("/terminal-commands/:id", patForbidden, commonHandler(deleteTerminalCommand))

	// 资源族划分：
	//   - nezha:inventory:* —— 对“服务器台账”的枚举与删除（列出 server / server-group、
	//     删除 server / server-group）。这是管理后台清单管理动作。
	//   - nezha:server:*    —— 对已知 server 的运行态操作（exec、文件读写、编辑配置、
	//     force-update、batch-move）。
	auth.POST("/terminal-sessions/list", patForbidden, commonHandler(listTerminalSessions))
	auth.POST("/terminal-sessions/keep", patForbidden, commonHandler(keepTerminalSession))
	auth.POST("/terminal-sessions/resume", patForbidden, commonHandler(resumeNativeTerminal))
	auth.POST("/terminal-sessions/stop", patForbidden, commonHandler(stopNativeTerminal))
	auth.POST("/terminal-sessions/tmux/create", patForbidden, commonHandler(createTmuxSession))
	auth.POST("/terminal-sessions/tmux/attach", patForbidden, commonHandler(attachTmuxSession))
	auth.POST("/terminal-sessions/tmux/end", patForbidden, commonHandler(endTmuxSession))
	auth.POST("/terminal-sessions/tmux/window/create", patForbidden, commonHandler(createTmuxWindow))
	auth.POST("/terminal-sessions/tmux/window/end", patForbidden, commonHandler(endTmuxWindow))
	auth.POST("/terminal-sessions/tmux/install", patForbidden, commonHandler(installTmux))
	auth.POST("/terminal-sessions/tmux/install-status", patForbidden, commonHandler(tmuxInstallStatus))
	auth.POST("/terminal", restScopeMiddleware(model.ScopeServerExec), commonHandler(createTerminal))
	auth.GET("/ws/terminal/:id", restScopeMiddleware(model.ScopeServerExec), commonHandler(terminalStream))
	auth.POST("/file", restScopeAllOf(model.ScopeServerRead, model.ScopeServerWrite, model.ScopeServerDelete), commonHandler(createFM))
	auth.GET("/ws/file/:id", restScopeAllOf(model.ScopeServerRead, model.ScopeServerWrite, model.ScopeServerDelete), commonHandler(fmStream))
	auth.GET("/server", restScopeMiddleware(model.ScopeInventoryRead), listHandler(listServer))
	auth.POST("/agent-credentials/issue", patForbidden, commonHandler(issueAgentCredential))
	auth.GET("/agent-credentials/unused", patForbidden, pCommonHandler(listUnusedAgentCredentials))
	auth.POST("/agent-credentials/reuse", patForbidden, commonHandler(reuseUnusedAgentCredential))
	auth.POST("/agent-credentials/delete", patForbidden, commonHandler(deleteUnusedAgentCredential))
	auth.GET("/setting/link-atlas", patForbidden, adminHandler(getAtlasSettings))
	auth.PUT("/setting/link-atlas", patForbidden, adminHandler(saveAtlasSettings))
	auth.GET("/agent-credentials/migrations", restScopeMiddleware(model.ScopeAdminAll), adminHandler(listAgentCredentialMigrations))
	auth.POST("/agent-credentials/migrate", restScopeAllOf(model.ScopeAdminAll, model.ScopeServerExec), adminHandler(migrateAgentCredentials))
	auth.GET("/waf/credentials", restScopeMiddleware(model.ScopeAdminAll), pAdminHandler(listRejectedAgentCredentials))
	auth.POST("/waf/credentials/admit", patForbidden, adminHandler(admitAgentCredential))
	auth.PATCH("/server/:id", restScopeMiddleware(model.ScopeServerWrite), commonHandler(updateServer))
	auth.GET("/server/nic-change-reminders", restScopeMiddleware(model.ScopeInventoryRead), commonHandler(listNICSelectionNotices))
	auth.POST("/server/:id/nic-change-read", restScopeMiddleware(model.ScopeServerWrite), commonHandler(acknowledgeNICSelectionNotice))
	auth.GET("/server/:id/services", restScopeMiddleware(model.ScopeServerWrite), commonHandler(getServerServices))
	auth.PUT("/server/:id/services", restScopeMiddleware(model.ScopeServerWrite), commonHandler(setServerServices))
	auth.GET("/server/:id/home-network", restScopeMiddleware(model.ScopeServerWrite), commonHandler(getHomeNetwork))
	auth.PUT("/server/:id/home-network", restScopeMiddleware(model.ScopeServerWrite), commonHandler(setHomeNetwork))
	auth.GET("/server/config/:id", restScopeMiddleware(serverConfigSensitiveScope()), commonHandler(getServerConfig))
	auth.POST("/server/config", restScopeMiddleware(model.ScopeServerWrite), commonHandler(setServerConfig))
	auth.POST("/batch-delete/server", restScopeAllOf(model.ScopeInventoryDelete, model.ScopeServerExec), commonHandler(batchDeleteServer))
	auth.POST("/batch-move/server", restScopeMiddleware(model.ScopeServerWrite), commonHandler(batchMoveServer))
	auth.POST("/batch-visibility/server", restScopeMiddleware(model.ScopeServerWrite), commonHandler(batchUpdateServerVisibility))
	auth.POST("/force-update/server", restScopeMiddleware(model.ScopeServerWrite), commonHandler(forceUpdateServer))
	auth.GET("/logo/groups", restScopeMiddleware(model.ScopeInventoryRead), commonHandler(listLogoGroups))
	auth.POST("/logo/groups", restScopeMiddleware(model.ScopeAdminAll), adminHandler(saveLogoGroup))
	auth.PUT("/logo/groups/:id", restScopeMiddleware(model.ScopeAdminAll), adminHandler(saveLogoGroup))
	auth.DELETE("/logo/groups/:id", restScopeMiddleware(model.ScopeAdminAll), adminHandler(deleteLogoGroup))
	auth.GET("/logo/usage", restScopeMiddleware(model.ScopeAdminAll), adminHandler(listLogoUsage))
	auth.POST("/logo/batch-group", restScopeMiddleware(model.ScopeAdminAll), adminHandler(batchGroupLogos))
	auth.GET("/logo/library", restScopeMiddleware(model.ScopeInventoryRead), commonHandler(listLogoLibrary))
	auth.POST("/logo/library", restScopeMiddleware(model.ScopeAdminAll), adminHandler(createLogoLibrary))
	auth.PUT("/logo/library/:id", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateLogoLibrary))
	auth.DELETE("/logo/library/:id", restScopeMiddleware(model.ScopeAdminAll), adminHandler(deleteLogoLibrary))
	auth.POST("/logo/store", restScopeMiddleware(model.ScopeAdminAll), adminHandler(storeWebsiteLogo))
	auth.POST("/logo/fetch", restScopeMiddleware(model.ScopeAdminAll), adminHandler(fetchWebsiteLogo))
	auth.POST("/server/order", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateServerOrder))
	auth.POST("/server/reassign-ids", restScopeMiddleware(model.ScopeAdminAll), adminHandler(reassignServerIDs))
	auth.POST("/server-group", restScopeMiddleware(model.ScopeServerWrite), commonHandler(createServerGroup))
	auth.PATCH("/server-group/:id", restScopeMiddleware(model.ScopeServerWrite), commonHandler(updateServerGroup))
	auth.POST("/batch-delete/server-group", restScopeMiddleware(model.ScopeInventoryDelete), commonHandler(batchDeleteServerGroup))

	// transfer — 严格使用 nezha:transfer 资源族 scope（read/write/delete）。
	// 注意：曾经计划让 nezha:server:read 兼听只读 transfer，但 restScopeMiddleware
	// / APIToken.HasScope 不做 server↔transfer 别名展开，前端 SCOPE_OPTIONS 也已经
	// 单独暴露 nezha:transfer:read，所以这里维持精确匹配语义。
	auth.GET("/transfer", restScopeMiddleware(model.ScopeTransferRead), listHandler(listServerTransfer))
	auth.POST("/transfer/:id/cancel", restScopeMiddleware(model.ScopeTransferWrite), commonHandler(cancelServerTransfer))
	auth.POST("/transfer/:id/retry", restScopeMiddleware(model.ScopeTransferWrite), commonHandler(retryServerTransfer))
	auth.GET("/ws/transfer", restScopeMiddleware(model.ScopeTransferRead), commonHandler(transferStream))

	// service monitor
	auth.GET("/service/list", restScopeMiddleware(model.ScopeServiceRead), listHandler(listService))
	auth.POST("/service", restScopeMiddleware(model.ScopeServiceWrite), commonHandler(createService))
	auth.POST("/service/order", restScopeMiddleware(model.ScopeServiceWrite), commonHandler(updateServiceOrder))
	auth.PATCH("/service/:id", restScopeMiddleware(model.ScopeServiceWrite), commonHandler(updateService))
	auth.POST("/batch-delete/service", restScopeMiddleware(model.ScopeServiceDelete), commonHandler(batchDeleteService))

	auth.POST("/ssh-login/prepare", patForbidden, adminHandler(prepareDangerAction))
	auth.GET("/ssh-login/:id/events", restScopeMiddleware(model.ScopeAdminAll), adminHandler(listSSHLoginEvents))
	auth.GET("/ssh-login/:id/bans", restScopeMiddleware(model.ScopeAdminAll), adminHandler(listSSHLoginBans))
	auth.POST("/ssh-login/ip-action", restScopeMiddleware(model.ScopeAdminAll), adminHandler(sshLoginIPAction))
	auth.GET("/ssh-login", restScopeMiddleware(model.ScopeAdminAll), adminHandler(listSSHLogin))
	auth.PUT("/ssh-login", restScopeMiddleware(model.ScopeAdminAll), adminHandler(saveSSHLogin))
	auth.POST("/ssh-login/unban", restScopeMiddleware(model.ScopeAdminAll), adminHandler(unbanSSHLogin))
	auth.GET("/server-expiry", restScopeMiddleware(model.ScopeAdminAll), adminHandler(listServerExpiry))
	auth.PUT("/server-expiry", restScopeMiddleware(model.ScopeAdminAll), adminHandler(saveServerExpiry))
	auth.GET("/notification-group", restScopeMiddleware(model.ScopeNotificationGroupRead), commonHandler(listNotificationGroup))
	auth.POST("/notification-group", restScopeMiddleware(model.ScopeNotificationGroupWrite), commonHandler(createNotificationGroup))
	auth.PATCH("/notification-group/:id", restScopeMiddleware(model.ScopeNotificationGroupWrite), commonHandler(updateNotificationGroup))
	auth.POST("/batch-delete/notification-group", restScopeMiddleware(model.ScopeNotificationGroupDelete), commonHandler(batchDeleteNotificationGroup))

	auth.GET("/notification", restScopeMiddleware(model.ScopeNotificationRead), listHandler(listNotification))
	auth.GET("/notification/:id/editor", restScopeMiddleware(model.ScopeNotificationWrite), commonHandler(notificationEditor))
	auth.GET("/notification/:id/telegram-menu/status", restScopeMiddleware(model.ScopeNotificationWrite), commonHandler(notificationTelegramMenuStatus))
	auth.GET("/telegram-bot", restScopeMiddleware(model.ScopeNotificationWrite), commonHandler(telegramBotsResponse))
	auth.PATCH("/notification/:id/telegram-menu", restScopeMiddleware(model.ScopeNotificationWrite), commonHandler(saveTelegramBot))
	auth.POST("/notification", restScopeMiddleware(model.ScopeNotificationWrite), commonHandler(createNotification))
	auth.PATCH("/notification/:id", restScopeMiddleware(model.ScopeNotificationWrite), commonHandler(updateNotification))
	auth.POST("/batch-delete/notification", restScopeMiddleware(model.ScopeNotificationDelete), commonHandler(batchDeleteNotification))

	auth.GET("/alert-rule", restScopeMiddleware(model.ScopeAlertRuleRead), listHandler(listAlertRule))
	auth.POST("/alert-rule", restScopeMiddleware(model.ScopeAlertRuleWrite), commonHandler(createAlertRule))
	auth.PATCH("/alert-rule/:id", restScopeMiddleware(model.ScopeAlertRuleWrite), commonHandler(updateAlertRule))
	auth.POST("/batch-delete/alert-rule", restScopeMiddleware(model.ScopeAlertRuleDelete), commonHandler(batchDeleteAlertRule))

	auth.GET("/cron", restScopeMiddleware(model.ScopeCronRead), listHandler(listCron))
	auth.POST("/cron/preview", restScopeMiddleware(model.ScopeCronRead), commonHandler(previewCron))
	auth.POST("/cron/prepare", patForbidden, commonHandler(prepareDangerAction))
	auth.POST("/cron/:id/prepare", patForbidden, commonHandler(prepareDangerAction))
	auth.POST("/cron/:id/manual/prepare", patForbidden, commonHandler(prepareDangerAction))
	auth.POST("/cron", restScopeMiddleware(model.ScopeCronWrite), commonHandler(createCron))
	auth.PATCH("/cron/:id", restScopeMiddleware(model.ScopeCronWrite), commonHandler(updateCron))
	auth.POST("/cron/:id/manual", restScopeMiddleware(model.ScopeCronExec), commonHandler(manualTriggerCron))
	auth.POST("/batch-delete/cron", restScopeMiddleware(model.ScopeCronDelete), commonHandler(batchDeleteCron))

	auth.GET("/ddns", restScopeMiddleware(model.ScopeDDNSRead), listHandler(listDDNS))
	auth.GET("/ddns/providers", restScopeMiddleware(model.ScopeDDNSRead), commonHandler(listProviders))
	auth.POST("/ddns", restScopeMiddleware(model.ScopeDDNSWrite), commonHandler(createDDNS))
	auth.PATCH("/ddns/:id", restScopeMiddleware(model.ScopeDDNSWrite), commonHandler(updateDDNS))
	auth.POST("/batch-delete/ddns", restScopeMiddleware(model.ScopeDDNSDelete), commonHandler(batchDeleteDDNS))

	auth.GET("/nat", restScopeMiddleware(model.ScopeNATRead), listHandler(listNAT))
	auth.POST("/nat", restScopeMiddleware(model.ScopeNATWrite), commonHandler(createNAT))
	auth.PATCH("/nat/:id", restScopeMiddleware(model.ScopeNATWrite), commonHandler(updateNAT))
	auth.POST("/batch-delete/nat", restScopeMiddleware(model.ScopeNATDelete), commonHandler(batchDeleteNAT))

	// 管理员资源 — 仅 nezha:* / nezha:admin:* 持有者可调（adminHandler 进一步校验 user.Role）。
	auth.GET("/user", restScopeMiddleware(model.ScopeAdminAll), adminHandler(listUser))
	auth.POST("/user", restScopeMiddleware(model.ScopeAdminAll), adminHandler(createUser))
	auth.POST("/batch-delete/user", restScopeMiddleware(model.ScopeAdminAll), adminHandler(batchDeleteUser))
	auth.GET("/waf", restScopeMiddleware(model.ScopeAdminAll), pAdminHandler(listBlockedAddress))
	auth.GET("/waf/unknown-reports", restScopeMiddleware(model.ScopeAdminAll), pAdminHandler(listUnknownAgentReports))
	auth.GET("/waf/deleted-servers", restScopeMiddleware(model.ScopeAdminAll), pAdminHandler(listDeletedServers))
	auth.POST("/waf/release-uuid", restScopeMiddleware(model.ScopeAdminAll), adminHandler(releaseDeletedAgentUUID))
	auth.POST("/waf/deleted-servers/delete", restScopeMiddleware(model.ScopeAdminAll), adminHandler(deleteDeletedServerRecord))
	auth.GET("/waf/uuid-blacklist", restScopeMiddleware(model.ScopeAdminAll), pAdminHandler(listUUIDBlacklist))
	auth.GET("/server/operations", restScopeMiddleware(model.ScopeAdminAll), pAdminHandler(listServerOperations))
	auth.GET("/server/operation-servers", restScopeMiddleware(model.ScopeAdminAll), pAdminHandler(listOperationServers))
	auth.POST("/server/operations/delete", restScopeMiddleware(model.ScopeAdminAll), adminHandler(deleteServerOperationHistory))
	auth.POST("/server/replacement-command", patForbidden, adminHandler(createServerReplacement))
	auth.POST("/batch-delete/waf", restScopeMiddleware(model.ScopeAdminAll), adminHandler(batchDeleteBlockedAddress))
	auth.GET("/online-user", restScopeMiddleware(model.ScopeAdminAll), pAdminHandler(listOnlineUser))
	auth.POST("/online-user/batch-block", restScopeMiddleware(model.ScopeAdminAll), adminHandler(batchBlockOnlineUser))
	auth.PATCH("/setting", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateConfig))
	auth.GET("/setting/access-passwords", patForbidden, adminHandler(getAccessPasswordSettings))
	auth.PATCH("/setting/access-passwords", patForbidden, adminHandler(updateAccessPasswordSettings))
	auth.GET("/setting/dashboard-appearance", restScopeMiddleware(model.ScopeAdminAll), adminHandler(getDashboardAppearance))
	auth.PATCH("/setting/dashboard-appearance", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateDashboardAppearance))
	auth.GET("/setting/display", restScopeMiddleware(model.ScopeAdminAll), adminHandler(getDisplaySettings))
	auth.PATCH("/setting/display", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateDisplaySettings))
	auth.GET("/setting/return-route", restScopeMiddleware(model.ScopeAdminAll), adminHandler(getReturnRouteSettings))
	auth.PUT("/setting/return-route", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateReturnRouteSettings))
	auth.GET("/setting/detection-priority", restScopeMiddleware(model.ScopeAdminAll), adminHandler(getDetectionPriority))
	auth.PUT("/setting/detection-priority", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateDetectionPriority))
	auth.GET("/setting/bgp/automation", restScopeMiddleware(model.ScopeAdminAll), adminHandler(getBGPAutomation))
	auth.PUT("/setting/bgp/automation", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateBGPAutomation))
	auth.GET("/setting/connectivity/automation", restScopeMiddleware(model.ScopeAdminAll), adminHandler(getConnectivityAutomation))
	auth.PUT("/setting/connectivity/automation", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateConnectivityAutomation))
	auth.GET("/setting/latency", restScopeMiddleware(model.ScopeAdminAll), adminHandler(getLatencySettings))
	auth.PUT("/setting/latency", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateLatencySettings))
	auth.GET("/setting/connectivity", restScopeMiddleware(model.ScopeAdminAll), adminHandler(getConnectivitySettings))
	auth.PUT("/setting/connectivity", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateConnectivitySettings))
	auth.GET("/setting/appearance", restScopeMiddleware(model.ScopeAdminAll), adminHandler(getAppearance))
	auth.PATCH("/setting/appearance/network-layout", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateNetworkLayout))
	auth.PATCH("/setting/appearance", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateAppearance))
	auth.GET("/backup", restScopeMiddleware(model.ScopeAdminAll), adminHandler(getBackupOverview))
	auth.GET("/backup/history", restScopeMiddleware(model.ScopeAdminAll), adminHandler(getBackupHistory))
	auth.GET("/backup/deliveries/:id/download", restScopeMiddleware(model.ScopeAdminAll), adminHandler(downloadBackup))
	auth.PUT("/backup/plan", restScopeMiddleware(model.ScopeAdminAll), adminHandler(saveBackupPlan))
	auth.POST("/backup/targets", restScopeMiddleware(model.ScopeAdminAll), adminHandler(saveBackupTarget))
	auth.DELETE("/backup/targets/:id", restScopeMiddleware(model.ScopeAdminAll), adminHandler(deleteBackupTarget))
	auth.POST("/backup/probe", restScopeMiddleware(model.ScopeAdminAll), adminHandler(probeBackupTarget))
	auth.POST("/backup/prepare", restScopeMiddleware(model.ScopeAdminAll), adminHandler(prepareBackupTarget))
	auth.POST("/backup/setup", restScopeAllOf(model.ScopeAdminAll, model.ScopeServerExec), adminHandler(setupBackupTarget))
	auth.GET("/backup/targets/:id/status", restScopeMiddleware(model.ScopeAdminAll), adminHandler(backupTargetStatus))
	auth.GET("/backup/targets/:id/command", restScopeMiddleware(model.ScopeAdminAll), adminHandler(backupCommand))
	auth.POST("/backup/run", restScopeMiddleware(model.ScopeAdminAll), adminHandler(startBackup))
	auth.POST("/backup/runs/:id/cancel", restScopeMiddleware(model.ScopeAdminAll), adminHandler(cancelBackup))
	auth.POST("/maintenance", restScopeMiddleware(model.ScopeAdminAll), adminHandler(runMaintenance))

	r.NoRoute(fallbackToFrontend(frontendDist))
}

func recordPath(c *gin.Context) {
	url := c.Request.URL.String()
	for _, p := range c.Params {
		url = strings.Replace(url, p.Value, ":"+p.Key, 1)
	}
	c.Set("MatchedPath", url)
}

func newErrorResponse(err error) model.CommonResponse[any] {
	return model.CommonResponse[any]{
		Success: false,
		Error:   err.Error(),
	}
}

type handlerFunc[T any] func(c *gin.Context) (T, error)
type pHandlerFunc[S ~[]E, E any] func(c *gin.Context) (*model.Value[S], error)

// There are many error types in gorm, so create a custom type to represent all
// gorm errors here instead
type gormError struct {
	msg string
	a   []any
}

func newGormError(format string, args ...any) error {
	return &gormError{
		msg: format,
		a:   args,
	}
}

func (ge *gormError) Error() string {
	return fmt.Sprintf(ge.msg, ge.a...)
}

type wsError struct {
	msg string
	a   []any
}

func newWsError(format string, args ...any) error {
	return &wsError{
		msg: format,
		a:   args,
	}
}

func (we *wsError) Error() string {
	return fmt.Sprintf(we.msg, we.a...)
}

var errNoop = errors.New("wrote")

func commonHandler[T any](handler handlerFunc[T]) func(*gin.Context) {
	return func(c *gin.Context) {
		handle(c, handler)
	}
}

func adminHandler[T any](handler handlerFunc[T]) func(*gin.Context) {
	return func(c *gin.Context) {
		auth, ok := c.Get(model.CtxKeyAuthorizedUser)
		if !ok {
			c.JSON(http.StatusOK, newErrorResponse(singleton.Localizer.ErrorT("unauthorized")))
			return
		}

		user := *auth.(*model.User)
		if !user.Role.IsAdmin() {
			c.JSON(http.StatusOK, newErrorResponse(singleton.Localizer.ErrorT("permission denied")))
			return
		}

		handle(c, handler)
	}
}

func handle[T any](c *gin.Context, handler handlerFunc[T]) {
	data, err := handler(c)
	if err == nil {
		c.Set("action-success", true)
		if id, ok := any(data).(uint64); ok {
			c.Set("audit-id", id)
		}
		if tok, ok := any(data).(*model.APITokenCreateResponse); ok && tok != nil {
			c.Set("audit-id", tok.ID)
		}
		if t, ok := any(data).(*model.CreateTerminalResponse); ok && t != nil {
			c.Set("audit-id", t.ServerID)
			permitTerminal(c, t.SessionID)
		}
		c.JSON(http.StatusOK, model.CommonResponse[T]{Success: true, Data: data})
		return
	}
	switch err.(type) {
	case *gormError:
		log.Printf("NEZHA>> gorm error: %v", err)
		c.JSON(http.StatusOK, newErrorResponse(singleton.Localizer.ErrorT("database error")))
		return
	case *wsError:
		if err.Error() == "" {
			c.Set("action-success", true)
		}
		// Connection is upgraded to WebSocket, so c.Writer is no longer usable
		if msg := err.Error(); msg != "" {
			log.Printf("NEZHA>> websocket error: %v", err)
		}
		return
	default:
		if !errors.Is(err, errNoop) {
			c.JSON(http.StatusOK, newErrorResponse(err))
		}
		return
	}
}

func listHandler[S ~[]E, E model.CommonInterface](handler handlerFunc[S]) func(*gin.Context) {
	return func(c *gin.Context) {
		data, err := handler(c)
		if err != nil {
			c.JSON(http.StatusOK, newErrorResponse(err))
			return
		}

		filtered := filter(c, data)
		c.JSON(http.StatusOK, model.CommonResponse[S]{Success: true, Data: model.SearchByIDCtx(c, filtered)})
	}
}

func pCommonHandler[S ~[]E, E any](handler pHandlerFunc[S, E]) func(*gin.Context) {
	return func(c *gin.Context) {
		data, err := handler(c)
		if err != nil {
			c.JSON(http.StatusOK, newErrorResponse(err))
			return
		}

		c.JSON(http.StatusOK, model.PaginatedResponse[S, E]{Success: true, Data: data})
	}
}

func pAdminHandler[S ~[]E, E any](handler pHandlerFunc[S, E]) func(*gin.Context) {
	return func(c *gin.Context) {
		auth, ok := c.Get(model.CtxKeyAuthorizedUser)
		if !ok {
			c.JSON(http.StatusOK, newErrorResponse(singleton.Localizer.ErrorT("unauthorized")))
			return
		}
		user := *auth.(*model.User)
		if !user.Role.IsAdmin() {
			c.JSON(http.StatusOK, newErrorResponse(singleton.Localizer.ErrorT("permission denied")))
			return
		}

		data, err := handler(c)
		if err != nil {
			c.JSON(http.StatusOK, newErrorResponse(err))
			return
		}

		c.JSON(http.StatusOK, model.PaginatedResponse[S, E]{Success: true, Data: data})
	}
}

func filter[S ~[]E, E model.CommonInterface](ctx *gin.Context, s S) S {
	return slices.DeleteFunc(s, func(e E) bool {
		return !e.HasPermission(ctx)
	})
}

func getUid(c *gin.Context) uint64 {
	user, _ := c.MustGet(model.CtxKeyAuthorizedUser).(*model.User)
	return user.ID
}

func fallbackToFrontend(frontendDist fs.FS) func(*gin.Context) {
	serveFile := func(c *gin.Context, templateRoot, name string, file fs.File, customStatusCode int) bool {
		defer file.Close()
		fileStat, err := file.Stat()
		if err != nil {
			return false
		}
		if fileStat.IsDir() {
			return false
		}
		readSeeker, ok := file.(io.ReadSeeker)
		if !ok {
			return false
		}
		if serveAtlasFirstPaint(c, name, readSeeker, customStatusCode) || serveStatisticsHTML(c, templateRoot, name, readSeeker, customStatusCode) {
			return true
		}
		http.ServeContent(utils.NewGinCustomWriter(c, customStatusCode), c.Request, name, fileStat.ModTime(), readSeeker)
		return true
	}

	checkLocalFileOrFs := func(c *gin.Context, frontendFS fs.FS, templateRoot, filePath string, customStatusCode int) bool {
		if filePath != "" {
			localRoot, err := os.OpenRoot(templateRoot)
			if err == nil {
				defer localRoot.Close()
				// URL paths must stay inside the selected template root; never join them against the process cwd.
				if file, err := localRoot.Open(filePath); err == nil && serveFile(c, templateRoot, filePath, file, customStatusCode) {
					return true
				}
			}
		}

		if !fs.ValidPath(filePath) {
			return false
		}
		templateFS, err := fs.Sub(frontendFS, templateRoot)
		if err != nil {
			return false
		}
		file, err := templateFS.Open(filePath)
		if err != nil {
			return false
		}
		if serveFile(c, templateRoot, filePath, file, customStatusCode) {
			return true
		}
		return false
	}

	frontendPageUrlRegistry := []*regexp.Regexp{
		// official user frontend
		regexp.MustCompile(`^/$`),
		regexp.MustCompile(`^/link-atlas/?$`),
		regexp.MustCompile(`^/server/\d*$`),
		// backend frontend
		regexp.MustCompile(`^/dashboard/$`),
		regexp.MustCompile(`^/dashboard/login$`),
		regexp.MustCompile(`^/dashboard/service$`),
		regexp.MustCompile(`^/dashboard/cron$`),
		regexp.MustCompile(`^/dashboard/notification$`),
		regexp.MustCompile(`^/dashboard/alert-rule$`),
		regexp.MustCompile(`^/dashboard/server-expiry$`),
		regexp.MustCompile(`^/dashboard/ssh-login$`),
		regexp.MustCompile(`^/dashboard/telegram-bot$`),
		regexp.MustCompile(`^/dashboard/ddns$`),
		regexp.MustCompile(`^/dashboard/nat$`),
		regexp.MustCompile(`^/dashboard/server-group$`),
		regexp.MustCompile(`^/dashboard/notification-group$`),
		regexp.MustCompile(`^/dashboard/profile$`),
		regexp.MustCompile(`^/dashboard/operation-logs$`),
		regexp.MustCompile(`^/dashboard/settings$`),
		regexp.MustCompile(`^/dashboard/settings/user$`),
		regexp.MustCompile(`^/dashboard/settings/icons$`),
		regexp.MustCompile(`^/dashboard/settings/appearance$`),
		regexp.MustCompile(`^/dashboard/settings/cards$`),
		regexp.MustCompile(`^/dashboard/settings/dashboard-appearance$`),
		regexp.MustCompile(`^/dashboard/settings/online-user$`),
		regexp.MustCompile(`^/dashboard/settings/waf$`),
		regexp.MustCompile(`^/dashboard/settings/api-tokens$`),
		regexp.MustCompile(`^/dashboard/settings/backup$`),
		// 注意：这里的白名单决定哪些 URL 走 index.html fallback；漏一条就会把
		// 直接刷新该页面变成 404（HTTP 状态码层面，body 仍是 index.html，所以
		// 浏览器内 SPA 看起来正常，但 monitoring / 链接预览会以为站点挂了）。
		// 新增前端路由时必须在 admin-frontend/src/main.tsx 与这里同步加。
		regexp.MustCompile(`^/dashboard/transfer$`),
	}

	getFallbackStatusCode := func(path string) int {
		for _, reg := range frontendPageUrlRegistry {
			if reg.MatchString(path) {
				return http.StatusOK
			}
		}
		return http.StatusNotFound
	}

	return func(c *gin.Context) {
		if !pageIP(c) {
			return
		}
		if strings.HasPrefix(c.Request.URL.Path, "/api") {
			c.JSON(http.StatusNotFound, newErrorResponse(errors.New("404 Not Found")))
			return
		}

		// redirect for /dashboard to /dashboard/
		if c.Request.URL.Path == "/dashboard" {
			c.Redirect(http.StatusMovedPermanently, "/dashboard/")
			return
		}

		fallbackStatusCode := getFallbackStatusCode(c.Request.URL.Path)
		// Only /dashboard/ belongs to the admin frontend; /dashboard.. must not be trimmed into ../.
		if strings.HasPrefix(c.Request.URL.Path, "/dashboard/") {
			backendConfig := currentBackendAccessConfig()
			if backendConfig.Hash != "" {
				c.Header("Cache-Control", "no-store")
				c.Header("Vary", "Cookie")
			}
			if !checkBackendAccess(c, backendConfig, c.Request.URL.RequestURI()) {
				return
			}
			stripPath := strings.TrimPrefix(c.Request.URL.Path, "/dashboard/")
			if checkLocalFileOrFs(c, frontendDist, singleton.Conf.AdminTemplate, stripPath, http.StatusOK) {
				return
			}
			if !checkLocalFileOrFs(c, frontendDist, singleton.Conf.AdminTemplate, "index.html", fallbackStatusCode) {
				c.JSON(http.StatusNotFound, newErrorResponse(errors.New("404 Not Found")))
			}
			return
		}
		// Re-evaluate access windows on every navigation, including currently free windows.
		c.Header("Cache-Control", "no-store")
		if !frontUnlocked(c) {
			serveFrontendPasswordPage(c, c.Request.URL.RequestURI(), "", http.StatusOK)
			return
		}
		if serveStatisticsScript(c) {
			return
		}
		if strings.TrimSuffix(c.Request.URL.Path, "/") == "/link-atlas" && checkLocalFileOrFs(c, frontendDist, singleton.Conf.UserTemplate, "link-atlas.html", http.StatusOK) {
			return
		}
		stripPath := strings.TrimPrefix(c.Request.URL.Path, "/")
		if checkLocalFileOrFs(c, frontendDist, singleton.Conf.UserTemplate, stripPath, http.StatusOK) {
			return
		}
		if !checkLocalFileOrFs(c, frontendDist, singleton.Conf.UserTemplate, "index.html", fallbackStatusCode) {
			c.JSON(http.StatusNotFound, newErrorResponse(errors.New("404 Not Found")))
		}
	}
}
