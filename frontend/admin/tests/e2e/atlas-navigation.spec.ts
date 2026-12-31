import { expect, test } from "@playwright/test"
import { createServer } from "../../../user/src/test/fixtures"

const origin = process.env.E2E_BASE_URL || "https://127.0.0.1:18476"
test.use({ baseURL: origin, ignoreHTTPSErrors: true })

for (const width of [320, 390, 1024, 1440]) {
    for (const admin of [false, true]) {
        test(`atlas route, telemetry, zoom and edit access ${width} admin=${admin}`, async ({ page }, info) => {
            await page.setViewportSize({ width, height: 844 })
            const theme = admin ? "dark" : "light"
            await page.addInitScript(value => {
                localStorage.setItem("vite-ui-theme", value)
                localStorage.setItem("showMap", "0")
                localStorage.setItem("showServices", "0")
            }, theme)
            const errors: string[] = []
            const writes: string[] = []
            let settingsReads = 0
            page.on("pageerror", e => errors.push(e.message))
            const now = Date.now()
            const levels = ["入口", "中转", "出口"]
            const choices = Array.from({ length: 18 }, (_, i) => ({
                id: i + 1, name: "测试节点 " + (i + 1), machine: "node-" + i,
            }))
            const servers = choices.map(({ id, name }) => createServer({ id, name, last_active: new Date(now).toISOString() }))
            const hops = choices.map(({ machine }, i) => ({ machine, level: i % 3 }))
            const nodes = choices.map(({ id, name }, i) => ({
                id, key: "public-" + i, name, level: hops[i].level, up: 100, down: 150, online: true,
            }))
            const edges = hops.flatMap((hop, i) => hop.level === 2 ? [] : [{ from: i, to: i + 1 }])
            const links = edges.map(({ from, to }) => ({
                from: nodes[from].key, to: nodes[to].key,
                forward: { status: "ok", ms: 3.5, family: "IPv4", at: now },
                reverse: { status: "timeout", family: "IPv6", at: now },
            }))
            await page.routeWebSocket("**/api/v1/ws/server", ws => ws.send(JSON.stringify({ now, online: servers.length, servers })))
            await page.route("**/*", async route => {
                const req = route.request()
                const { pathname, origin: host } = new URL(req.url())
                if (host !== origin) return route.abort()
                if (req.method() !== "GET") {
                    writes.push(pathname)
                    return route.abort()
                }
                const ok = (data: unknown) => route.fulfill({ json: { success: true, data } })
                switch (pathname) {
                    case "/api/v1/setting":
                        return ok({ config: { language: "zh-CN", site_name: "星图测试", custom_code: "" } })
                    case "/api/v1/profile":
                        return admin ? ok({ id: 1, role: 0, username: "fixture-admin" }) :
                            route.fulfill({ json: { success: false, error: "ApiErrorUnauthorized" } })
                    case "/api/v1/link-atlas":
                        return ok({ enabled: true, levels, nodes, links })
                    case "/api/v1/setting/link-atlas":
                        settingsReads++
                        return ok({ enabled: true, revision: 1, levels, choices, nodes: hops,
                            links: edges.map(({ from, to }) => ({ from: hops[from], to: hops[to] })) })
                    case "/api/v1/server-group": return ok([])
                    case "/api/v1/service": return ok({ services: {}, cycle_transfer_stats: {} })
                    default: return pathname.startsWith("/api/") ? ok({}) : route.continue()
                }
            })

            await page.goto("/")
            const entry = page.getByRole("link", { name: "链路星图", exact: true })
            await expect(entry).toBeVisible()
            await expect(entry.locator("svg")).toHaveAttribute("width", "40")
            await entry.click()
            await expect(page).toHaveURL(/\/link-atlas$/)
            const graph = page.locator(".atlas-shell[data-atlas-ready=true]")
            await expect(graph.getByText("18 台机器", { exact: true })).toBeVisible()
            await expect(graph.getByText("12 条链路", { exact: true })).toBeVisible()
            const cards = graph.locator("#atlas-link-list article")
            await expect(cards).toHaveCount(12)
            await expect(cards.first()).toContainText("3.5 ms")
            await expect(cards.first()).toContainText("超时")
            const zoom = graph.getByLabel("复位画布缩放")
            const initial = await zoom.innerText()
            await graph.getByLabel("放大画布").click()
            await expect(zoom).not.toHaveText(initial)
            await zoom.click()
            await expect(zoom).toHaveText(initial)
            const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
            await expect.poll(fits).toBe(true)
            await page.screenshot({ path: info.outputPath("atlas-view.png") })
            const edit = graph.getByRole("button", { name: "编辑模式", exact: true })
            if (admin) {
                await edit.click()
                const grid = graph.getByRole("switch", { name: "网格吸附" })
                await expect(grid).toBeChecked()
                await grid.click()
                await expect(grid).not.toBeChecked()
                await expect.poll(fits).toBe(true)
                await page.screenshot({ path: info.outputPath("atlas-edit.png") })
                await graph.locator(".atlas-edit").getByRole("button", { name: "取消", exact: true }).click()
                await expect(edit).toBeVisible()
            } else {
                await expect(edit).toHaveCount(0)
            }
            expect(settingsReads).toBe(admin ? 1 : 0)
            await graph.getByRole("link", { name: /返回首页/ }).click()
            await expect(entry).toBeVisible()
            expect(errors).toEqual([])
            expect(writes).toEqual([])
        })
    }
}
