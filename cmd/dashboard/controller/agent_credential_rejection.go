package controller

import (
	"time"

	"github.com/gin-gonic/gin"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

type rejectedAgentCredential struct {
	ID                 string            `json:"id"`
	UUID               string            `json:"uuid"`
	Name               string            `json:"name"`
	Fingerprint        string            `json:"fingerprint"`
	LastIP             string            `json:"last_ip"`
	FirstReportAt      int64             `json:"first_report_at"`
	LastReportAt       int64             `json:"last_report_at"`
	ReportCount        uint64            `json:"report_count"`
	BindingVersion     uint64            `json:"binding_version"`
	BlockVersion       uint64            `json:"block_version"`
	Existing           bool              `json:"existing"`
	CanAdmit           bool              `json:"can_admit"`
	Reason             string            `json:"reason"`
	Hash               string            `json:"-"`
	ServerID           uint64            `json:"-"`
	Online             *bool             `json:"online,omitempty"`
	CurrentFingerprint string            `json:"current_fingerprint,omitempty"`
	ReplacesKey        bool              `json:"replaces_key"`
	Blocked            bool              `json:"blocked"`
	Collision          bool              `json:"-"`
	HourCount          int64             `json:"hour_count"`
	DayCount           int64             `json:"day_count"`
	SourceCount        int64             `json:"source_count"`
	Sources            []rejectionSource `gorm:"-" json:"sources,omitempty"`
}

type rejectionSource struct {
	ReportID    string `json:"-"`
	IP          string `json:"ip"`
	Hits        int64  `json:"hits"`
	LastAt      int64  `json:"last_at"`
	HourCount   int64  `json:"-"`
	DayCount    int64  `json:"-"`
	SourceCount int64  `json:"-"`
}

// Aggregate only the visible page. Include every source in the totals but
// cap the response per pair. If searching by address, show its matches first.
func loadRejectionSources(rows []rejectedAgentCredential, minute int64, search string) error {
	if len(rows) == 0 {
		return nil
	}
	byID := make(map[string]*rejectedAgentCredential, len(rows))
	ids := make([]string, 0, len(rows))
	for i := range rows {
		ids = append(ids, rows[i].ID)
		byID[rows[i].ID] = &rows[i]
	}
	var sources []rejectionSource
	err := singleton.DB.Raw(`WITH grouped AS (
 SELECT report_id, ip, SUM(hits) AS hits, MAX(last_at) AS last_at,
 SUM(CASE WHEN minute > ? THEN hits ELSE 0 END) AS hourly
 FROM agent_rejection_minutes WHERE report_id IN ? AND minute > ? AND minute <= ?
 GROUP BY report_id, ip
 ), ranked AS (
 SELECT *, SUM(hourly) OVER w AS hour_count, SUM(hits) OVER w AS day_count,
 COUNT(*) OVER w AS source_count,
 ROW_NUMBER() OVER (PARTITION BY report_id ORDER BY (instr(ip,?)>0) DESC, last_at DESC, ip) AS pos
 FROM grouped WINDOW w AS (PARTITION BY report_id)
 ) SELECT * FROM ranked WHERE pos <= 8 ORDER BY report_id, pos`, minute-60, ids, minute-1440, minute, search).Scan(&sources).Error
	if err != nil {
		return err
	}
	for _, src := range sources {
		row := byID[src.ReportID]
		row.HourCount, row.DayCount, row.SourceCount = src.HourCount, src.DayCount, src.SourceCount
		row.Sources = append(row.Sources, src)
	}
	return nil
}

func listRejectedAgentCredentials(c *gin.Context) (*model.Value[[]rejectedAgentCredential], error) {
	limit, offset := operationPage(c)
	now := time.Now().Unix()
	q := agentReportSearch(c)
	query := singleton.DB.Table("agent_credential_rejections AS r").
		Joins("LEFT JOIN servers AS s ON s.uuid=r.uuid").
		Joins("LEFT JOIN agent_credentials AS k ON k.uuid=r.uuid").
		Joins("LEFT JOIN server_deletion_tombstones AS d ON d.uuid=r.uuid").
		Where("r.accepted_at = 0")
	query = filterAgentActivity(c, query, "r.last_report_at", now)
	if q != "" {
		query = query.Where(`(instr(lower(r.uuid),?) OR instr(lower(COALESCE(s.name,d.name,'')),?)
 OR instr(lower(r.last_ip),?) OR instr(lower(r.fingerprint),?) OR EXISTS
 (SELECT 1 FROM agent_rejection_minutes m WHERE m.report_id=r.id AND m.minute>? AND instr(m.ip,?)))`, q, q, q, q, now/60-1440, q)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, err
	}
	rows := make([]rejectedAgentCredential, 0)
	err := query.Select(`r.id,r.uuid,COALESCE(s.name,d.name,'') AS name,r.fingerprint,r.secret_hash AS hash,r.last_ip,
 r.first_report_at,r.last_report_at,r.report_count,COALESCE(k.version,0) AS binding_version,
 COALESCE(d.block_version,0) AS block_version,s.id IS NOT NULL AS existing,
 COALESCE(s.id,0) AS server_id, COALESCE(substr(k.secret_hash,1,12),'') AS current_fingerprint,
 k.uuid IS NOT NULL AND k.secret_hash<>r.secret_hash AS replaces_key,
 d.uuid IS NOT NULL AND d.released_at=0 AS blocked,
 EXISTS(SELECT 1 FROM agent_credentials other WHERE other.secret_hash=r.secret_hash AND other.uuid<>r.uuid) AS collision,
 length(r.secret_sealed)>0 AND length(r.uuid)=36 AS can_admit`).
		Order("r.last_report_at DESC,r.id").Limit(limit).Offset(offset).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	if err := loadRejectionSources(rows, now/60, q); err != nil {
		return nil, err
	}
	shared := make(map[string]bool)
	singleton.UserLock.RLock()
	for secret := range singleton.AgentSecretToUserId {
		shared[singleton.AgentCredentialHash(secret)] = true
	}
	singleton.UserLock.RUnlock()
	for i := range rows {
		row := &rows[i]
		if row.Existing && singleton.ServerShared != nil {
			if server, ok := singleton.ServerShared.Get(row.ServerID); ok && server != nil && server.UUID == row.UUID {
				online := server.GetTaskStream() != nil && time.Since(server.RuntimeSnapshot().LastActive) <= 30*time.Second
				row.Online = &online
			}
		}
		row.Reason = "未登记或不匹配的认证信息"
		if !row.CanAdmit {
			row.Reason = "认证信息不完整，不能放行"
			continue
		}
		if row.ReplacesKey {
			row.Reason = "已有其他密钥，替换后原密钥将失效"
		} else if row.Blocked {
			row.Reason = "登记时将同时解除 UUID 封禁"
		}
		if row.Collision {
			row.CanAdmit = false
			row.Reason = "密钥已绑定其他 UUID，不能放行"
		}
		if shared[row.Hash] {
			row.CanAdmit = false
			row.Reason = "旧共享密钥不能用于新增节点"
		}
	}
	c.Header("Cache-Control", "no-store")
	return &model.Value[[]rejectedAgentCredential]{Value: rows, Pagination: model.Pagination{Total: total, Offset: offset, Limit: limit}}, nil
}
