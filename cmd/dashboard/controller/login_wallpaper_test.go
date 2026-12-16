package controller

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestLoginWallpaper(t *testing.T) {
	const image = "https://example.test/snow.webp"
	wallpaper := func(master, enabled bool, url string) string {
		b, err := json.Marshal(map[string]any{"version": 1, "enabled": master, "features": map[string]any{
			"background": map[string]any{"enabled": enabled, "image": url},
			"brand":      map[string]any{"title": "private"},
		}})
		require.NoError(t, err)
		return loginWallpaper(string(b))
	}
	require.Equal(t, image, wallpaper(true, true, image))
	require.Empty(t, wallpaper(false, true, image))
	require.Empty(t, wallpaper(true, false, image))
	for _, url := range []string{"", "data:image/svg+xml,", image + "?key=private", image + "#secret", "https://u:p@example.test/a"} {
		require.Empty(t, wallpaper(true, true, url))
	}
}

func TestAppearanceSnowOptions(t *testing.T) {
	for _, feature := range []string{
		`{"enabled":true,"count":40,"mobileCount":20}`,
		`{"enabled":true,"desktopAccumulation":true,"mobileAccumulation":false}`,
	} {
		_, err := validateAppearance([]byte(`{"version":1,"enabled":true,"features":{"snow":` + feature + `}}`))
		require.NoError(t, err)
	}
	_, err := validateAppearance([]byte(`{"version":1,"enabled":true,"features":{"snow":{"enabled":true,"mobileAccumulation":"false"}}}`))
	require.Error(t, err)
}
