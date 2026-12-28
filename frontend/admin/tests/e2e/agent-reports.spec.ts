import { expect, test } from "@playwright/test"

const uuid = "4c555555-1111-4111-8111-111111111111"
const ip = "2001:db8:1234:5678:9abc:def0:1234:5678"
for (const width of [320, 1366]) {
    for (const dark of [true, false]) {
        test("agent report filters, links and detail " + width + "-" + dark, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 })
            await page.addInitScript((dark) => {
                localStorage.setItem("language", "zh-CN")
                localStorage.setItem("nezha-dashboard-theme", dark ? "dark" : "light")
            }, dark)
            const now = Math.floor(Date.now() / 1000)
            const record = {
                uuid,
                name: "测试节点-Network-Edge-LongName-002",
                original_id: 34,
                block_version: 3,
                released_at: 0,
                first_report_at: now - 100000,
                last_report_at: now,
                report_count: 1578,
                last_ip: ip,
                cleanup_state: "started",
                cleanup_message: "卸载命令已启动，请在服务器上确认",
                created_at: new Date().toISOString(),
            }
            const writes: string[] = []
            const seen: URL[] = []
            await page.route("**/api/v1/**", async (route) => {
                const url = new URL(route.request().url())
                const path = url.pathname
                if (route.request().method() !== "GET") writes.push(path)
                seen.push(url)
                let data: unknown = []
                if (path === "/api/v1/profile") data = { id: 1, username: "fixture", role: 0 }
                if (path === "/api/v1/setting")
                    data = { config: { language: "zh-CN" }, version: "fixture" }
                if (path === "/api/v1/waf/deleted-servers")
                    data = { value: [record], pagination: { total: 1 } }
                if (path === "/api/v1/waf/unknown-reports")
                    data = { value: [{ ...record, kind: "deleted" }], pagination: { total: 1 } }
                if (path === "/api/v1/waf/credentials") {
                    if (url.searchParams.get("q") === "故障")
                        return route.fulfill({
                            json: { success: false, error: "fixture unavailable" },
                        })
                    data = {
                        value: [
                            {
                                ...record,
                                id: "fixture-report",
                                existing: true,
                                online: true,
                                can_admit: true,
                                replaces_key: true,
                                hour_count: 5,
                                day_count: 82,
                                source_count: 2,
                                current_fingerprint: "aaaa00001111",
                                fingerprint: "bbbb00002222",
                                sources: [
                                    { ip, hits: 50, last_at: now },
                                    { ip: "192.0.2.5", hits: 32, last_at: now - 600 },
                                ],
                                reason: "已有其他密钥，替换后原密钥将失效",
                            },
                        ],
                        pagination: { total: 1 },
                    }
                }
                await route.fulfill({ json: { success: true, data } })
            })
            await page.goto("/dashboard/settings/waf?tab=deleted")
            await expect(page.getByText("近 2 分钟有重连尝试")).toBeVisible()
            await page.getByLabel("卸载状态", { exact: true }).selectOption("started")
            await page.getByLabel("重连状态", { exact: true }).selectOption("recent")
            await page.getByLabel("删除时间排序", { exact: true }).selectOption("oldest")
            await page.getByPlaceholder("名称、UUID、最近 IP 或原 ID").fill("#34")
            await expect
                .poll(() =>
                    seen.some(
                        ({ searchParams: p }) =>
                            p.get("q") === "#34" &&
                            p.get("cleanup") === "started" &&
                            p.get("reconnect") === "recent" &&
                            p.get("order") === "oldest",
                    ),
                )
                .toBeTruthy()
            await expect(
                page.getByRole("button", { name: "查看认证记录", exact: true }),
            ).toBeVisible()
            const fits = () =>
                page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
            expect(await fits()).toBeTruthy()
            await page.screenshot({
                path: "test-results/deleted-" + width + "-" + dark + ".png",
                fullPage: true,
            })
            await page.getByRole("button", { name: "查看认证记录", exact: true }).click()
            const search = page.getByPlaceholder("名称、UUID、IP 或密钥指纹")
            await expect(search).toHaveValue(uuid)
            expect(page.url()).not.toContain(uuid)
            await page.getByLabel("最近活动", { exact: true }).selectOption("active")
            for (const route of ["credentials", "unknown-reports"]) {
                await expect
                    .poll(() =>
                        seen.some(
                            (url) =>
                                url.pathname.endsWith("/" + route) &&
                                url.searchParams.get("q") === uuid &&
                                url.searchParams.get("activity") === "active" &&
                                url.searchParams.get("offset") === "0",
                        ),
                    )
                    .toBeTruthy()
            }
            await page.getByText(/近 24 小时来源/).click()
            await expect(page.getByText("32 次", { exact: true })).toBeVisible()
            expect(await fits()).toBeTruthy()
            await page.screenshot({
                path: "test-results/sources-" + width + "-" + dark + ".png",
                fullPage: true,
            })
            await page.getByRole("button", { name: "替换认证密钥", exact: true }).click()
            const prompt = page.getByRole("alertdialog")
            for (const detail of ["在线", "aaaa00001111", "bbbb00002222", "原密钥将失效"])
                await expect(prompt).toContainText(detail)
            expect(await prompt.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
            await prompt.getByRole("button", { name: "取消" }).click()
            await search.fill("故障")
            await expect(page.getByRole("alert").filter({ hasText: "加载失败" })).toBeVisible()
            await expect(page.getByText("没有匹配的认证拦截记录")).toHaveCount(0)
            await page.getByRole("button", { name: "清空搜索" }).click()
            await expect(search).toHaveValue("")
            await expect(page.getByText(/近 24 小时来源/)).toBeVisible()
            await page.getByRole("button", { name: "重置筛选" }).click()
            await expect(page.getByLabel("最近活动", { exact: true })).toHaveValue("")
            await expect(page.getByRole("button", { name: "重置筛选" })).toBeDisabled()
            expect(writes).toEqual([])
        })
    }
}

// Dispatch both actions in one browser task so even a slow CI worker clicks
// the original row before the pending search replaces it.
for (const width of [360, 1366]) {
    test("agent report confirmations keep their original target at " + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 })
        await page.addInitScript(() => localStorage.setItem("language", "zh-CN"))
        const original = {
            uuid,
            name: "原节点",
            original_id: 34,
            block_version: 3,
            cleanup_revision: 7,
            cleanup_state: "offline",
            created_at: new Date().toISOString(),
            released_at: 0,
            id: "report-a",
            kind: "deleted",
            existing: true,
            can_admit: true,
            replaces_key: true,
            fingerprint: "bbbb00002222",
            current_fingerprint: "aaaa00001111",
            binding_version: 6,
            last_ip: ip,
            last_report_at: Math.floor(Date.now() / 1000),
            report_count: 1,
        }
        const other = {
            ...original,
            name: "其他节点",
            uuid: "4c555555-2222-4222-8222-222222222222",
            id: "report-b",
            block_version: 9,
        }
        const writes: unknown[] = []
        await page.route("**/api/v1/**", async (route) => {
            const req = route.request()
            const url = new URL(req.url())
            const path = url.pathname
            const q = url.searchParams.get("q")
            let data: unknown = []
            if (req.method() !== "GET") {
                writes.push([path, req.postDataJSON()])
                if (path.endsWith("/credentials/admit"))
                    return route.fulfill({ json: { success: false, error: "记录版本已更新" } })
            } else if (path === "/api/v1/profile") data = { id: 1, username: "fixture", role: 0 }
            else if (path === "/api/v1/setting")
                data = { config: { language: "zh-CN" }, version: "fixture" }
            else if (path.startsWith("/api/v1/waf/")) {
                if (q === "故障")
                    return route.fulfill({ json: { success: false, error: "fixture unavailable" } })
                data = q === "空结果"
                    ? { pagination: {} }
                    : { value: [q ? other : original], pagination: { total: 1 } }
            }
            await route.fulfill({ json: { success: true, data } })
        })
        const dialog = page.getByRole("alertdialog")
        const open = async (tab: string, name: string, query: string, result: string) => {
            await page.goto("/dashboard/settings/waf?tab=" + tab)
            const button = page.getByRole("button", { name, exact: true }).first()
            await expect(button).toBeVisible()
            await button.evaluate((element, term) => {
                const input = document.querySelector('input[placeholder^="名称、UUID"]')!
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
                setter.call(input, term)
                input.dispatchEvent(new Event("input", { bubbles: true }))
                ;(element as HTMLButtonElement).click()
            }, query)
            await expect(dialog).toBeVisible()
            await expect(page.getByText(result).first()).toBeVisible()
            await expect(dialog).toContainText(uuid)
            await expect(dialog).not.toContainText(other.uuid)
            expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
        }
        await open("deleted", "解除 UUID 封禁", "空结果", "没有匹配的已删除服务器")
        await dialog.getByRole("button", { name: "取消" }).click()
        await expect(dialog).toBeHidden()
        await open("unknown", "替换认证密钥", "故障", "加载失败，请重试")
        expect(writes).toEqual([])
        await dialog.getByRole("button", { name: "确认替换认证密钥" }).click()
        await expect(dialog.getByRole("alert")).toContainText("记录版本已更新")
        await expect(dialog).toContainText(uuid)
        await dialog.getByRole("button", { name: "取消" }).click()
        await open("unknown", "解除 UUID 封禁", "其他", "其他节点")
        await dialog.getByRole("button", { name: "确认放行" }).click()
        await expect(dialog).toContainText("UUID 封禁已解除")
        await dialog.getByRole("button", { name: "关闭" }).click()
        await open("deleted", "删除记录：原节点", "其他", "其他节点")
        await dialog.getByRole("button", { name: "删除记录" }).click()
        await expect(dialog).toBeHidden()
        await expect(page.locator("article")).toContainText("其他节点")
        expect(writes).toEqual([
            ["/api/v1/waf/credentials/admit", { report_id: "report-a", binding_version: 6, block_version: 3 }],
            ["/api/v1/waf/release-uuid", { uuid, block_version: 3 }],
            ["/api/v1/waf/deleted-servers/delete", { uuid, block_version: 3, cleanup_revision: 7 }],
        ])
    })
}
