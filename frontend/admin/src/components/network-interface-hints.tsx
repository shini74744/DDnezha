import { Globe2, TriangleAlert } from "lucide-react"
import { isEgress, networkOverlaps, type NetworkInterface } from "@/lib/network-interfaces"

export function EgressBadge({ row }: { row: NetworkInterface }) {
    if (!isEgress(row)) return null
    const family = row.egress_ipv4 && row.egress_ipv6 ? "IPv4 / IPv6" : row.egress_ipv4 ? "IPv4" : "IPv6"
    return (
        <span
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-sky-600/25 bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium leading-4 text-sky-800 dark:border-sky-300/25 dark:bg-sky-950/80 dark:text-sky-200"
            title="根据系统路由推断，实际出口可能因目标地址或策略而异"
        >
            <Globe2 aria-hidden="true" className="size-3" />
            公网出口 · {family}
        </span>
    )
}

const relations = {
    linked: " 的上层接口是 ",
    forward: " 的转发流量可能经过 ",
    ppp: " 可能通过以下网卡拨号：",
    tunnel: " 的隧道流量可能经过 ",
}

export function NetworkOverlapHint({
    rows,
    selected,
    home = false,
}: {
    rows: NetworkInterface[]
    selected: Set<string>
    home?: boolean
}) {
    const warnings = networkOverlaps(rows, selected)
    if (!warnings.length) return null
    const lines = warnings.map(({ kind, names, via }) => (
        <li className="[overflow-wrap:anywhere]" key={JSON.stringify([kind, names[0], via[0]])}>
            <bdi className="font-semibold">{names.join("、")}</bdi>
            {relations[kind]}
            <bdi className="font-semibold">{via.join("、")}</bdi>
            。
        </li>
    ))
    return (
        <div
            role="status"
            className="flex gap-2 rounded-md border border-amber-500/30 bg-amber-50/95 px-3 py-2 text-xs leading-5 text-amber-950 dark:bg-amber-950/70 dark:text-amber-100"
        >
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0">
                <p className="font-semibold">{home ? "首页合计可能包含重复流量" : "同一流量可能重复计数"}</p>
                <ul className="max-h-32 overflow-y-auto">{lines.slice(0, 2)}</ul>
                {lines.length > 2 && (
                    <details>
                        <summary className="cursor-pointer font-medium">其他 {lines.length - 2} 组</summary>
                        <ul>{lines.slice(2)}</ul>
                    </details>
                )}
                <p>只统计公网流量时，建议仅选出口。</p>
            </div>
        </div>
    )
}
