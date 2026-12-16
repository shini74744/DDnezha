package model

import "time"

// Only server-derived route templates and allowlisted numeric identifiers.
// Never persist a request URL, free-form payload, headers, or response text.
type AdminActionLog struct {
	ID        uint64    `gorm:"primaryKey" json:"id"`
	CreatedAt time.Time `gorm:"index" json:"created_at"`
	UserID    uint64    `gorm:"index" json:"user_id"`
	Username  string    `json:"username"`
	Source    string    `json:"source"`
	IP        string    `json:"ip"`
	Action    string    `json:"action"`
	Target    string    `json:"target"`
	Route     string    `json:"route"`
	Result    string    `gorm:"index" json:"result"`
	Verified  bool      `json:"verified"`
}
