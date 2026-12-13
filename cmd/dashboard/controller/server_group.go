package controller

import (
	"encoding/json"
	"errors"
	"slices"
	"strconv"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

// List server group
// @Summary List server group
// @Schemes
// @Description List server group
// @Security BearerAuth
// @Tags common
// @Produce json
// @Success 200 {object} model.CommonResponse[[]model.ServerGroupResponseItem]
// @Router /server-group [get]
func listServerGroup(c *gin.Context) ([]*model.ServerGroupResponseItem, error) {
	singleton.ServerMutationMu.Lock()
	defer singleton.ServerMutationMu.Unlock()
	if singleton.ServerIDReassignmentInProgress.Load() {
		return nil, errors.New("服务器 ID 正在调整，请稍后重试")
	}

	var sg []model.ServerGroup
	if err := singleton.DB.Order("id ASC").Find(&sg).Error; err != nil {
		return nil, err
	}

	_, isMember := c.Get(model.CtxKeyAuthorizedUser)
	isAdmin := isMember && callerIsAdmin(c)
	pat := patAccessorFromContext(c)
	patLimited := pat != nil && patHasServerWhitelist(c)

	visibleServerIDs := make(map[uint64]struct{})
	if !isMember {
		for _, server := range singleton.ServerShared.GetSortedListForGuest() {
			visibleServerIDs[server.ID] = struct{}{}
		}
	}

	groupServers := make(map[uint64][]uint64, 0)
	var sgs []model.ServerGroupServer
	if err := singleton.DB.Find(&sgs).Error; err != nil {
		return nil, err
	}
	for _, s := range sgs {
		if !isMember {
			if _, ok := visibleServerIDs[s.ServerId]; !ok {
				continue
			}
		}
		if pat != nil && !pat.CanAccessServer(s.ServerId) {
			continue
		}
		if _, ok := groupServers[s.ServerGroupId]; !ok {
			groupServers[s.ServerGroupId] = make([]uint64, 0)
		}
		groupServers[s.ServerGroupId] = append(groupServers[s.ServerGroupId], s.ServerId)
	}

	var sgRes []*model.ServerGroupResponseItem
	for _, s := range sg {
		if isMember && !isAdmin && !s.HasPermission(c) {
			continue
		}
		if !isMember && len(groupServers[s.ID]) == 0 {
			continue
		}
		if patLimited && len(groupServers[s.ID]) == 0 {
			continue
		}
		sgRes = append(sgRes, &model.ServerGroupResponseItem{
			Group:    s,
			Servers:  groupServers[s.ID],
			Revision: model.ServerGroupRevision(s),
		})
	}

	return sgRes, nil
}

// New server group
// @Summary New server group
// @Schemes
// @Description New server group
// @Security BearerAuth
// @Tags auth required
// @Accept json
// @Param body body model.ServerGroupForm true "ServerGroupForm"
// @Produce json
// @Success 200 {object} model.CommonResponse[uint64]
// @Router /server-group [post]
func createServerGroup(c *gin.Context) (uint64, error) {
	singleton.ServerMutationMu.Lock()
	defer singleton.ServerMutationMu.Unlock()
	if singleton.ServerIDReassignmentInProgress.Load() {
		return 0, errors.New("服务器 ID 正在调整，请稍后重试")
	}

	var sgf model.ServerGroupForm
	if err := c.ShouldBindJSON(&sgf); err != nil {
		return 0, err
	}
	sgf.Servers = slices.Compact(sgf.Servers)

	if ok, err := serversUsableByCaller(c, sgf.Servers); err != nil {
		return 0, newGormError("%v", err)
	} else if !ok {
		return 0, singleton.Localizer.ErrorT("permission denied")
	}
	if !singleton.ServerShared.CheckPermission(c, slices.Values(sgf.Servers)) {
		return 0, singleton.Localizer.ErrorT("permission denied")
	}

	uid := getUid(c)

	var sg model.ServerGroup
	sg.Name = sgf.Name
	sg.UserID = uid

	var count int64
	if err := singleton.DB.Model(&model.Server{}).Where("id in (?)", sgf.Servers).Count(&count).Error; err != nil {
		return 0, newGormError("%v", err)
	}
	if count != int64(len(sgf.Servers)) {
		return 0, singleton.Localizer.ErrorT("have invalid server id")
	}

	err := model.WithServerOperation(singleton.DB, model.ServerOperationActorFromContext(c), "group", nil, func(tx *gorm.DB) error {
		if err := tx.Create(&sg).Error; err != nil {
			return err
		}
		for _, s := range sgf.Servers {
			if err := tx.Create(&model.ServerGroupServer{
				Common: model.Common{
					UserID: uid,
				},
				ServerGroupId: sg.ID,
				ServerId:      s,
			}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return 0, newGormError("%v", err)
	}

	return sg.ID, nil
}

// Edit server group
// @Summary Edit server group
// @Schemes
// @Description Edit server group
// @Security BearerAuth
// @Tags auth required
// @Accept json
// @Param id path uint true "ID"
// @Param body body model.ServerGroupForm true "ServerGroupForm"
// @Produce json
// @Success 200 {object} model.CommonResponse[any]
// @Router /server-group/{id} [patch]
func updateServerGroup(c *gin.Context) (any, error) {
	singleton.ServerMutationMu.Lock()
	defer singleton.ServerMutationMu.Unlock()
	if singleton.ServerIDReassignmentInProgress.Load() {
		return nil, errors.New("服务器 ID 正在调整，请稍后重试")
	}

	idStr := c.Param("id")

	id, err := strconv.ParseUint(idStr, 10, 64)
	if err != nil {
		return nil, err
	}

	var sg model.ServerGroupForm
	if err := c.ShouldBindJSON(&sg); err != nil {
		return nil, err
	}
	sg.Servers = slices.Compact(sg.Servers)

	if ok, err := serversUsableByCaller(c, sg.Servers); err != nil {
		return nil, newGormError("%v", err)
	} else if !ok {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}
	if !singleton.ServerShared.CheckPermission(c, slices.Values(sg.Servers)) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}

	var sgDB model.ServerGroup
	if err := singleton.DB.First(&sgDB, id).Error; err != nil {
		return nil, missingResourceError(c, singleton.Localizer.ErrorT("group id %d does not exist", id))
	}

	if !sgDB.HasPermission(c) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}

	if !patGroupMembershipAccessAllowed(c, sgDB.ID) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}

	if sg.Revision == "" || sg.Revision != model.ServerGroupRevision(sgDB) {
		return nil, errors.New("分组已变化或 ID 已重新分配，请刷新列表后重试")
	}

	sgDB.Name = sg.Name

	var count int64
	if err := singleton.DB.Model(&model.Server{}).Where("id in (?)", sg.Servers).Count(&count).Error; err != nil {
		return nil, err
	}
	if count != int64(len(sg.Servers)) {
		return nil, singleton.Localizer.ErrorT("have invalid server id")
	}

	uid := getUid(c)

	err = model.WithServerOperation(singleton.DB, model.ServerOperationActorFromContext(c), "group", nil, func(tx *gorm.DB) error {
		if err := tx.Save(&sgDB).Error; err != nil {
			return err
		}
		if err := tx.Unscoped().Delete(&model.ServerGroupServer{}, "server_group_id = ?", id).Error; err != nil {
			return err
		}

		for _, s := range sg.Servers {
			if err := tx.Create(&model.ServerGroupServer{
				Common: model.Common{
					UserID: uid,
				},
				ServerGroupId: sgDB.ID,
				ServerId:      s,
			}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, newGormError("%v", err)
	}

	return nil, nil
}

// Batch delete server group
// @Summary Batch delete server group
// @Security BearerAuth
// @Schemes
// @Description Batch delete server group
// @Tags auth required
// @Accept json
// @param request body []uint64 true "id list"
// @Param revisions query string true "JSON object mapping each ID to its revision from GET /server-group"
// @Produce json
// @Success 200 {object} model.CommonResponse[any]
// @Router /batch-delete/server-group [post]
func batchDeleteServerGroup(c *gin.Context) (any, error) {
	singleton.ServerMutationMu.Lock()
	defer singleton.ServerMutationMu.Unlock()
	if singleton.ServerIDReassignmentInProgress.Load() {
		return nil, errors.New("服务器 ID 正在调整，请稍后重试")
	}

	var sgs []uint64
	if err := c.ShouldBindJSON(&sgs); err != nil {
		return nil, err
	}

	if len(sgs) == 0 {
		return nil, nil
	}
	slices.Sort(sgs)
	sgs = slices.Compact(sgs)
	var sg []model.ServerGroup
	if err := singleton.DB.Where("id in (?)", sgs).Find(&sg).Error; err != nil {
		return nil, err
	}

	for _, s := range sg {
		if !s.HasPermission(c) {
			return nil, singleton.Localizer.ErrorT("permission denied")
		}
	}

	if pat := patAccessorFromContext(c); pat != nil && patHasServerWhitelist(c) {
		var members []model.ServerGroupServer
		if err := singleton.DB.Where("server_group_id in (?)", sgs).Find(&members).Error; err != nil {
			return nil, err
		}
		for _, m := range members {
			if !pat.CanAccessServer(m.ServerId) {
				return nil, singleton.Localizer.ErrorT("permission denied")
			}
		}
	}

	if !callerIsAdmin(c) && len(sg) != len(sgs) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}
	var revisions map[uint64]string
	if err := json.Unmarshal([]byte(c.Query("revisions")), &revisions); err != nil || len(sg) != len(sgs) {
		return nil, errors.New("分组已变化或 ID 已重新分配，请刷新列表后重试")
	}
	for _, group := range sg {
		if revisions[group.ID] != model.ServerGroupRevision(group) {
			return nil, errors.New("分组已变化或 ID 已重新分配，请刷新列表后重试")
		}
	}
	err := model.WithServerOperation(singleton.DB, model.ServerOperationActorFromContext(c), "group", nil, func(tx *gorm.DB) error {
		deleted, err := deletableRowIDs(tx, c, &model.ServerGroup{}, sgs)
		if err != nil {
			return err
		}
		if len(deleted) != len(sgs) {
			return singleton.Localizer.ErrorT("permission denied")
		}
		if err := tx.Unscoped().Delete(&model.ServerGroup{}, "id in (?)", deleted).Error; err != nil {
			return err
		}
		if err := tx.Unscoped().Delete(&model.ServerGroupServer{}, "server_group_id in (?)", deleted).Error; err != nil {
			return err
		}
		return model.CompactServerGroupIDs(tx)
	})

	if err != nil {
		return nil, newGormError("%v", err)
	}

	return nil, nil
}

// serversUsableByCaller reports whether every ID in ids is a server the
// caller may put into a group: any existing server for an administrator,
// only their own servers otherwise. Unknown and foreign IDs give the same
// answer; the registry check skips unknown IDs and the old existence count
// ran separately, so the two errors told members which server IDs exist.
func serversUsableByCaller(c *gin.Context, ids []uint64) (bool, error) {
	query := singleton.DB.Model(&model.Server{}).Where("id in (?)", ids)
	if !callerIsAdmin(c) {
		query = query.Where("user_id = ?", getUid(c))
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		return false, err
	}
	return count == int64(len(ids)), nil
}
