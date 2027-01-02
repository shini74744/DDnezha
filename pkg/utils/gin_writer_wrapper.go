package utils

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

type GinCustomWriter struct {
	gin.ResponseWriter

	customCode int
}

func NewGinCustomWriter(c *gin.Context, code int) *GinCustomWriter {
	return &GinCustomWriter{
		ResponseWriter: c.Writer,
		customCode:     code,
	}
}

func (w *GinCustomWriter) WriteHeader(code int) {
	// Keep explicit SPA fallback errors, but let ServeContent choose the
	// status for real assets. Rewriting 304 to 200 caches an empty script.
	if w.customCode != http.StatusOK {
		code = w.customCode
	}
	w.ResponseWriter.WriteHeader(code)
}
