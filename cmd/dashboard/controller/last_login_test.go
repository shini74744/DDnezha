package controller

import (
	"encoding/json"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"testing"
	"time"
)

func TestLatestLoginPair(t *testing.T) {
	old := singleton.DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	singleton.DB = db
	defer func() { singleton.DB = old; d, _ := db.DB(); d.Close() }()
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.AdminActionLog{}, &model.JWTSession{}))
	user := model.User{Username: "fixture"}
	require.NoError(t, db.Create(&user).Error)
	now := time.Now().Add(-time.Hour)
	require.NoError(t, db.Create(&model.JWTSession{UserID: user.ID, IP: "192.0.2.8", CreatedAt: now}).Error)
	require.NoError(t, db.Create(&model.AdminActionLog{UserID: user.ID, IP: "2001:db8::1", CreatedAt: now.Add(time.Minute), Action: "登录后台", Result: "success"}).Error)
	require.NoError(t, db.Create(&model.AdminActionLog{UserID: user.ID, IP: "192.0.2.9", Action: "登录后台", Result: "failed"}).Error)
	rows, err := loginDetails([]model.User{user}, true)
	require.NoError(t, err)
	require.Equal(t, "2001:db8::1", rows[0].LoginIP)
	require.Equal(t, now.Add(time.Minute).Unix(), rows[0].LoginAt.Unix())
	user.LastLoginIP = "192.0.2.42"
	user.LastLoginAt = &now
	rows, err = loginDetails([]model.User{user}, false)
	require.NoError(t, err)
	raw, _ := json.Marshal(rows)
	require.NotContains(t, string(raw), "192.0.2.42")
	rows, err = loginDetails([]model.User{user}, true)
	require.NoError(t, err)
	require.Equal(t, user.LastLoginIP, rows[0].LoginIP)
}
