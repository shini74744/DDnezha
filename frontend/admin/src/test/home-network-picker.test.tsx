import { HomeNetworkPicker } from "@/components/home-network-picker"
import { ServerConfigCard } from "@/components/server-config"
import { useHomeNetworkDraft } from "@/hooks/use-home-network-draft"
import type { NetworkInventory } from "@/lib/network-interfaces"
import {
    act,
    cleanup,
    fireEvent,
    render,
    renderHook,
    screen,
    waitFor,
} from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({
    get: vi.fn(),
    set: vi.fn(),
    config: vi.fn(),
    send: vi.fn(),
    t: (key: string) => key,
}))
vi.mock("@/api/server", () => ({
    getHomeNetwork: api.get,
    setHomeNetwork: api.set,
    getServerConfig: api.config,
    setServerConfig: api.send,
}))
vi.mock("react-i18next", async (original) => ({
    ...(await original<typeof import("react-i18next")>()),
    useTranslation: () => ({ t: api.t }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
afterEach(cleanup)
beforeEach(() => {
    vi.clearAllMocks()
    api.get.mockReset().mockResolvedValue({ interfaces: ["ens18"] })
    api.set.mockReset().mockImplementation((_id, interfaces) => Promise.resolve({ interfaces }))
    api.config
        .mockReset()
        .mockResolvedValue(
            JSON.stringify({
                ip_report_period: 1800,
                report_delay: 3,
                nic_allowlist: {},
                network_interfaces: {
                    ...inventory,
                    default_policy: "public_device",
                    interfaces: [
                        inventory.interfaces[0],
                        { ...inventory.interfaces[1], monitored: false, default_monitored: false },
                    ],
                },
            }),
        )
    api.send.mockReset().mockResolvedValue({ success: [19] })
})
const inventory = {
    available: true,
    interfaces: ["ens18", "wg0"].map((name) => ({
        name,
        kind: "virtual",
        state: "up",
        default_monitored: true,
        monitored: true,
    })),
}

function Picker({ inventory }: { inventory?: NetworkInventory }) {
    const draft = useHomeNetworkDraft(19, inventory, undefined, false)
    return <HomeNetworkPicker draft={draft} />
}

async function openConfig() {
    render(<ServerConfigCard sid={19} menuItem />)
    fireEvent.click(screen.getByRole("button", { name: "Config" }))
    fireEvent.click(await screen.findByText(/选择监控网卡/))
    fireEvent.click(await screen.findByText(/首页显示网卡/))
    await screen.findByLabelText("首页统计 ens18")
}
const click = (label: string) => fireEvent.click(screen.getByLabelText(label))
const submit = async () => {
    await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Submit" }))
    })
}

it("links both controls before submitting, keeps the Agent payload separate", async () => {
    await openConfig()
    const home = screen.getByLabelText("首页统计 wg0")
    expect(home.hasAttribute("disabled")).toBe(true)
    click("统计 wg0")
    expect(home.hasAttribute("disabled")).toBe(false)
    click("首页统计 wg0")
    expect(api.set).not.toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
    await submit()
    expect(api.send).toHaveBeenCalledOnce()
    expect(JSON.parse(api.send.mock.calls[0][0].config)).toEqual({
        ip_report_period: 1800,
        report_delay: 3,
        nic_allowlist: { ens18: true, wg0: true },
    })
    expect(api.set).toHaveBeenCalledExactlyOnceWith(19, ["ens18", "wg0"])
    expect(api.send.mock.invocationCallOrder[0]).toBeLessThan(api.set.mock.invocationCallOrder[0])
    expect(screen.queryByRole("dialog")).toBeNull()
})

it("only writes the home scope for a display-only change", async () => {
    await openConfig()
    fireEvent.click(screen.getByRole("button", { name: "全部" }))
    await submit()
    expect(api.get).toHaveBeenCalledOnce()
    expect(api.send).not.toHaveBeenCalled()
    expect(api.set).toHaveBeenCalledExactlyOnceWith(19, [])
})

it("will not broaden the last explicit scope when monitoring is unchecked", async () => {
    await openConfig()
    click("统计 ens18")
    const home = screen.getByLabelText("首页统计 ens18")
    expect(home.hasAttribute("disabled")).toBe(true)
    expect(home.getAttribute("aria-checked")).toBe("false")
    expect(screen.getByRole("button", { name: "Submit" }).hasAttribute("disabled")).toBe(true)
    expect(screen.getByText(/首页指定的网卡/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "恢复默认" }))
    expect(home.getAttribute("aria-checked")).toBe("true")
    expect(screen.queryByText(/首页指定的网卡/)).toBeNull()
    click("统计 ens18")
    fireEvent.click(screen.getByRole("button", { name: "全部" }))
    await submit()
    expect(api.set).toHaveBeenCalledExactlyOnceWith(19, [])
    expect(JSON.parse(api.send.mock.calls[0][0].config).nic_allowlist).toEqual({
        ens18: false,
        wg0: false,
    })
})

it("drops only a deliberately disabled member and retains a missing interface", async () => {
    api.get.mockResolvedValueOnce({ interfaces: ["ens18", "unplugged"] })
    await openConfig()
    click("统计 ens18")
    await submit()
    expect(api.set).toHaveBeenCalledExactlyOnceWith(19, ["unplugged"])
})

it("failed dispatch skips the home write, then a failed home write retries just that step", async () => {
    await openConfig()
    click("统计 wg0")
    click("首页统计 wg0")
    api.send.mockResolvedValueOnce({ offline: [19] })
    await submit()
    expect(api.set).not.toHaveBeenCalled()
    api.set.mockRejectedValueOnce(new Error("offline"))
    await submit()
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByLabelText("首页统计 wg0").getAttribute("aria-checked")).toBe("true")
    await submit()
    expect(api.send).toHaveBeenCalledTimes(2)
    expect(api.set).toHaveBeenCalledTimes(2)
    expect(toast.success).toHaveBeenCalledOnce()
})

it("close discards both edits and the next open reads new data", async () => {
    await openConfig()
    click("统计 wg0")
    click("首页统计 wg0")
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0])
    fireEvent.click(screen.getByRole("button", { name: "Config" }))
    fireEvent.click(await screen.findByText(/首页显示网卡/))
    expect((await screen.findByLabelText("首页统计 wg0")).getAttribute("aria-checked")).toBe(
        "false",
    )
    expect(api.get).toHaveBeenCalledTimes(2)
    expect(api.set).not.toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
})

it("preserves dirty choices across a temporary inventory change without writing", async () => {
    const view = render(<Picker inventory={inventory} />)
    await waitFor(() =>
        expect(screen.getByLabelText("首页统计 ens18").getAttribute("aria-checked")).toBe("true"),
    )
    fireEvent.click(screen.getByText(/首页显示网卡/))
    click("首页统计 wg0")
    view.rerender(
        <Picker inventory={{ ...inventory, interfaces: inventory.interfaces.slice(0, 1) }} />,
    )
    expect(screen.getByLabelText("首页统计 wg0").getAttribute("aria-checked")).toBe("true")
    expect(api.set).not.toHaveBeenCalled()
})
it("does not turn a read failure into an editable default", async () => {
    api.get.mockRejectedValueOnce(new Error("offline"))
    render(<Picker />)
    await waitFor(() => expect(screen.getByText(/暂时无法读取首页设置/)).not.toBeNull())
    expect(api.set).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "保存首页设置" })).toBeNull()
})

it("checks the monitored subset for 全部 without changing the saved selection", async () => {
    api.get.mockResolvedValueOnce({ interfaces: [] })
    const wan = { ...inventory.interfaces[0], egress_ipv4: true }
    const bridge = {
        ...inventory.interfaces[1],
        name: "br0",
        kind: "bridge",
        forward_to: [wan.name],
    }
    const view = render(<Picker inventory={{ available: true, interfaces: [wan, bridge] }} />)
    fireEvent.click(screen.getByText(/首页显示网卡/))
    await screen.findByText("首页合计可能包含重复流量")
    expect(screen.getByText("虚拟网卡")).toBeTruthy()
    expect(screen.getByText("网桥")).toBeTruthy()
    expect(screen.getByText("公网出口 · IPv4")).toBeTruthy()
    view.rerender(
        <Picker
            inventory={{ available: true, interfaces: [wan, { ...bridge, monitored: false }] }}
        />,
    )
    expect(screen.queryByText(/重复流量/)).toBeNull()
    expect(api.set).not.toHaveBeenCalled()
})

it("uses reported types, with a separate fallback for missing and unrecognised interfaces", async () => {
    api.get.mockResolvedValueOnce({ interfaces: ["missing"] })
    const lo = { ...inventory.interfaces[0], name: "lo", kind: "loopback", monitored: false }
    const unknown = { ...inventory.interfaces[1], kind: "constructor" }
    render(<Picker inventory={{ available: true, interfaces: [lo, unknown] }} />)
    await screen.findByText("暂未检测到")
    expect(screen.getByText("回环接口")).toBeTruthy()
    expect(screen.getByText("类型未知")).toBeTruthy()
    expect(screen.getByLabelText("首页统计 lo").hasAttribute("disabled")).toBe(true)
    expect(api.set).not.toHaveBeenCalled()
})

it("collecting a new NIC with 全部 leaves the saved aggregate untouched", async () => {
    api.get.mockResolvedValueOnce({ interfaces: [] })
    await openConfig()
    click("统计 wg0")
    expect(screen.getByRole("button", { name: "全部" }).getAttribute("aria-pressed")).toBe("true")
    await submit()
    expect(api.send).toHaveBeenCalledOnce()
    expect(api.set).not.toHaveBeenCalled()
})

it("does not lose a pending removal when the Agent reports the new selection", async () => {
    api.get.mockResolvedValueOnce({ interfaces: ["ens18", "wg0"] })
    const view = renderHook(
        ({ devices }) => useHomeNetworkDraft(19, devices, { ens18: false, wg0: true }, false),
        { initialProps: { devices: inventory } },
    )
    await waitFor(() => expect(view.result.current.ready).toBe(true))
    act(() => view.result.current.link({ ens18: false, wg0: true }))
    view.rerender({
        devices: {
            ...inventory,
            interfaces: [{ ...inventory.interfaces[0], monitored: false }, inventory.interfaces[1]],
        },
    })
    expect(view.result.current.selected).toEqual(["wg0"])
    await view.result.current.save()
    expect(api.set).toHaveBeenCalledExactlyOnceWith(19, ["wg0"])
})

it("keeps settings while the home read is pending and ignores a stale response after close", async () => {
    let resolve!: (selection: { interfaces: string[] }) => void
    api.get.mockReturnValueOnce(
        new Promise((r) => {
            resolve = r
        }),
    )
    render(<ServerConfigCard sid={19} menuItem />)
    fireEvent.click(screen.getByRole("button", { name: "Config" }))
    fireEvent.click(await screen.findByText(/选择监控网卡/))
    click("统计 wg0")
    expect(screen.getByRole("button", { name: "Submit" }).hasAttribute("disabled")).toBe(true)
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0])
    fireEvent.click(screen.getByRole("button", { name: "Config" }))
    fireEvent.click(await screen.findByText(/首页显示网卡/))
    const label = await screen.findByLabelText("首页统计 ens18")
    await act(async () => resolve({ interfaces: [] }))
    expect(label.getAttribute("aria-checked")).toBe("true")
    expect(api.send).not.toHaveBeenCalled()
    expect(api.set).not.toHaveBeenCalled()
})

it("does not resend an unchanged Agent config when the panel returns a malformed result", async () => {
    await openConfig()
    click("统计 wg0")
    click("首页统计 wg0")
    api.set.mockResolvedValueOnce({ interfaces: [] })
    await submit()
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByRole("dialog")).toBeTruthy()
    await submit()
    expect(api.send).toHaveBeenCalledOnce()
    expect(api.set).toHaveBeenCalledTimes(2)
    expect(toast.success).toHaveBeenCalledOnce()
})

it("retries only an updated Agent draft after partial success", async () => {
    await openConfig()
    click("统计 wg0")
    click("首页统计 wg0")
    api.set.mockRejectedValueOnce(new Error("offline"))
    await submit()
    fireEvent.click(screen.getByTitle("gpu"))
    await submit()
    expect(JSON.parse(api.send.mock.calls[1][0].config).gpu).toBe(true)
    expect(api.set).toHaveBeenCalledTimes(2)
    expect(toast.success).toHaveBeenCalledOnce()
})
