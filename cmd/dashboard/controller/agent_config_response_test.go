package controller

import (
	"errors"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/pkg/i18n"
	pb "github.com/nezhahq/nezha/proto"
	"github.com/nezhahq/nezha/service/singleton"
)

type failedConfigStream struct{ fakeTaskStream }

func (*failedConfigStream) Send(*pb.Task) error { return errors.New("private transport details") }

func TestAgentConfigResponse(t *testing.T) {
	cleanup, uid := setupMCPTest(t)
	defer cleanup()
	previous := singleton.Localizer
	defer func() { singleton.Localizer = previous }()
	singleton.Localizer = i18n.NewLocalizer("zh_CN", "nezha", "translations", i18n.Translations)
	c := ctxAs(uid, model.RoleMember)
	c.Params = gin.Params{{Key: "id", Value: "7"}}
	srv, ok := singleton.ServerShared.Get(7)
	require.True(t, ok)
	check := func(reason string) {
		t.Helper()
		value, err := getServerConfig(c)
		require.Empty(t, value)
		require.ErrorContains(t, err, reason)
		require.NotContains(t, err.Error(), "private")
	}
	check("Agent 未连接")
	srv.SetTaskStream(&failedConfigStream{})
	check("请求发送失败")
	srv.ConfigCache = make(chan any, 1)
	srv.SetTaskStream(&fakeTaskStream{})
	for _, raw := range []string{"", "  ", "null"} {
		srv.ConfigCache <- raw
		check("配置为空")
	}
	for _, raw := range []string{"undefined", "[]", "{private", "true"} {
		srv.ConfigCache <- raw
		check("格式不正确")
	}
	srv.ConfigCache <- errors.New("another reload is in process")
	check("正在重新加载")
	srv.ConfigCache <- errors.New("此 Agent 已禁止命令执行")
	check("禁止命令执行")
	srv.ConfigCache <- errors.New("private config")
	check("获取服务器配置失败")
	if !testing.Short() {
		check("10 秒")
	}
}
