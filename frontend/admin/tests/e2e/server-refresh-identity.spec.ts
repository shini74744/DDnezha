import { expect, test } from "@playwright/test"

for (const width of [390, 1440]) {
    test("server replacement clears stale targets and keeps the manual draft " + width, async ({ page }) => {
        test.setTimeout(45000)
        await page.setViewportSize({ width, height: 850 })
        const node = (id: number, uuid = "test-" + id) => ({
            id, uuid, name: "节点" + id, display_index: id, user_id: 1,
            host: { version: "test" }, note: "", public_note: "",
        })
        let servers = [node(1), node(2), node(3)]
        const writes: string[] = []
        await page.route("**/api/v1/**", async route => {
            const req = route.request()
            const path = new URL(req.url()).pathname
            let data: unknown = []
            if (path === "/api/v1/profile") data = { id: 1, username: "admin", role: 0 }
            if (path === "/api/v1/setting") data = { config: { language: "zh-CN" }, version: "test" }
            if (path === "/api/v1/server") data = servers
            if (path === "/api/v1/server/nic-change-reminders") data = {}
            if (req.method() !== "GET" && path !== "/api/v1/refresh-token") writes.push(path)
            await route.fulfill({ json: { success: true, data } })
        })
        await page.goto("/dashboard")
        const rows = page.locator(".server-list-table tbody tr")
        const first = rows.first().getByRole("checkbox")
        const second = rows.nth(1).getByRole("checkbox")
        await first.check()
        await second.check()
        await page.getByRole("button", { name: "卸载并删除节点" }).first().click()
        await expect(page.getByRole("alertdialog")).toBeVisible()
        servers = [{ ...node(1, "replacement"), name: "替换后" }, node(2), node(3)]
        await expect(rows.first()).toContainText("替换后", { timeout: 12000 })
        await expect(page.getByRole("alertdialog")).toHaveCount(0)
        await expect(first).not.toBeChecked()
        await expect(second).toBeChecked()

        await page.getByRole("button", { name: "服务器排序", exact: true }).click()
        const dialog = page.getByRole("dialog")
        await dialog.getByRole("button", { name: "上移 节点3" }).click()
        const ids = () => dialog.locator("[data-sort-server]").evaluateAll(list =>
            list.map(el => el.getAttribute("data-sort-server")))
        expect(await ids()).toEqual(["1", "3", "2"])
        servers = [node(2), node(4), { ...node(3), name: "新名称" }]
        await expect(dialog).toContainText("新名称", { timeout: 12000 })
        await expect(dialog).toContainText("服务器列表有变动")
        expect(await ids()).toEqual(["3", "4", "2"])
        await expect(dialog.getByRole("button", { name: "保存", exact: true })).toBeEnabled()
        expect(writes).toEqual([])
    })
}
