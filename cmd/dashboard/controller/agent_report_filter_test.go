package controller

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"github.com/stretchr/testify/require"
)

func TestAgentReportWindowSourcesAndSearch(t *testing.T) {
	credentialControllerFixture(t)
	pair, err := singleton.IssueAgentCredential("", 100, model.ServerOperationActor{ID: 100})
	require.NoError(t, err)
	secret := "TestRejectedCredential000001"
	for _, ip := range []string{"192.0.2.7", "192.0.2.7", "2001:db8::1"} {
		singleton.RecordRejectedAgentCredential(pair.UUID, secret, ip)
	}
	rows, err := listRejectedAgentCredentials(historyContext("q=192.0.2.7&activity=active"))
	require.NoError(t, err)
	require.Len(t, rows.Value, 1)
	r := rows.Value[0]
	require.EqualValues(t, 3, r.ReportCount)
	require.EqualValues(t, 3, r.HourCount)
	require.EqualValues(t, 3, r.DayCount)
	require.EqualValues(t, 2, r.SourceCount)
	require.EqualValues(t, 2, r.Sources[0].Hits)
	require.Equal(t, "2001:db8::1", r.LastIP)
	require.True(t, r.ReplacesKey)
	require.False(t, r.Existing, "a binding can exist before the server registers")
	require.Equal(t, singleton.AgentCredentialHash(pair.Secret)[:12], r.CurrentFingerprint)
	body, err := json.Marshal(rows)
	require.NoError(t, err)
	for _, key := range []string{secret, pair.Secret, singleton.AgentCredentialHash(pair.Secret), singleton.AgentCredentialHash(secret)} {
		require.NotContains(t, string(body), key)
	}
	norows, err := listRejectedAgentCredentials(historyContext("activity=history"))
	require.NoError(t, err)
	require.Empty(t, norows.Value)
	// Use a fixed clock for exact minute boundaries and truncation of the IP list.
	minute := time.Now().Unix()/60 + 5
	for i, age := range []int64{0, 59, 60, 1439, 1440, 1441, 61, 62, 63, 64, 65, 66, 67} {
		require.NoError(t, singleton.DB.Create(&model.AgentRejectionMinute{ReportID: "fixed", IP: fmt.Sprintf("192.0.2.%d", i+1), Minute: minute - age, LastAt: (minute - age) * 60, Hits: 1}).Error)
	}
	fixed := []rejectedAgentCredential{{ID: "fixed"}}
	require.NoError(t, loadRejectionSources(fixed, minute, "192.0.2.4"))
	require.EqualValues(t, 2, fixed[0].HourCount)
	require.EqualValues(t, 11, fixed[0].DayCount)
	require.EqualValues(t, 11, fixed[0].SourceCount)
	require.Len(t, fixed[0].Sources, 8)
	require.Equal(t, "192.0.2.4", fixed[0].Sources[0].IP)
	old := model.AgentRejectionMinute{ReportID: r.ID, IP: "192.0.2.99", Minute: minute - 1600, Hits: 4}
	require.NoError(t, singleton.DB.Create(&old).Error)
	singleton.PruneAgentRejectionMinutes()
	var count int64
	require.NoError(t, singleton.DB.Model(&old).Where("minute = ?", old.Minute).Count(&count).Error)
	require.Zero(t, count)
	after, err := listRejectedAgentCredentials(historyContext(""))
	require.NoError(t, err)
	require.Len(t, after.Value, 1)
	require.EqualValues(t, 3, after.Value[0].ReportCount)
	require.EqualValues(t, 3, after.Value[0].DayCount)
}

func TestDeletedAgentReportFiltersAndHiddenCard(t *testing.T) {
	credentialControllerFixture(t)
	require.NoError(t, singleton.DB.AutoMigrate(&model.UnknownAgentReport{}, &model.AgentUUIDConflict{}, &model.AgentIdentityRejection{}))
	now := time.Now()
	rows := []model.ServerDeletionTombstone{
		{UUID: "a-hidden", Name: "隐藏", RecordDeletedAt: 1, LastIP: "192.0.2.10", LastReportAt: now.Unix(), ReportCount: 1},
		{UUID: "b-shared", Name: "East_100%", OriginalID: 12, CleanupState: "offline", CreatedAt: now.Add(-time.Hour)},
		{UUID: "c-shared", Name: "EAST", OriginalID: 15, CleanupState: "started", LastReportAt: now.Unix(), ReportCount: 1, CreatedAt: now},
	}
	require.NoError(t, singleton.DB.Create(&rows).Error)
	for _, tc := range []struct {
		q, uuid string
		count   int
	}{
		{"q=east&order=oldest&limit=1", "b-shared", 2},
		{"q=east&limit=1", "c-shared", 2},
		{"q=%2312", "b-shared", 1},
		{"q=%25", "b-shared", 1},
		{"q=shared&cleanup=offline&reconnect=none", "b-shared", 1},
		{"reconnect=recent&cleanup=started", "c-shared", 1},
		{"q=192.0.2.10", "", 0},
	} {
		page, err := listDeletedServers(historyContext(tc.q))
		require.NoError(t, err)
		require.EqualValues(t, tc.count, page.Pagination.Total, tc.q)
		if tc.count > 0 {
			require.Equal(t, tc.uuid, page.Value[0].UUID)
		}
	}
	reports, err := listUnknownAgentReports(historyContext("q=192.0.2.10&activity=active"))
	require.NoError(t, err)
	require.Len(t, reports.Value, 1)
	require.Equal(t, "a-hidden", reports.Value[0].UUID)
	require.Equal(t, "deleted", reports.Value[0].Kind)
}
