import { expect, test } from "@playwright/test"

test.describe("dashboard without JavaScript", () => {
    test.use({ javaScriptEnabled: false })
    test("explains how to sign in and links back to the front page", async ({ page }) => {
        await page.goto("/dashboard/login")
        await expect(page.getByRole("heading", { name: "后台需要 JavaScript" })).toBeVisible()
        await expect(page.getByRole("link", { name: "返回前台" })).toHaveAttribute("href", "/")
    })
})

for (const { role, fail, message, width } of [
    { role: 0, fail: false, message: "请先在「系统设置」中填写 Agent 对接地址。", width: 320 },
    { role: 1, fail: false, message: "尚未配置 Agent 对接地址，请联系管理员。", width: 390 },
    { role: 0, fail: true, message: "读取安装设置失败，请刷新页面重试。", width: 1366 },
]) {
    test("unavailable install commands explain the cause at " + width, async ({ page }) => {
        const issued: string[] = []
        await page.setViewportSize({ width, height: 800 })
        await page.addInitScript(() => localStorage.setItem("language", "zh-CN"))
        await page.route("**/api/v1/**", async (route) => {
            const path = new URL(route.request().url()).pathname
            let data: unknown = []
            if (path === "/api/v1/profile") data = { id: 1, username: "fixture", role }
            if (path === "/api/v1/setting") {
                if (fail) return route.fulfill({ json: { success: true, data: {} } })
                data = { config: { language: "zh-CN", install_host: "   " } }
            }
            if (path === "/api/v1/agent-credentials/issue") issued.push(path)
            await route.fulfill({ json: { success: true, data } })
        })
        await page.goto("/dashboard/")
        await expect(page.getByText("后台需要 JavaScript")).toHaveCount(0)
        await page.getByRole("button", { name: "安装命令", exact: true }).first().click()
        const menu = page.getByRole("menu")
        await expect(menu.getByRole("status")).toHaveText(message)
        for (const name of ["Linux", "macOS", "Windows"]) {
            await expect(menu.getByRole("menuitem", { name, exact: true })).toBeDisabled()
        }
        const box = await menu.boundingBox()
        expect(box!.x).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1)
        expect(issued).toHaveLength(0)
    })
}

test("a settings outage can be retried without reloading the dashboard", async ({ page }) => {
    let available = false
    await page.addInitScript(() => localStorage.setItem("language", "zh-CN"))
    await page.route("**/api/v1/**", async (route) => {
        const path = new URL(route.request().url()).pathname
        let data: unknown = []
        if (path === "/api/v1/profile") data = { id: 1, username: "fixture", role: 0 }
        if (path === "/api/v1/setting") {
            if (!available) return route.fulfill({ status: 503, body: "unavailable" })
            data = { config: { language: "zh-CN", install_host: "panel.example" } }
        }
        await route.fulfill({ json: { success: true, data } })
    })
    await page.goto("/dashboard/")
    await expect(page.getByRole("alert")).toHaveText("无法读取面板设置，请检查网络后重试。")
    await expect(page.getByRole("button", { name: "安装命令" })).toHaveCount(0)
    available = true
    await page.getByRole("button", { name: "重新加载" }).click()
    await page.getByRole("button", { name: "安装命令", exact: true }).first().click()
    await expect(page.getByRole("menuitem", { name: "Linux", exact: true })).toBeEnabled()
})
