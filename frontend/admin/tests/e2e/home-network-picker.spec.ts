import { expect, test } from "@playwright/test"

for (const width of [320, 390, 844, 1440])
    for (const theme of ["light", "dark"]) {
        test("Home NIC picker " + width + " " + theme, async ({ page }, info) => {
            await page.setViewportSize({ width, height: width === 844 ? 390 : 900 })
            await page.addInitScript(
                (theme) => localStorage.setItem("nezha-dashboard-theme", theme),
                theme,
            )
            const writes: any[] = []
            const errors: string[] = []
            page.on("pageerror", (error) => errors.push(error.message))
            const interfaces = [
                {
                    name: "enp2s0f0",
                    egress_ipv4: true,
                    kind: "physical",
                    state: "up",
                    master: "br1204",
                    speed_mbps: 1000,
                    default_monitored: true,
                    monitored: true,
                },
                {
                    name: "enp2s0f1",
                    kind: "physical",
                    state: "up",
                    master: "br1205",
                    speed_mbps: 1000,
                    default_monitored: true,
                    monitored: true,
                },
                {
                    name: "br1204",
                    kind: "bridge",
                    state: "up",
                    default_monitored: true,
                    monitored: true,
                },
                {
                    name: "br1205",
                    kind: "bridge",
                    state: "up",
                    default_monitored: true,
                    monitored: true,
                },
                {
                    name: "ppp0",
                    kind: "ppp",
                    state: "up",
                    default_monitored: true,
                    monitored: true,
                },
                {
                    name: "lo",
                    kind: "loopback",
                    state: "up",
                    default_monitored: false,
                    monitored: false,
                },
                {
                    name: "Ethernet-虚拟接口-0123456789abcdef0123456789abcdef",
                    kind: "veth",
                    state: "up",
                    egress_ipv4: true,
                    egress_ipv6: true,
                    default_monitored: false,
                    monitored: false,
                },
            ]
            const config = {
                ip_report_period: 1800,
                report_delay: 3,
                hard_drive_partition_allowlist: [],
                nic_allowlist: {},
                gpu: false,
                temperature: false,
                disable_force_update: true,
                network_interfaces: { available: true, interfaces },
            }
            let nat = false
            await page.route("**/api/v1/**", async (route) => {
                const path = new URL(route.request().url()).pathname
                let data: any = []
                if (path === "/api/v1/profile") data = { id: 1, username: "admin", role: 0 }
                if (path === "/api/v1/setting")
                    data = { config: { language: "zh-CN" }, version: "test" }
                if (path === "/api/v1/server")
                    data = [{ id: 96, name: "网卡测试节点", host: {}, user_id: 1 }]
                if (path === "/api/v1/server/config/96")
                    data = JSON.stringify(
                        nat
                            ? {
                                  ...config,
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
                                          interfaces[5],
                                      ],
                                  },
                              }
                            : config,
                    )
                if (path === "/api/v1/server/96/home-network") {
                    data = { interfaces: nat ? [] : ["enp2s0f0"] }
                    if (route.request().method() === "PUT") {
                        writes.push(route.request().postDataJSON())
                        data = route.request().postDataJSON()
                    }
                }
                if (route.request().method() === "POST") {
                    expect(path).toBe("/api/v1/server/config")
                    writes.push(route.request().postDataJSON())
                    data = { success: [96], failure: [], offline: [] }
                }
                await route.fulfill({ json: { success: true, data } })
            })
            await page.goto("/dashboard")
            const row = page
                .getByRole("row")
                .filter({ has: page.getByText("网卡测试节点", { exact: true }) })
            await row.locator('[data-column="actions"] button').nth(2).click()
            const dialog = page.getByRole("dialog")
            const group = dialog.getByRole("group", { name: "监控网卡" })

            await dialog.getByText(/首页显示网卡/).click()
            await expect(
                dialog.getByText("公网出口 · IPv4", { exact: true }).filter({ visible: true }),
            ).toHaveCount(1)
            const home = dialog.locator("details").filter({ hasText: "首页显示网卡" })
            const physical = home.locator("label").filter({ hasText: "enp2s0f0" })
            await expect(physical).toHaveText(/enp2s0f0\s*物理网口\s*公网出口 · IPv4/)
            await expect(home.locator("label").filter({ hasText: "lo" })).toContainText("回环接口")
            const long = home.locator("label").filter({ hasText: "Ethernet-" })
            await expect(long).toContainText("虚拟网卡（veth）")
            await expect(long).toContainText("公网出口 · IPv4 / IPv6")
            expect(
                await home
                    .locator("label")
                    .evaluateAll((labels) =>
                        labels.every(
                            (label) =>
                                label.scrollWidth <= label.clientWidth + 1 &&
                                label.getBoundingClientRect().height >= 44,
                        ),
                    ),
            ).toBe(true)
            await expect(
                home.getByRole("checkbox", { name: "首页统计 enp2s0f0", exact: true }),
            ).toBeChecked()
            await home.getByRole("checkbox", { name: "首页统计 enp2s0f1", exact: true }).check()
            const submit = dialog.getByRole("button", { name: "提交", exact: true })
            await expect(home.getByText("待提交")).toBeVisible()
            await expect(home.getByRole("button", { name: "保存首页设置" })).toHaveCount(0)
            expect(await home.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
            expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
            await home.screenshot({ path: info.outputPath("home-picker.png") })
            expect(writes).toHaveLength(0)
            await submit.click()
            await expect(dialog).not.toBeVisible()
            expect(writes).toEqual([{ interfaces: ["enp2s0f0", "enp2s0f1"] }])

            // NAT exit, no directly assigned public address, currently monitoring nothing.
            nat = true
            await row.locator('[data-column="actions"] button').nth(2).click()
            await dialog.getByText(/选择监控网卡/).click()
            await dialog.getByText(/首页显示网卡/).click()
            const monitor = group.getByRole("checkbox", { name: "统计 eth0", exact: true })
            const display = home.getByRole("checkbox", { name: "首页统计 eth0", exact: true })
            await expect(display).toBeDisabled()
            await monitor.check()
            await expect(display).toBeEnabled()
            await expect(home.getByRole("button", { name: "全部" })).toHaveAttribute(
                "aria-pressed",
                "true",
            )
            await display.check()
            await expect(home.getByText("待提交")).toBeVisible()
            await monitor.uncheck()
            await expect(display).toBeDisabled()
            await expect(display).not.toBeChecked()
            await expect(submit).toBeDisabled()
            await monitor.check()
            await expect(display).toBeChecked()
            await expect(submit).toBeEnabled()
            await home.scrollIntoViewIfNeeded()
            await page.screenshot({ path: info.outputPath("linked.png"), animations: "disabled" })
            expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
            expect(writes).toHaveLength(1)
            await submit.click()
            await expect(dialog).not.toBeVisible()
            expect(writes).toHaveLength(3)
            expect(JSON.parse(writes[1].config).nic_allowlist).toEqual({ eth0: true, lo: false })
            expect(writes[1].servers).toEqual([96])
            expect(writes[2]).toEqual({ interfaces: ["eth0"] })
            expect(errors).toEqual([])
        })
    }
