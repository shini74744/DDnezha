import { expect, test } from "@playwright/test"

for (const width of [390, 1440]) {
    test("Agent errors stay readable above the rocket at " + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 810 })
        const errors: string[] = []
        page.on("pageerror", (error) => errors.push(error.message))
        await page.routeWebSocket("**/*", () => {})
        const config = {
            enabled: true, version: 1,
            features: { effects: { enabled: true, backToTop: true, backToTopBottom: "25px" } },
        }
        let reads = 0
        await page.route("**/api/v1/**", async route => {
            const path = new URL(route.request().url()).pathname
            let data: unknown = []
            if (path === "/api/v1/profile") data = { id: 1, username: "tester", role: 0 }
            if (path === "/api/v1/setting") data = {
                config: { language: "zh-CN", dashboard_appearance_config: JSON.stringify(config) },
            }
            if (path === "/api/v1/server") data = [
                { id: 96, name: "配置读取测试", host: {}, user_id: 1 },
            ]
            if (path === "/api/v1/server/config/96") {
                reads++
                return route.fulfill({ json: reads === 1 ? { success: true } : { error: "Agent 未连接" } })
            }
            return route.fulfill({ json: { success: true, data } })
        })
        await page.goto("/dashboard")
        const row = page.getByRole("row").filter({ hasText: "配置读取测试" })
        const button = row.locator('[data-column="actions"] button').nth(2)
        await expect(button).toBeAttached()
        // Simulate the visible return-to-top button on a scrolled list.
        const rocket = page.locator("#nz-dashboard-back-top")
        await rocket.evaluate(el => el.classList.add("nz-show"))
        await button.click()
        const message = page.locator("[data-sonner-toast]").filter({ hasText: "面板未返回配置" })
        await expect(message).toContainText("#96")
        await expect(message).not.toContainText("undefined")
        await expect(page.getByRole("dialog")).toHaveCount(0)
        await expect(rocket).toHaveClass(/nz-show/)
        await expect.poll(async () => {
            const toast = await message.boundingBox()
            const icon = await rocket.boundingBox()
            return !!toast && !!icon && toast.y + toast.height < icon.y
        }).toBe(true)
        await button.click()
        await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Agent 未连接" }).first()).toContainText("#96")
        expect(reads).toBe(2)
        expect(errors).toEqual([])
    })
}
