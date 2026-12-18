import { expect, test, type Page } from "@playwright/test"

async function fixture(page: Page, method: "password" | "totp" | "password_totp") {
    const ctx = page.context()
    const state = { prompts: 0, reads: 0, sessions: 0, writes: [] as string[], errors: [] as string[] }
    ctx.on("weberror", err => state.errors.push(err.error().message))
    await ctx.addInitScript(() => localStorage.setItem("i18nextLng", "zh-CN"))
    await ctx.routeWebSocket("**/*", () => {})
    await ctx.route("**/api/v1/**", async route => {
        const request = route.request()
        const path = new URL(request.url()).pathname.slice("/api/v1".length)
        const proof = request.headers()["x-nezha-action-proof"]
        const reply = (data: unknown) => route.fulfill({ json: { success: true, data } })
        if (path === "/profile") return reply({ id: 1, username: "fixture", role: 0 })
        if (path === "/setting") return reply({ config: { site_name: "验证测试", language: "zh-CN" } })
        if (path === "/server") return reply([{
            id: 1, name: "测试机器", host: { version: "test" }, owner: { id: 1, username: "fixture" },
            uuid: "fixture", geoip: { ip: {} }, note: "", public_note: "{}",
        }])
        if (path === "/terminal-sessions/list") return reply({ native: [], tmux: [], installed: true })
        if (path === "/terminal-sessions/tmux/install-status") return reply({ state: "idle" })
        if (path === "/profile/danger/verify") {
            const { proof, code } = request.postDataJSON()
            if (proof !== (method === "totp" ? "123456" : "test") || (method === "password_totp" && code !== "123456"))
                return route.fulfill({ json: { success: false, error: "验证失败" } })
            return reply({ ticket: "verified" })
        }
        if (path === "/terminal" || path.endsWith("/prepare")) {
            if (proof !== "verified") {
                state.prompts++
                return route.fulfill({ status: 428, json: {
                    challenge: "fixture", action: path === "/terminal" ? "ssh" : path.startsWith("/ssh-login") ? "ssh_security" : "commands",
                    label: "操作验证", validity: "once", method,
                } })
            }
            if (path !== "/terminal") return reply({ ticket: "entry" })
            state.sessions++
            return reply({ server_id: 1, server_name: "已验证终端", session_id: "private-fixture", kind: "native" })
        }
        if (path === "/ssh-login") {
            state.reads++
            expect(proof).toBe("entry")
            return reply([])
        }
        if (path === "/cron" && request.method() === "GET") return reply([{
            id: 7, name: "示例", scheduler: "0 0 3 * * *", task_type: 0, command: "example",
            servers: [1], cover: 0, notification_group_id: 0, last_executed_at: "0001-01-01T00:00:00Z",
        }])
        if (path === "/cron/preview") return reply({ timezone: "Asia/Shanghai", next: ["2030-01-01T03:00:00+08:00"] })
        if (path.startsWith("/cron")) {
            expect(proof).toBe("entry")
            state.writes.push(path)
            return reply(7)
        }
        return reply([])
    })
    return state
}

const dialog = (p: Page) => p.getByRole("dialog", { name: "危险操作二次验证" })
async function approve(page: Page, method: string) {
    const d = dialog(page)
    await expect(d).toBeVisible()
    await d.locator("[name=proof]").fill(method === "totp" ? "123456" : "test")
    if (method === "password_totp") await d.locator("[name=code]").fill("123456")
    await d.getByRole("button", { name: "验证并继续" }).click()
}

for (const width of [390, 1440]) {
    test.describe("danger entries " + width, () => {
        test.use({ viewport: { width, height: 860 }, hasTouch: width === 390, isMobile: width === 390 })
        test("shield only opens after both factors and refresh requests a new grant", async ({ page }) => {
            const state = await fixture(page, "password_totp")
            await page.goto("/dashboard")
            const shield = page.getByRole("button", { name: "SSH 安全", exact: true })
            await shield.click()
            const d = dialog(page)
            await expect(d).toBeVisible()
            await expect(page).toHaveURL(/\/dashboard\/?$/)
            expect(state.reads).toBe(0)
            await d.getByRole("button", { name: "取消" }).click()
            await shield.click()
            await d.locator("[name=proof]").fill("test")
            await d.locator("[name=code]").fill("000000")
            await d.getByRole("button", { name: "验证并继续" }).click()
            await expect(d).not.toBeVisible()
            await expect(page).toHaveURL(/\/dashboard\/?$/)
            expect(state.reads).toBe(0)
            await shield.click()
            await approve(page, "password_totp")
            await expect(page.getByTestId("ssh-page-toolbar")).toBeVisible()
            await expect.poll(() => state.reads).toBe(1)
            expect(state.prompts).toBe(3)
            await page.reload()
            await expect(d).toBeVisible()
            await expect(page.getByTestId("ssh-page-toolbar")).toHaveCount(0)
            expect(state.reads).toBe(1)
            await d.getByRole("button", { name: "取消" }).click()
            await expect(shield).toBeVisible()
            expect(state.errors).toEqual([])
        })

        test("create, edit and run require separate checks before opening", async ({ page }) => {
            const state = await fixture(page, "password")
            await page.goto("/dashboard/cron")
            const create = page.getByRole("button", { name: "新建任务", exact: true })
            await create.click()
            await expect(dialog(page)).toBeVisible()
            await expect(page.locator(".cron-dialog")).toHaveCount(0)
            await dialog(page).getByRole("button", { name: "取消" }).click()
            await create.click()
            await approve(page, "password")
            await expect(page.locator(".cron-dialog")).toBeVisible()
            await page.locator(".cron-dialog").getByRole("button", { name: "取消", exact: true }).click()
            expect(state.writes).toEqual([])
            await page.getByRole("button", { name: "编辑任务 示例" }).click()
            await expect(dialog(page)).toBeVisible()
            await expect(page.locator(".cron-dialog")).toHaveCount(0)
            await approve(page, "password")
            await page.getByRole("button", { name: "保存任务" }).click()
            await expect.poll(() => state.writes).toEqual(["/cron/7"])
            await page.getByRole("button", { name: "执行一次", exact: true }).click()
            await expect(dialog(page)).toBeVisible()
            await expect(page.getByRole("button", { name: "确认执行一次" })).toHaveCount(0)
            await approve(page, "password")
            const run = page.getByRole("button", { name: "确认执行一次" })
            await expect(run).toBeVisible()
            expect(state.writes).toEqual(["/cron/7"])
            await run.click()
            await expect.poll(() => state.writes).toEqual(["/cron/7", "/cron/7/manual"])
            expect(state.prompts).toBe(4)
            expect(state.errors).toEqual([])
        })

        test("terminal opens only after verification and consumes the session once", async ({ page }) => {
            const state = await fixture(page, "totp")
            await page.goto("/dashboard")
            if (width === 390) await page.evaluate(() => { window.open = () => null })
            const terminal = page.locator("button:has(svg.lucide-terminal)").first()
            await terminal.click()
            await expect(dialog(page)).toBeVisible()
            expect(state.sessions).toBe(0)
            expect(page.context().pages()).toHaveLength(1)
            await dialog(page).getByRole("button", { name: "取消" }).click()
            await terminal.click()
            const tab = width === 390 ? Promise.resolve(page) : page.waitForEvent("popup")
            await approve(page, "totp")
            const target = await tab
            await expect(target.getByRole("heading", { name: "已验证终端" })).toBeVisible()
            await expect(target).toHaveURL(/\/dashboard\/terminal\/1$/)
            expect(state.sessions).toBe(1)
            expect(state.prompts).toBe(2)
            await target.reload()
            await expect(dialog(target)).toBeVisible()
            await expect(target.locator(".terminal-shell")).toHaveCount(0)
            expect(state.sessions).toBe(1)
            expect(state.errors).toEqual([])
        })
    })
}
