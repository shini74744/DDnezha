import { ServerConfigCard } from "@/components/server-config"
import { toast } from "sonner"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), t: (key: string) => key }))
vi.mock("@/api/server", () => ({ getHomeNetwork: vi.fn().mockResolvedValue({interfaces: []}), setHomeNetwork: vi.fn(), getServerConfig: mocks.get, setServerConfig: mocks.set }))
vi.mock("react-i18next", async (original) => ({
    ...(await original<typeof import("react-i18next")>()),
    useTranslation: () => ({ t: mocks.t }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const interfaces = [
    {
        name: "enp2s0f0",
        kind: "physical",
        state: "up",
        master: "br1204",
        speed_mbps: 1000,
        default_monitored: true,
        monitored: true,
    },
    { name: "enp2s0f1", kind: "physical", state: "up", default_monitored: true, monitored: true },
    { name: "br1204", kind: "bridge", state: "up", default_monitored: true, monitored: true },
    { name: "ppp0", kind: "ppp", state: "up", default_monitored: true, monitored: true },
    { name: "lo", kind: "loopback", state: "up", default_monitored: false, monitored: false },
]
const baseline = {
    ip_report_period: 1800,
    report_delay: 3,
    hard_drive_partition_allowlist: [],
    nic_allowlist: {},
    gpu: false,
    temperature: false,
    disable_force_update: true,
    network_interfaces: { available: true, interfaces },
}
beforeEach(() => {
    vi.clearAllMocks()
    mocks.get.mockReset().mockResolvedValue(JSON.stringify(baseline))
    mocks.set.mockReset().mockResolvedValue({ success: [96] })
})
afterEach(cleanup)
test("public device defaults keep NAT opt-in and restore without persisting discovery", async () => {
    await open({
        ...baseline,
        network_interfaces: {
            available: true,
            default_policy: "public_device",
            interfaces: [
                { name: "ens3", kind: "virtual", state: "up", egress_ipv4: true, default_monitored: false, monitored: false },
            ],
        },
    })
    expect(screen.getByText(/未识别到直绑公网 IP/)).toBeTruthy()
    fireEvent.click(checkbox("ens3"))
    expect(screen.queryByText(/未识别到直绑公网 IP/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "恢复默认" }))
    expect(screen.getByText(/未识别到直绑公网 IP/)).toBeTruthy()
    fireEvent.click(checkbox("ens3"))
    const payload = await submit()
    expect(payload.nic_allowlist).toEqual({ ens3: true })
    expect(payload.network_interfaces).toBeUndefined()
    expect(payload.default_policy).toBeUndefined()
})
async function open(config = baseline as any) {
    mocks.get.mockResolvedValue(JSON.stringify(config))
    render(<ServerConfigCard sid={96} menuItem />)
    fireEvent.click(screen.getByRole("button", { name: "Config" }))
    await screen.findByRole("group", { name: "监控网卡" })
    expandNIC()
}
function expandNIC() {
    const panel = document.querySelector<HTMLDetailsElement>("[data-monitor-nic-picker]")!
    expect(panel.open).toBe(false)
    fireEvent.click(panel.querySelector("summary")!)
}
async function submit() {
    await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Submit" }))
    })
    await waitFor(() => expect(mocks.set).toHaveBeenCalledOnce())
    return JSON.parse(mocks.set.mock.calls[0][0].config)
}
function checkbox(name: string) {
    return screen.getByRole("checkbox", { name: "统计 " + name })
}

test.each([
    [undefined, "面板未返回配置"],
    ["   ", "面板未返回配置"],
    ["undefined", "格式不正确"],
    ["{private", "格式不正确"],
    ["null", "格式不正确"],
    ["[]", "格式不正确"],
    [new Error("Agent 未连接"), "Agent 未连接"],
    [new Error("读取配置超时"), "读取配置超时"],
    [new Error("permission denied"), "没有操作权限"],
] as const)("handles unreadable agent response %s without opening a blank form", async (raw, reason) => {
    if (raw instanceof Error) mocks.get.mockRejectedValueOnce(raw)
    else mocks.get.mockResolvedValueOnce(raw)
    render(<ServerConfigCard sid={96} menuItem />)
    fireEvent.click(screen.getByRole("button", { name: "Config" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("#96"), { description: expect.stringContaining(reason) },
    ))
    expect(JSON.stringify(vi.mocked(toast.error).mock.calls)).not.toMatch(/private|SyntaxError|not valid JSON/)
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(mocks.set).not.toHaveBeenCalled()
})

test.each([undefined, { offline: [96] }, { failure: [96] }, { success: [7] }])(
    "unconfirmed dispatch keeps the user's draft (%j)",
    async (reply) => {
        await open()
        mocks.set.mockResolvedValueOnce(reply)
        fireEvent.click(checkbox("enp2s0f0"))
        await submit()
        expect(toast.error).toHaveBeenCalledOnce()
        expect(toast.success).not.toHaveBeenCalled()
        expect(checkbox("enp2s0f0").getAttribute("aria-checked")).toBe("false")
    },
)

test("invalid disk selection cannot be sent as a valid configuration", async () => {
    await open()
    const partitions = screen.getByRole("textbox", { name: "监控磁盘分区" })
    for (const value of ["{}", "123", "[42]"]) {
        fireEvent.change(partitions, { target: { value } })
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Submit" })) })
        expect(screen.getByText(/请填写分区名称/)).toBeTruthy()
        expect(mocks.set).not.toHaveBeenCalled()
    }
    fireEvent.change(partitions, { target: { value: '["/data"]' } })
    expect((await submit()).hard_drive_partition_allowlist).toEqual(["/data"])
})

test("discovery shows existing default selection and opening never changes it", async () => {
    await open()
    expect(checkbox("enp2s0f0").getAttribute("aria-checked")).toBe("true")
    expect(checkbox("br1204").getAttribute("aria-checked")).toBe("true")
    expect(checkbox("lo").getAttribute("aria-checked")).toBe("false")
    expect(screen.getByText("选择监控网卡 · 默认")).toBeTruthy()
    expect(within(screen.getByRole("group", { name: "监控网卡" })).getAllByText("物理网口")).toHaveLength(2)
    expect(screen.getByText(/可能重复计数/)).toBeTruthy()
    expect(mocks.set).not.toHaveBeenCalled()
    const payload = await submit()
    expect(payload.nic_allowlist).toEqual({})
    expect(payload.network_interfaces).toBeUndefined()
    expect(payload.nic_allowlist_raw).toBeUndefined()
})
test("a refreshed public policy without a manual list removes the stale checks from a previous install", async () => {
    const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
    const spy = vi.spyOn(window, "setInterval")
    try {
        await open({ ...baseline, nic_allowlist: { old0: true, enp2s0f0: false } })
        expect(checkbox("enp2s0f0").getAttribute("aria-checked")).toBe("false")
        const refresh = spy.mock.calls.filter(([, ms]) => ms === 10000).pop()?.[0]
        expect(typeof refresh).toBe("function")
        const fresh = { ...baseline, nic_allowlist: undefined, network_interfaces: { available: true, default_policy: "public_device", interfaces } }
        mocks.get.mockResolvedValueOnce(JSON.stringify(fresh))
        await act(async () => { await (refresh as () => Promise<void>)() })
        expect(checkbox("enp2s0f0").getAttribute("aria-checked")).toBe("true")
        expect(screen.queryByRole("checkbox", { name: "统计 old0" })).toBeNull()
        expect(mocks.set).not.toHaveBeenCalled()
    } finally {
        spy.mockRestore()
        visible.mockRestore()
    }
})
test("two physical ports selected; deselected bridges are explicitly false for merge", async () => {
    await open({
        ...baseline,
        nic_allowlist: { enp2s0f0: true, enp2s0f1: true, br1204: true, ppp0: true, oldNic: true },
    })
    expect(screen.getByText("当前未检测到")).toBeTruthy()
    for (const name of ["br1204", "ppp0", "oldNic"]) fireEvent.click(checkbox(name))
    expect(screen.queryByText(/可能重复计数/)).toBeNull()
    const payload = await submit()
    expect(payload.nic_allowlist).toEqual({
        enp2s0f0: true,
        enp2s0f1: true,
        br1204: false,
        ppp0: false,
        lo: false,
        oldNic: false,
    })
    expect(payload.gpu).toBe(false)
    expect(payload.disable_force_update).toBe(true)
    expect(payload.report_delay).toBe(3)
    expect(mocks.set.mock.calls[0][0].servers).toEqual([96])
})
test("deselecting every item never silently restores automatic collection", async () => {
    await open()
    for (const row of interfaces.filter((row) => row.default_monitored))
        fireEvent.click(checkbox(row.name))
    expect(screen.getByText("选择监控网卡 · 已选择 0 个网卡")).toBeTruthy()
    const payload = await submit()
    expect(Object.keys(payload.nic_allowlist)).toHaveLength(5)
    expect(Object.values(payload.nic_allowlist).every((value) => value === false)).toBe(true)
})
test("restore defaults sends null to clear an existing Agent map", async () => {
    await open({ ...baseline, nic_allowlist: { enp2s0f0: true } })
    fireEvent.click(screen.getByRole("button", { name: "恢复默认" }))
    expect(checkbox("br1204").getAttribute("aria-checked")).toBe("true")
    const payload = await submit()
    expect(payload.nic_allowlist).toBeNull()
})
test("legacy Agent supports named checkbox entries without JSON and preserves other settings", async () => {
    await open({ ...baseline, network_interfaces: undefined, nic_allowlist: { eth0: true } })
    expect(screen.getByText(/当前 Agent 暂不支持/)).toBeTruthy()
    fireEvent.change(screen.getByRole("textbox", { name: "网卡名称" }), {
        target: { value: "Ethernet 2" },
    })
    fireEvent.click(screen.getByRole("button", { name: "添加" }))
    const payload = await submit()
    expect(payload.nic_allowlist).toEqual({ eth0: true, "Ethernet 2": true })
})
test("failed enumeration retains explicit names and state", async () => {
    await open({
        ...baseline,
        network_interfaces: { available: false, interfaces: [] },
        nic_allowlist: { eth0: true, eth1: false },
    })
    expect(screen.getByText(/暂时无法读取网卡列表/)).toBeTruthy()
    expect(checkbox("eth0").getAttribute("aria-checked")).toBe("true")
    expect(checkbox("eth1").getAttribute("aria-checked")).toBe("false")
    const payload = await submit()
    expect(payload.nic_allowlist).toEqual({ eth0: true, eth1: false })
})
test("close discards changes and re-opening requests a fresh inventory", async () => {
    await open()
    fireEvent.click(checkbox("enp2s0f0"))
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0])
    expect(mocks.set).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Config" }))
    await screen.findByRole("group", { name: "监控网卡" })
    expandNIC()
    await waitFor(() => expect(checkbox("enp2s0f0").getAttribute("aria-checked")).toBe("true"))
    expect(mocks.get).toHaveBeenCalledTimes(2)
})
test("late config response after close cannot overwrite the next open", async () => {
    let resolveOld!: (value: string) => void
    mocks.get.mockImplementationOnce(
        () =>
            new Promise<string>((resolve) => {
                resolveOld = resolve
            }),
    )
    render(<ServerConfigCard sid={96} menuItem />)
    fireEvent.click(screen.getByRole("button", { name: "Config" }))
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0])
    mocks.get.mockResolvedValue(JSON.stringify({ ...baseline, nic_allowlist: { enp2s0f1: true } }))
    fireEvent.click(screen.getByRole("button", { name: "Config" }))
    await screen.findByRole("group", { name: "监控网卡" })
    expandNIC()
    await screen.findByRole("checkbox", { name: "统计 enp2s0f1" })
    await act(async () => {
        resolveOld(JSON.stringify({ ...baseline, nic_allowlist: { enp2s0f0: true } }))
    })
    await waitFor(() => expect(checkbox("enp2s0f1").getAttribute("aria-checked")).toBe("true"))
    expect(checkbox("enp2s0f0").getAttribute("aria-checked")).toBe("false")
})

test("unknown kinds and Unicode/space names remain selectable without renaming", async () => {
    const names = ["以太网 2", "Ethernet 2", "wan<&>"]
    await open({
        ...baseline,
        nic_allowlist: null,
        network_interfaces: {
            available: true,
            interfaces: names.map((name) => ({
                name,
                kind: "future-kind",
                state: "unknown",
                default_monitored: true,
                monitored: true,
            })),
        },
    })
    expect(screen.getAllByText("网络接口")).toHaveLength(3)
    fireEvent.click(checkbox("以太网 2"))
    const payload = await submit()
    expect(payload.nic_allowlist).toEqual({ "以太网 2": false, "Ethernet 2": true, "wan<&>": true })
})
test("invalid discovery metadata does not erase an existing selection", async () => {
    await open({
        ...baseline,
        nic_allowlist: { "Ethernet 2": true },
        network_interfaces: { available: true, interfaces: [{ name: "incomplete" }] },
    })
    expect(checkbox("Ethernet 2").getAttribute("aria-checked")).toBe("true")
    const payload = await submit()
    expect(payload.nic_allowlist).toEqual({ "Ethernet 2": true })
})
test("new interfaces stay unselected under an explicit allowlist", async () => {
    await open({ ...baseline, nic_allowlist: { enp2s0f0: true } })
    expect(checkbox("enp2s0f1").getAttribute("aria-checked")).toBe("false")
    const payload = await submit()
    expect(payload.nic_allowlist).toEqual({ enp2s0f0: true })
})
test("stored all-false map stays off on reopening and restores only on request", async () => {
    const off = Object.fromEntries(interfaces.map((x) => [x.name, false]))
    await open({ ...baseline, nic_allowlist: off })
    expect(screen.getByText("选择监控网卡 · 已选择 0 个网卡")).toBeTruthy()
    expect(checkbox("enp2s0f0").getAttribute("aria-checked")).toBe("false")
    fireEvent.click(screen.getByRole("button", { name: "恢复默认" }))
    expect(checkbox("enp2s0f0").getAttribute("aria-checked")).toBe("true")
    const payload = await submit()
    expect(payload.nic_allowlist).toBeNull()
})
test("duplicate manual name cannot replace an existing unchecked entry", async () => {
    await open({
        ...baseline,
        network_interfaces: undefined,
        nic_allowlist: { "Ethernet 2": false },
    })
    fireEvent.change(screen.getByRole("textbox", { name: "网卡名称" }), {
        target: { value: "Ethernet 2" },
    })
    fireEvent.click(screen.getByRole("button", { name: "添加" }))
    expect(screen.getAllByRole("checkbox", { name: "统计 Ethernet 2" })).toHaveLength(1)
    const payload = await submit()
    expect(payload.nic_allowlist).toEqual({ "Ethernet 2": false })
})

test("Linux-specific kinds and link rates have distinct labels", async () => {
    const kinds = ["veth", "macvlan", "macvtap", "ipvlan", "ipvtap", "wireguard", "dummy"]
    await open({
        ...baseline,
        network_interfaces: {
            available: true,
            interfaces: kinds.map((kind) => ({
                name: kind + "0",
                kind,
                state: "up",
                speed_mbps: 1000,
                default_monitored: true,
                monitored: true,
            })),
        },
    })
    for (const label of [
        "虚拟网卡（veth）",
        "MACVLAN",
        "MACVTAP",
        "IPVLAN",
        "IPVTAP",
        "WireGuard",
        "虚拟网卡（Dummy）",
    ])
        expect(within(screen.getByRole("group", { name: "监控网卡" })).getByText(label)).toBeTruthy()
    expect(screen.getAllByText("链路 1 Gbps")).toHaveLength(kinds.length)
})

test("live discovery preserves unsaved selection across failure and reappearance", async () => {
    const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
    const callbacks: (() => unknown)[] = []
    const original = window.setInterval.bind(window)
    const spy = vi.spyOn(window, "setInterval").mockImplementation(((handler: TimerHandler, ms?: number, ...args: unknown[]) => {
        if (ms === 10000 && typeof handler === "function") callbacks.push(handler as () => unknown)
        return original(handler, ms, ...args)
    }) as typeof window.setInterval)
    try {
        await open()
        fireEvent.click(checkbox("enp2s0f0"))
        expect(checkbox("enp2s0f0").getAttribute("aria-checked")).toBe("false")
        const refresh = callbacks[callbacks.length - 1]
        expect(refresh).toBeTypeOf("function")
        mocks.get.mockRejectedValueOnce(new Error("offline"))
        await act(async () => { await refresh() })
        expect(checkbox("enp2s0f0").getAttribute("aria-checked")).toBe("false")
        mocks.get.mockResolvedValueOnce(JSON.stringify({...baseline, network_interfaces:{available:true,interfaces:[
            ...interfaces,{name:"usb-new",kind:"physical",state:"up",default_monitored:true,monitored:false}
        ]}}))
        await act(async () => { await refresh() })
        expect(checkbox("usb-new")).toBeTruthy()
        expect(checkbox("usb-new").getAttribute("aria-checked")).toBe("false")
        expect(checkbox("enp2s0f0").getAttribute("aria-checked")).toBe("false")
        const payload=await submit()
        expect(payload.nic_allowlist.enp2s0f0).toBe(false)
        expect(payload.report_delay).toBe(3)
    } finally {spy.mockRestore();visible.mockRestore()}
})
