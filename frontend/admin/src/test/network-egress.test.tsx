import { fireEvent, render, screen, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"

import { NetworkInterfacePicker } from "@/components/network-interface-picker"
import {
    networkOverlaps,
    parseNetworkInventory,
    type NetworkInterface,
} from "@/lib/network-interfaces"

function nic(name: string, extra: Partial<NetworkInterface> = {}): NetworkInterface {
    return { name, kind: "virtual", state: "up", monitored: true, default_monitored: true, ...extra }
}

const bridge = nic("incusbr0", { kind: "bridge", forward_to: ["ens3"] })
const wan = nic("ens3", { egress_ipv4: true })
const wan6 = nic("wan6", { egress_ipv6: true })
const inventory = { available: true, interfaces: [bridge, wan, wan6] }

it("identifies a routed bridge, preserves checkboxes, and removes hints on selection changes", () => {
    const change = vi.fn()
    const view = render(<NetworkInterfacePicker inventory={inventory} value={null} onChange={change} />)
    fireEvent.click(screen.getByText("选择监控网卡 · 默认"))
    expect(screen.getByText("公网出口 · IPv4")).toBeTruthy()
    expect(screen.getByText("公网出口 · IPv6")).toBeTruthy()
    const hint = within(screen.getByRole("status"))
    expect(hint.getByText("incusbr0")).toBeTruthy()
    expect(hint.getByText("ens3")).toBeTruthy()
    expect(hint.queryByText("wan6")).toBeNull()
    expect(change).not.toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText("统计 ens3"))
    const selection = { incusbr0: true, ens3: false, wan6: true }
    expect(change).toHaveBeenCalledWith(selection)
    view.rerender(<NetworkInterfacePicker inventory={inventory} value={selection} onChange={change} />)
    expect(screen.queryByText(/可能重复计数/)).toBeNull()
    expect(screen.getByText("公网出口 · IPv4")).toBeTruthy()
    const split = { ...inventory, interfaces: [wan, { ...wan6, egress_ipv4: true }] }
    view.rerender(<NetworkInterfacePicker inventory={split} value={selection} onChange={change} />)
    expect(screen.getByText(/检测到多个公网出口/)).toBeTruthy()
    expect(screen.getByLabelText("统计 ens3").getAttribute("aria-checked")).toBe("false")
    expect(change).toHaveBeenCalledTimes(1)
})

it("does not label an interface by name or infer forwarding from an unrelated bridge", () => {
    const old = parseNetworkInventory({
        available: true,
        interfaces: [nic("eth0", { kind: "physical" }), nic("docker0", { kind: "bridge" })],
    })
    expect(old?.interfaces).toHaveLength(2)
    expect(old!.interfaces[0].egress_ipv4).toBeUndefined()
    const invalidOptional = parseNetworkInventory({
        available: true,
        interfaces: [{ ...wan, egress_ipv4: "false", forward_to: 1 }],
    })
    expect(invalidOptional?.available).toBe(true)
    expect(invalidOptional!.interfaces[0].egress_ipv4).toBeUndefined()
    for (const row of [
        { ...bridge, forward_to: undefined },
        { ...bridge, state: "down" },
        { ...bridge, forward_to: ["missing"] },
        { ...bridge, forward_to: ["incusbr0"] },
    ]) {
        expect(networkOverlaps([wan, row], new Set(["ens3", "incusbr0"]))).toEqual([])
    }
    expect(networkOverlaps([wan, wan6], new Set(["ens3", "wan6"]))).toEqual([])
})

it("follows VLAN and bond links without confusing siblings or looping on bad metadata", () => {
    const rows = [
        nic("a", { master: "bond0" }),
        nic("b", { master: "bond0" }),
        nic("bond0", { kind: "bond" }),
        nic("v10", { parent: "bond0", kind: "vlan", master: "br0" }),
        nic("v20", { parent: "bond0", kind: "vlan" }),
        nic("br0", { kind: "bridge" }),
    ]
    expect(networkOverlaps(rows, new Set(["a", "br0"]))).toEqual([
        { kind: "linked", names: ["a"], via: ["br0"] },
    ])
    expect(networkOverlaps(rows, new Set(["v10", "v20"]))).toEqual([])
    expect(networkOverlaps(rows, new Set(["a", "b"]))).toEqual([])
    const cycle = [nic("a", { master: "b" }), nic("b", { master: "a" })]
    expect(networkOverlaps(cycle, new Set(["a", "b"]))).toHaveLength(1)
})

it("makes PPP and tunnel hints conditional, without treating multiple uplinks as duplicates", () => {
    expect(networkOverlaps([nic("ppp0", { kind: "ppp" }), wan], new Set(["ppp0", "ens3"]))[0].kind).toBe("ppp")
    expect(networkOverlaps([nic("wg0", { kind: "wireguard" }), wan], new Set(["wg0", "ens3"]))[0].kind).toBe("tunnel")
    expect(networkOverlaps([nic("en0", { egress_ipv4: true }), wan], new Set(["en0", "ens3"]))).toEqual([])
})
