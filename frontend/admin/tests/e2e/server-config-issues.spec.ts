import { expect, test } from "@playwright/test"

test.use({ hasTouch: true, deviceScaleFactor: 2 })

for (const width of [320, 390, 844, 1440]) {
    for (const theme of ["light", "dark"]) {
        test("settings warnings " + width + " " + theme, async ({ page }, info) => {
            await page.setViewportSize({ width, height: width === 844 ? 390 : 850 })
            await page.addInitScript(
                (mode) => localStorage.setItem("nezha-dashboard-theme", mode),
                theme,
            )
            const errors: string[] = []
            page.on("pageerror", (e) => errors.push(e.message))
            let reads = 0
            const writes: string[] = []
            await page.route("**/api/v1/**", async (route) => {
                const url = new URL(route.request().url())
                const path = url.pathname
                let data: unknown = []
                if (path === "/api/v1/profile") data = { id: 1, username: "admin", role: 0 }
                if (path === "/api/v1/setting")
                    data = { config: { language: "zh-CN" }, version: "test" }
                if (path === "/api/v1/server")
                    data = [96, 97].map((id) => ({
                        id,
                        name: "测试节点" + id,
                        host: {},
                        user_id: 1,
                    }))
                if (path === "/api/v1/server/nic-change-reminders") {
                    expect(url.searchParams.get("include_issues")).toBe("1")
                    data = {
                        notices: {},
                        issues: { 96: ["nic_empty", "disk_failed", "services_missing"] },
                    }
                }
                if (path === "/api/v1/server/config/96") {
                    reads++
                    data = JSON.stringify({
                        ip_report_period: 1800,
                        report_delay: 3,
                        nic_allowlist: null,
                        network_interfaces: {
                            available: true,
                            default_policy: "public_device",
                            interfaces: [
                                {
                                    name: "eth0",
                                    kind: "virtual",
                                    state: "up",
                                    egress_ipv4: true,
                                    default_monitored: false,
                                    monitored: false,
                                },
                            ],
                        },
                    })
                }
                if (path.includes("/home-network")) data = { interfaces: [] }
                if (route.request().method() !== "GET") writes.push(path)
                await route.fulfill({ json: { success: true, data } })
            })
            await page.goto("/dashboard")
            const gear = page.locator("[data-config-warning]")
            await expect(gear).toHaveCount(1)
            await gear.hover()
            const icon = await gear.evaluate((el) => {
                const svg = el.querySelector("svg")!
                const mark = svg.getBoundingClientRect()
                const box = el.getBoundingClientRect()
                const ctx = document.createElement("canvas").getContext("2d")!
                ctx.fillStyle = getComputedStyle(svg).color
                ctx.fillRect(0, 0, 1, 1)
                const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
                return {
                    red: r > g && r > b,
                    compact:
                        mark.width === 20 &&
                        mark.height === 20 &&
                        box.width === 40 &&
                        box.height === 40,
                    centered:
                        Math.abs(mark.left + mark.right - box.left - box.right) < 1 &&
                        Math.abs(mark.top + mark.bottom - box.top - box.bottom) < 1,
                }
            })
            expect(icon).toEqual({ red: true, compact: true, centered: true })
            const tip = page.getByRole("tooltip")
            await expect(tip).toContainText("监控网卡")
            await expect(tip).toContainText("监控磁盘分区")
            await expect(tip).toContainText("服务选择")
            const rows = tip.locator("ol > li")
            await expect(rows.locator("span:first-child")).toHaveText(["1.", "2.", "3."])
            await expect(rows.first()).toHaveCSS("border-top-width", "0px")
            await expect(rows.nth(1)).toHaveCSS("border-top-width", "1px")
            await expect(rows.last()).toHaveCSS("border-top-width", "1px")
            expect(await tip.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
            const bounds = await tip.boundingBox()
            expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width).toBeTruthy()
            expect(reads).toBe(0)
            await page.screenshot({ path: info.outputPath("hover.png") })
            if (bounds && width >= 390) {
                const button = (await gear.boundingBox())!
                await page.screenshot({
                    path: info.outputPath("detail.png"),
                    clip: {
                        x: bounds.x - 8,
                        y: bounds.y - 8,
                        width: bounds.width + 16,
                        height: button.y + button.height + 16 - bounds.y,
                    },
                })
            }
            if (width <= 390) {
                await gear.tap()
            } else {
                await gear.focus()
                await gear.press("Enter")
            }
            await expect(page.getByRole("dialog")).toContainText("未选中可统计的网卡")
            await expect(
                page.getByRole("dialog").locator('[role="status"] ol > li > span:first-child'),
            ).toHaveText(["1.", "2.", "3."])
            await expect(tip).toHaveCount(0)
            await expect(page.getByText("暂无网卡参与统计")).toBeVisible()
            expect(
                await page
                    .getByRole("dialog")
                    .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
            ).toBe(true)
            expect(writes).toEqual([])
            expect(errors).toEqual([])
        })
    }
}
