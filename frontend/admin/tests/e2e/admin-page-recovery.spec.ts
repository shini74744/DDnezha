import { expect, test } from "@playwright/test"

for (const width of [390, 1440]) {
    test("failed page import can recover without a reload loop " + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 850 })
        await page.addInitScript(() => localStorage.setItem("language", "zh-CN"))
        let documents = 0
        let blocked = true
        const writes: string[] = []
        page.on("request", req => {
            if (req.resourceType() === "document") documents++
        })
        await page.route("**/api/v1/**", async route => {
            const req = route.request()
            const path = new URL(req.url()).pathname
            let data: unknown = []
            if (path === "/api/v1/profile") data = { id: 1, username: "admin", role: 0 }
            if (path === "/api/v1/setting") data = { config: { language: "zh-CN" }, version: "test" }
            if (path === "/api/v1/server/nic-change-reminders") data = {}
            if (req.method() !== "GET" && path !== "/api/v1/refresh-token") writes.push(path)
            await route.fulfill({ json: { success: true, data } })
        })
        await page.route(/\/(?:assets\/cron-[^/]+\.js|src\/routes\/cron\.tsx)(?:\?.*)?$/, route =>
            blocked ? route.abort("failed") : route.continue())
        await page.goto("/dashboard/cron")
        const failed = page.getByRole("alert").filter({ hasText: "页面资源加载失败" })
        await expect(failed).toBeVisible()
        await expect(failed).not.toContainText("/assets/")
        expect(documents).toBe(1)

        // A second failed attempt must still wait for the user to retry.
        await Promise.all([
            page.waitForEvent("domcontentloaded"),
            failed.getByRole("button", { name: "刷新" }).click(),
        ])
        await expect(failed).toBeVisible()
        expect(documents).toBe(2)
        blocked = false
        if (width > 768) {
            await page.locator('a[href="/dashboard"]:visible').first().click()
            await expect(page.locator(".server-list-table")).toBeVisible()
            expect(documents).toBe(2)
            await page.locator('a[href="/dashboard/cron"]:visible').first().click()
        } else {
            await failed.getByRole("button", { name: "刷新" }).click()
        }
        await expect(page.getByRole("button", { name: /新建任务/ }).first()).toBeVisible()
        await expect(failed).toHaveCount(0)
        expect(documents).toBe(3)
        expect(writes).toEqual([])
    })
}
