package controller

import (
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func agentReportSearch(c *gin.Context) string {
	q := []rune(strings.TrimSpace(c.Query("q")))
	if len(q) > 200 {
		q = q[:200]
	}
	return strings.ToLower(string(q))
}

// column is an internal SQL column, never a request parameter.
func filterAgentActivity(c *gin.Context, db *gorm.DB, column string, now int64) *gorm.DB {
	switch c.Query("activity") {
	case "active":
		return db.Where(column+" >= ?", now-120)
	case "recent":
		return db.Where(column+" < ? AND "+column+" >= ?", now-120, now-86400)
	case "history":
		return db.Where(column+" < ?", now-86400)
	}
	return db
}
