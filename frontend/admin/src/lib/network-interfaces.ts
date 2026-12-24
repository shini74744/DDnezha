import { z } from "zod"

const interfaceSchema = z.object({
    name: z.string().min(1),
    kind: z.string().default("unknown"),
    state: z.string().default("unknown"),
    speed_mbps: z.number().nonnegative().optional(),
    parent: z.string().optional(),
    master: z.string().optional(),
    egress_ipv4: z.boolean().optional().catch(undefined),
    egress_ipv6: z.boolean().optional().catch(undefined),
    forward_to: z.array(z.string()).optional().catch(undefined),
    default_monitored: z.boolean(),
    monitored: z.boolean(),
})
const inventorySchema = z.object({
    default_policy: z.string().optional().catch(undefined),
    available: z.boolean(),
    interfaces: z.array(interfaceSchema),
})
export type NetworkInterface = z.infer<typeof interfaceSchema>
export type NetworkInventory = z.infer<typeof inventorySchema>
export type NICSelection = Record<string, boolean> | null | undefined

const interfaceKinds = new Map([
    ["physical", "物理网口"],
    ["virtual", "虚拟网卡"],
    ["veth", "虚拟网卡（veth）"],
    ["macvlan", "MACVLAN"],
    ["macvtap", "MACVTAP"],
    ["ipvlan", "IPVLAN"],
    ["ipvtap", "IPVTAP"],
    ["wireguard", "WireGuard"],
    ["dummy", "虚拟网卡（Dummy）"],
    ["bridge", "网桥"],
    ["bond", "聚合接口"],
    ["vlan", "VLAN"],
    ["ppp", "拨号接口"],
    ["loopback", "回环接口"],
    ["tunnel", "隧道接口"],
])

export function interfaceKindLabel(kind: string) {
    return interfaceKinds.get(kind)
}

export function parseNetworkInventory(value: unknown): NetworkInventory | undefined {
    const result = inventorySchema.safeParse(value)
    return result.success ? result.data : undefined
}
export function isAutomaticSelection(value: NICSelection) {
    return !value || Object.keys(value).length === 0
}
export function interfaceRows(inventory: NetworkInventory | undefined, value: NICSelection) {
    const rows = new Map<string, NetworkInterface & { missing?: boolean }>()
    for (const row of inventory?.interfaces ?? []) rows.set(row.name, row)
    for (const name of Object.keys(value ?? {})) {
        if (!rows.has(name))
            rows.set(name, {
                name,
                kind: "unknown",
                state: "unknown",
                missing: true,
                default_monitored: false,
                monitored: value?.[name] === true,
            })
    }
    return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name))
}
export function interfaceSelected(row: NetworkInterface, value: NICSelection) {
    return isAutomaticSelection(value) ? row.default_monitored : value?.[row.name] === true
}
// ApplyConfig merges maps on the Agent. Send explicit false entries for every
// known/configured interface, so deselection cannot leave an old true behind.
// An all-false map means zero selected; {} would silently restore defaults.
export function toggleInterface(
    rows: NetworkInterface[],
    value: NICSelection,
    name: string,
    checked: boolean,
): Record<string, boolean> {
    return Object.fromEntries([
        ...rows.map((row) => [row.name, interfaceSelected(row, value)] as const),
        [name, checked],
    ])
}
export function isEgress(row: NetworkInterface) {
    return row.egress_ipv4 === true || row.egress_ipv6 === true
}

export type NetworkOverlap = {
    kind: "linked" | "forward" | "ppp" | "tunnel"
    names: string[]
    via: string[]
}

// Follow lower -> upper links, including unselected intermediate devices.
// Siblings on a bridge or separate VLANs do not imply duplicate traffic.
export function networkOverlaps(rows: NetworkInterface[], selected: Set<string>) {
    const warnings: NetworkOverlap[] = []
    if (selected.size < 2) return warnings
    const upper = new Map<string, Set<string>>()
    function link(lower: string, higher: string) {
        if (lower === higher) return
        if (!upper.has(lower)) upper.set(lower, new Set())
        upper.get(lower)!.add(higher)
    }
    for (const row of rows) {
        if (row.master) link(row.name, row.master)
        if (row.parent) link(row.parent, row.name)
    }
    const active = rows.filter((row) => selected.has(row.name) && row.kind !== "loopback")
    const activeNames = new Set(active.map((row) => row.name))
    const linked = new Map<string, string[]>()
    const related = new Set<string>()
    for (const row of active) {
        const queue = [...(upper.get(row.name) ?? [])]
        const seen = new Set([row.name])
        for (const name of queue) {
            if (seen.has(name)) continue
            seen.add(name)
            if (activeNames.has(name)) {
                if (!linked.get(row.name)?.includes(name)) {
                    if (!linked.has(name)) linked.set(name, [])
                    linked.get(name)!.push(row.name)
                    related.add(name)
                    related.add(row.name)
                }
                continue
            }
            queue.push(...(upper.get(name) ?? []))
        }
    }
    for (const [name, lower] of linked) {
        warnings.push({ kind: "linked", names: lower, via: [name] })
    }

    // A bridge is not necessarily a gateway. Only use an explicit route
    // reported by the Agent; two selected devices alone are not enough.
    const up = active.filter((row) => row.state !== "down")
    const available = new Set(up.map((row) => row.name))
    const names = (list: NetworkInterface[]) => list.map((row) => row.name)
    for (const row of up) {
        if (row.kind !== "bridge" || !row.forward_to) continue
        const via = row.forward_to.filter((name) =>
            name !== row.name && available.has(name) &&
            !linked.get(name)?.includes(row.name) && !linked.get(row.name)?.includes(name)
        )
        if (via.length) warnings.push({ kind: "forward", names: [row.name], via })
    }
    const carriers = up.filter((row) =>
        ["physical", "virtual", "bridge", "vlan", "bond"].includes(row.kind),
    )
    const ppp = up.filter((row) => row.kind === "ppp" && !related.has(row.name))
    if (ppp.length && carriers.length) {
        warnings.push({ kind: "ppp", names: names(ppp), via: names(carriers) })
    }
    const tunnels = up.filter(
        (row) => ["tunnel", "wireguard"].includes(row.kind) && !related.has(row.name),
    )
    const uplinks = carriers.filter((row) => row.kind !== "bridge" && isEgress(row))
    if (tunnels.length && uplinks.length) {
        warnings.push({ kind: "tunnel", names: names(tunnels), via: names(uplinks) })
    }
    return warnings
}
