import { fetcher } from "@/api/api"
import { DangerSettings, useDangerPolicy } from "@/components/danger-settings"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"

vi.mock("@/api/api", () => ({ FetcherMethod: { GET: "GET", PUT: "PUT" }, fetcher: vi.fn() }))
afterEach(() => {
    cleanup()
    vi.clearAllMocks()
})

test("existing choices remain ordered and retired protection is not counted", async () => {
    const stored = {
        enabled: true,
        method: "totp",
        validity: "10m",
        actions: ["agent", "totp", "commands"],
        revision: "test",
    }
    vi.mocked(fetcher).mockResolvedValueOnce(stored)
    function Profile() {
        const settings = useDangerPolicy()
        return <DangerSettings bound settings={settings} />
    }
    render(<Profile />)
    const hints = await screen.findByRole("list", { name: "操作验证说明" })
    const labels = () =>
        within(hints)
            .getAllByRole("listitem")
            .map((row) => row.querySelector("strong")?.textContent)
    expect(screen.queryByText("关闭或更改身份验证器")).toBeNull()
    expect(screen.getAllByRole("switch")).toHaveLength(10)
    expect(screen.getByText(/已选 2 \/ 9/)).toBeTruthy()
    expect(labels()).toEqual(["批量更新或卸载 Agent", "批量执行命令"])
    const toggle = () =>
        fireEvent.click(screen.getByRole("switch", { name: "批量更新或卸载 Agent" }))
    toggle()
    toggle()
    expect(labels()).toEqual(["批量执行命令", "批量更新或卸载 Agent"])
    fireEvent.click(screen.getByRole("button", { name: "全选" }))
    expect(labels()).toHaveLength(9)
    expect(labels().slice(0, 3)).toEqual(["批量执行命令", "批量更新或卸载 Agent", "网页 SSH"])
    expect(screen.getByRole("button", { name: "动态码" }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "账密+动态" }))
    expect(screen.getByRole("button", { name: "账密+动态" }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(screen.getByRole("switch", { name: "SSH 安全" }))
    expect(labels()).not.toContain("SSH 安全")
    expect(labels()).toContain("网页 SSH")
    fireEvent.click(screen.getByRole("switch", { name: "SSH 安全" }))
    fireEvent.click(screen.getByRole("button", { name: "清空" }))
    expect(screen.queryByRole("list", { name: "操作验证说明" })).toBeNull()
    expect(vi.mocked(fetcher)).toHaveBeenCalledTimes(1)
    expect(stored.actions).toEqual(["agent", "totp", "commands"])
})
