import { EgressBadge, NetworkOverlapHint } from "@/components/network-interface-hints"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
    NICSelection,
    NetworkInventory,
    interfaceKindLabel,
    interfaceRows,
    interfaceSelected,
    isAutomaticSelection,
    isEgress,
    toggleInterface,
} from "@/lib/network-interfaces"
import { useId, useState } from "react"

export function NetworkInterfacePicker({
    inventory,
    value,
    onChange,
}: {
    inventory?: NetworkInventory
    value: NICSelection
    onChange: (selection: NICSelection) => void
}) {
    const id = useId()
    const [manualName, setManualName] = useState("")
    const [error, setError] = useState("")
    const rows = interfaceRows(inventory, value)
    const automatic = isAutomaticSelection(value)
    const selected = rows.filter((row) => interfaceSelected(row, value))
    const selectedCount = selected.length
    const detected = inventory?.available === true
    const publicOnly = detected && inventory.default_policy === "public_device"
    const hasEgress = detected && rows.some(isEgress)
    const splitRoutes = (["egress_ipv4", "egress_ipv6"] as const).some(
        (key) => rows.filter((row) => row[key]).length > 1,
    )

    function add() {
        const name = manualName.trim()
        if (
            !name ||
            name.length > 256 ||
            [...name].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
        ) {
            setError("请输入有效的网卡名称")
            return
        }
        if (rows.some((row) => row.name === name)) {
            setError("此网卡已在列表中")
            return
        }
        onChange(toggleInterface(rows, value, name, true))
        setManualName("")
        setError("")
    }

    return (
        <details className="min-w-0 rounded-md border border-input p-3" data-monitor-nic-picker>
            <summary className="cursor-pointer break-words text-sm">
                选择监控网卡 · {automatic ? "默认" : "已选择 " + selectedCount + " 个网卡"}
                {publicOnly && !rows.some((row) => !row.missing && interfaceSelected(row, value)) && (
                    <span className="ml-2 inline-block text-xs text-red-700 dark:text-red-300">暂无网卡参与统计</span>
                )}
            </summary>
            <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                    <p className="min-w-0 text-xs leading-5 text-muted-foreground">
                        {publicOnly
                            ? "默认统计直绑公网 IPv4 或 IPv6 的物理网卡和 VPS 主网卡。其他网卡可手动勾选，提交后生效。"
                            : detected
                              ? "提交后生效，默认按当前 Agent 的规则筛选。"
                            : inventory
                              ? "暂时无法读取网卡列表，现有设置保留。可手动添加网卡名称。"
                              : "当前 Agent 暂不支持网卡识别，现有设置保留。可手动添加网卡名称，升级后自动显示列表。"}
                    </p>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-9 shrink-0 [@media(pointer:coarse)]:min-h-11"
                        disabled={automatic}
                        onClick={() => onChange(null)}
                    >
                        恢复默认
                    </Button>
                </div>
                {publicOnly && automatic && selectedCount === 0 && (
                    <p role="status" className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-800 dark:text-amber-300">
                        未识别到直绑公网 IP 的主网卡，当前不统计流量。请手动勾选需要统计的网卡。
                    </p>
                )}
                {detected && !automatic && selectedCount === 0 && (
                    <p role="status" className="text-xs leading-5 text-amber-800 dark:text-amber-300">
                        已取消全部监控网卡。需要统计流量时，请勾选网卡或恢复默认。
                    </p>
                )}
                {hasEgress && (
                    <p className="text-xs leading-5 text-muted-foreground">
                        {splitRoutes
                            ? "检测到多个公网出口，实际出口随目标和路由策略而变。"
                            : "公网出口按系统路由推断，不影响勾选。"}
                    </p>
                )}
                {rows.length > 0 ? (
                    <div
                        className="max-h-64 overflow-y-auto overscroll-contain rounded-md border divide-y"
                        data-nic-list
                    >
                        {rows.map((row, index) => (
                            <label
                                key={row.name}
                                htmlFor={id + "-" + index}
                                className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/50"
                            >
                                <Checkbox
                                    id={id + "-" + index}
                                    aria-label={"统计 " + row.name}
                                    checked={interfaceSelected(row, value)}
                                    onCheckedChange={(checked) =>
                                        onChange(
                                            toggleInterface(
                                                rows,
                                                value,
                                                row.name,
                                                checked === true,
                                            ),
                                        )
                                    }
                                />
                                <span className="min-w-0 flex-1">
                                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                        <bdi className="break-all text-sm font-medium">{row.name}</bdi>
                                        <EgressBadge row={row} />
                                    </span>
                                    <span className="flex flex-wrap gap-x-2 text-xs leading-5 text-muted-foreground">
                                        <span>{interfaceKindLabel(row.kind) ?? "网络接口"}</span>
                                        {row.missing ? (
                                            <span>{detected ? "当前未检测到" : "已配置"}</span>
                                        ) : (
                                            <span>
                                                {row.state === "up"
                                                    ? "已启用"
                                                    : row.state === "down"
                                                      ? "未连接或未启用"
                                                      : "状态未知"}
                                            </span>
                                        )}
                                        {!!row.speed_mbps && (
                                            <span>
                                                {row.speed_mbps >= 1000
                                                    ? "链路 " + row.speed_mbps / 1000 + " Gbps"
                                                    : "链路 " + row.speed_mbps + " Mbps"}
                                            </span>
                                        )}
                                    </span>
                                </span>
                            </label>
                        ))}
                    </div>
                ) : detected ? (
                    <p className="py-2 text-sm text-muted-foreground">
                        未检测到可用网卡，当前设置不变。
                    </p>
                ) : null}
                {!automatic && selectedCount === 0 && (
                    <p role="status" className="text-xs leading-5 text-muted-foreground">
                        未选择网卡，提交后将停止网络统计。恢复默认可重新启用默认统计。
                    </p>
                )}
                <NetworkOverlapHint
                    rows={rows}
                    selected={new Set(selected.filter((row) => !row.missing).map((row) => row.name))}
                />
                {!detected && (
                    <div className="space-y-1">
                        <div className="flex min-w-0 gap-2">
                            <Input
                                aria-label="网卡名称"
                                placeholder="例如 eth0"
                                value={manualName}
                                className="min-w-0 flex-1 [@media(pointer:coarse)]:min-h-11"
                                onChange={(event) => {
                                    setManualName(event.target.value)
                                    setError("")
                                }}
                                onKeyDown={(event) => {
                                    if (event.key === "Enter") {
                                        event.preventDefault()
                                        add()
                                    }
                                }}
                            />
                            <Button
                                type="button"
                                variant="outline"
                                onClick={add}
                                className="shrink-0 [@media(pointer:coarse)]:min-h-11"
                            >
                                添加
                            </Button>
                        </div>
                        {error && (
                            <p role="alert" className="text-xs text-destructive">
                                {error}
                            </p>
                        )}
                    </div>
                )}
            </div>
        </details>
    )
}
