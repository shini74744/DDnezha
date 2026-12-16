package controller

import (
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"math"
	"sort"
	"strings"
)

//go:embed access_orbit.css
var orbitCSS string

//go:embed mapdata/front_orbit.js
var orbitJS string

// Use only the bundled land polygons. Rasterize every other degree once,
// then send a tiny latitude/longitude table instead of the cable dataset.
func landSamples(raw string) string {
	var data struct{ Land [][][][2]float64 }
	if json.Unmarshal([]byte(raw), &data) != nil {
		return ""
	}
	var dots []byte
	for lat := -79; lat < 87; lat += 2 {
		y := float64(lat)
		row := int(math.Round(180 * math.Cos(y*math.Pi/180)))
		seen := make([]bool, row)
		for _, land := range data.Land {
			var xs []float64
			for _, ring := range land {
				if len(ring) < 3 {
					continue
				}
				a := ring[len(ring)-1]
				for _, b := range ring {
					if (a[1] > y) != (b[1] > y) {
						xs = append(xs, a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]))
					}
					a = b
				}
			}
			sort.Float64s(xs)
			for k := 1; k < len(xs); k += 2 {
				for j := range row {
					x := 360*(float64(j)+0.5)/float64(row) - 180
					if x >= xs[k-1] && x < xs[k] {
						seen[j] = true
					}
				}
			}
		}
		for j, on := range seen {
			if on {
				dots = append(dots, byte(lat+90), byte(j))
			}
		}
	}
	return base64.StdEncoding.EncodeToString(dots)
}

var orbitMarkup = `<div class="orbit-stage" aria-hidden="true"><div class="orbit-art"><canvas id="orbit-earth" data-land="` + landSamples(accessGlobeData) + `"></canvas></div></div>`
var orbitCSP = func() string {
	sum := sha256.Sum256([]byte(strings.ReplaceAll(orbitJS, "\r\n", "\n")))
	return "; script-src 'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "'"
}()
