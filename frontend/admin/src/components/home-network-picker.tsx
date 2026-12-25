import { EgressBadge, NetworkOverlapHint } from "@/components/network-interface-hints"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import type { useHomeNetworkDraft } from "@/hooks/use-home-network-draft"
import { interfaceKindLabel } from "@/lib/network-interfaces"
import { Check } from "lucide-react"

export function HomeNetworkPicker({ draft }: { draft: ReturnType<typeof useHomeNetworkDraft> }) {
    const { rows, ready, error, retry, selected, saved, select, changed, needsChoice } = draft
    const devices = new Map(rows.map((row) => [row.name, row]))
    const names = [...new Set([...devices.keys(), ...selected, ...saved])]
    const all = ready && !needsChoice && selected.length === 0
    const displayed = new Set(
        rows
            .filter((row) => row.monitored && (all || selected.includes(row.name)))
            .map((row) => row.name),
    )
    const summary = error
        ? "读取失败"
        : !ready
          ? "读取中"
          : needsChoice
            ? "请重新选择"
            : all
              ? "全部"
              : selected.length + " 个"

    return (
        <details className="min-w-0 rounded-md border border-input p-3 text-sm">
            <summary className="cursor-pointer break-words">
                首页显示网卡 · {summary}
                {changed && (
                    <span className="ml-2 inline-block whitespace-nowrap text-xs font-medium text-amber-800 dark:text-amber-300">
                        待提交
                    </span>
                )}
            </summary>
            {error ? (
                <Button type="button" className="mt-3" variant="outline" size="sm" onClick={retry}>
                    暂时无法读取首页设置，重试
                </Button>
            ) : (
                ready && (
                    <div className="mt-3 min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                type="button"
                                size="sm"
                                variant={all ? "default" : "outline"}
                                className="shrink-0 [@media(pointer:coarse)]:min-h-11"
                                aria-pressed={all}
                                onClick={() => select([])}
                            >
                                {all && <Check className="mr-1 size-4" aria-hidden />}全部
                            </Button>
                            <p className="min-w-0 flex-1 text-xs leading-5 text-muted-foreground">
                                {all
                                    ? "默认显示全部监控网卡。勾选后只显示所选网卡。"
                                    : "首页速率、累计和周期流量按所选网卡合计。"}
                            </p>
                        </div>
                        {names.length ? (
                            <div className="max-h-48 overflow-y-auto overscroll-contain rounded-md border divide-y">
                                {names.map((name) => {
                                    const row = devices.get(name)
                                    const checked = selected.includes(name)
                                    const disabled = !checked && !row?.monitored
                                    return (
                                        <label
                                            key={name}
                                            className={`flex min-h-11 items-center gap-3 px-3 py-2 ${disabled ? "cursor-not-allowed text-muted-foreground" : "cursor-pointer hover:bg-muted/50"}`}
                                        >
                                            <Checkbox
                                                aria-label={"首页统计 " + name}
                                                checked={checked}
                                                disabled={disabled}
                                                onCheckedChange={(value) =>
                                                    select(
                                                        value === true
                                                            ? [...selected, name]
                                                            : selected.filter((n) => n !== name),
                                                    )
                                                }
                                            />
                                            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                                                <bdi className="min-w-0 break-all font-medium">
                                                    {name}
                                                </bdi>
                                                {row && (
                                                    <span className="text-xs leading-5 text-muted-foreground">
                                                        {interfaceKindLabel(row.kind) ?? "类型未知"}
                                                    </span>
                                                )}
                                                {row && <EgressBadge row={row} />}
                                                {!row ? (
                                                    <small className="text-muted-foreground">
                                                        暂未检测到
                                                    </small>
                                                ) : !row.monitored ? (
                                                    <small className="text-muted-foreground">
                                                        未启用监控
                                                    </small>
                                                ) : null}
                                            </span>
                                        </label>
                                    )
                                })}
                            </div>
                        ) : (
                            <p className="text-xs text-muted-foreground">
                                暂无可选择的网卡，请检查 Agent 版本和连接。
                            </p>
                        )}
                        {selected.some((name) => !devices.get(name)?.monitored) && (
                            <p className="text-xs text-muted-foreground">
                                部分所选网卡暂未上报，首页将保留选择并等待数据。
                            </p>
                        )}
                        {displayed.size > 1 && (
                            <NetworkOverlapHint home rows={rows} selected={displayed} />
                        )}
                        <p className="text-xs leading-5 text-muted-foreground">
                            点击底部「提交」保存两项设置。
                        </p>
                    </div>
                )
            )}
        </details>
    )
}
