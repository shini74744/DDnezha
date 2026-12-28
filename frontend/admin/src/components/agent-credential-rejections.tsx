import { FetcherMethod, fetcher, swrFetcher } from "@/api/api"
import {
    ActivityBadge,
    ReportHeader,
    ReportPager,
    useReportDialog,
    useReportPage,
} from "@/components/agent-report-filters"
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { ShieldCheck } from "lucide-react"
import { useRef, useState } from "react"
import useSWR, { useSWRConfig } from "swr"

interface Row {
    id: string
    uuid: string
    name: string
    fingerprint: string
    last_ip: string
    first_report_at: number
    last_report_at: number
    report_count: number
    hour_count?: number
    day_count?: number
    source_count?: number
    sources?: { ip: string; hits: number; last_at: number }[]
    online?: boolean
    current_fingerprint?: string
    replaces_key?: boolean
    blocked?: boolean
    binding_version: number
    block_version: number
    existing: boolean
    can_admit: boolean
    reason: string
}
const date = (seconds: number) =>
    seconds ? new Date(seconds * 1000).toLocaleString("zh-CN", { hour12: false }) : "—"
const replacing = (row: Row) => row.replaces_key ?? row.existing
const actionName = (row: Row) => (replacing(row) ? "替换认证密钥" : "登记并放行")

function RejectionCounts({ row }: { row: Row }) {
    // No historical minute bins exist before the upgrade. Don't claim zero
    // when the lifetime counter already proves there was a recent attempt.
    const knownCount = (value: number | undefined, minutes: number) =>
        value === 0 &&
        Math.floor(row.last_report_at / 60) > Math.floor(Date.now() / 60000) - minutes
            ? undefined
            : value
    return (
        <>
            <div className="mt-3 grid grid-cols-3 divide-x rounded-md border bg-muted/30 py-2 text-center text-xs">
                {(
                    [
                        ["近 1 小时", knownCount(row.hour_count, 60)],
                        ["近 24 小时", knownCount(row.day_count, 1440)],
                        ["累计拦截", row.report_count],
                    ] as const
                ).map(([label, count]) => (
                    <div key={label} className="min-w-0 px-1">
                        <p className="text-muted-foreground">{label}</p>
                        <p className="mt-0.5 break-all text-sm font-semibold tabular-nums">
                            {count?.toLocaleString() ?? "—"}
                        </p>
                    </div>
                ))}
            </div>
            {!!row.sources?.length && (
                <details className="mt-2 text-xs">
                    <summary className="cursor-pointer py-1 text-muted-foreground">
                        近 24 小时来源 · {row.source_count} 个
                        {(row.source_count ?? 0) > row.sources.length &&
                            "（显示 8 个，可搜索其他 IP）"}
                    </summary>
                    <div className="mt-1 divide-y rounded-md border px-2">
                        {row.sources.map((src) => (
                            <div
                                key={src.ip}
                                className="flex items-center justify-between gap-2 py-1.5"
                            >
                                <div className="min-w-0">
                                    <p className="break-all font-mono">{src.ip || "未知来源"}</p>
                                    <p className="text-muted-foreground">{date(src.last_at)}</p>
                                </div>
                                <span className="shrink-0 tabular-nums">
                                    {src.hits.toLocaleString()} 次
                                </span>
                            </div>
                        ))}
                    </div>
                </details>
            )}
        </>
    )
}
export function AgentCredentialRejections({ filters = "" }: { filters?: string }) {
    const { selected, open, show, close, restoreFocus } = useReportDialog<Row>()
    const [page, setPage] = useReportPage(filters),
        [pending, setPending] = useState(false),
        [error, setError] = useState("")
    const busy = useRef(false),
        size = 20,
        { mutate: mutateAll } = useSWRConfig()
    const {
        data,
        error: loadError,
        isValidating,
        mutate,
    } = useSWR<{ value: Row[]; pagination: { total: number } }>(
        `/api/v1/waf/credentials?offset=${page * size}&limit=${size}${filters}`,
        swrFetcher,
        { refreshInterval: 15000 },
    )
    const rows = data?.value ?? [],
        total = data?.pagination?.total ?? 0
    async function admit() {
        if (!open || !selected || busy.current) return
        busy.current = true
        setPending(true)
        setError("")
        try {
            await fetcher(FetcherMethod.POST, "/api/v1/waf/credentials/admit", {
                report_id: selected.id,
                binding_version: selected.binding_version,
                block_version: selected.block_version,
            })
            close()
            if (rows.length === 1 && rows[0].id === selected.id && page > 0) setPage(page - 1)
            void mutateAll(
                (key) =>
                    typeof key === "string" &&
                    ["/api/v1/server", "/api/v1/waf/", "/api/v1/agent-credentials/"].some(
                        (prefix) => key.startsWith(prefix),
                    ),
            ).catch(() => undefined)
        } catch (e) {
            setError(e instanceof Error ? e.message : "放行失败，请刷新后重试")
        } finally {
            busy.current = false
            setPending(false)
        }
    }
    return (
        <section className="min-w-0 space-y-3">
            <ReportHeader
                title="认证拦截记录"
                total={data ? total : undefined}
                refresh={() => void mutate()}
                loading={isValidating}
                disabled={pending}
            />
            {loadError && (
                <p role="alert" className="text-sm text-destructive">
                    {data ? "刷新失败，显示上次加载的记录。" : "加载失败，请重试。"}
                </p>
            )}
            {rows.length > 0 && (
                <p className="text-xs text-muted-foreground">
                    分时与来源按分钟汇总，仅包含更新后记录的数据。累计次数保留历史。
                </p>
            )}
            <div className={rows.length === 1 ? "min-w-0" : "grid min-w-0 gap-3 lg:grid-cols-2"}>
                {rows.map((row) => (
                    <article
                        key={row.id}
                        className="flex min-w-0 flex-col rounded-md border p-3 text-sm sm:p-4"
                    >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <strong className="min-w-0 break-all">
                                {row.name || "未登记节点"}
                            </strong>
                            <ActivityBadge at={row.last_report_at} />
                        </div>
                        <p className="mt-2 break-all font-mono text-xs text-muted-foreground">
                            UUID：{row.uuid || "未提供有效 UUID"}
                        </p>
                        <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                            密钥指纹：{row.fingerprint}
                        </p>
                        <div
                            className={
                                rows.length === 1
                                    ? "mb-3 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6"
                                    : "mb-3"
                            }
                        >
                            <div className="min-w-0">
                                <RejectionCounts row={row} />
                            </div>
                            <dl className="mt-3 min-w-0 space-y-1.5 text-xs">
                                {[
                                    ["最近来源 IP", row.last_ip || "未知"],
                                    ["首次拦截", date(row.first_report_at)],
                                    ["最近拦截", date(row.last_report_at)],
                                ].map(([label, value]) => (
                                    <div key={label} className="flex justify-between gap-3">
                                        <dt className="shrink-0 text-muted-foreground">{label}</dt>
                                        <dd className="min-w-0 break-all text-right">{value}</dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                            <p className="min-w-0 flex-auto basis-40 text-xs text-muted-foreground">
                                {row.reason}
                            </p>
                            {row.can_admit && (
                                <Button
                                    variant="outline"
                                    className={
                                        replacing(row)
                                            ? "border-red-500/40 text-red-700 hover:text-red-800 dark:text-red-300 dark:hover:text-red-200"
                                            : ""
                                    }
                                    size="sm"
                                    disabled={pending}
                                    aria-haspopup="dialog"
                                    onClick={(e) => {
                                        show(row, e.currentTarget)
                                        setError("")
                                    }}
                                >
                                    <ShieldCheck className="mr-1 size-4" />
                                    {actionName(row)}
                                </Button>
                            )}
                        </div>
                    </article>
                ))}
            </div>
            {!data && !loadError ? (
                <p className="py-6 text-center text-sm text-muted-foreground">加载中…</p>
            ) : (
                !loadError &&
                !rows.length && (
                    <p className="rounded-md border py-8 text-center text-sm text-muted-foreground">
                        {filters ? "没有匹配的认证拦截记录" : "暂无认证拦截记录"}
                    </p>
                )
            )}
            <ReportPager
                page={page}
                setPage={setPage}
                total={data ? total : undefined}
                disabled={pending}
            />
            <AlertDialog
                open={open}
                onOpenChange={(next) => {
                    if (!next && !busy.current) close()
                }}
            >
                <AlertDialogContent
                    onCloseAutoFocus={restoreFocus}
                    tone={selected && replacing(selected) ? "danger" : "confirm"}
                    className="max-h-[85dvh] w-[calc(100vw_-_2rem)] max-w-md overflow-y-auto rounded-lg p-4 sm:p-6"
                >
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            确认{selected && actionName(selected)}？
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {selected && replacing(selected)
                                ? "原密钥将失效。"
                                : "将登记这组 UUID 和密钥，允许该节点连接。"}
                            {selected?.existing && "现有连接会断开，Agent 需要使用此配对重连。"}
                            {selected?.blocked && "同时解除此 UUID 的封禁。"}
                            {selected && !selected.existing && "将在服务器列表中新建节点。"}
                            请确认来源是你信任的服务器。
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="space-y-2 rounded-md border p-3 text-xs">
                        <p className="break-all font-medium">
                            {selected?.name || "未登记节点"} ·{" "}
                            {selected?.existing
                                ? selected.online == null
                                    ? "状态未知"
                                    : selected.online
                                      ? "在线"
                                      : "离线"
                                : "未登记"}
                        </p>
                        <p className="break-all">UUID：{selected?.uuid}</p>
                        {selected?.current_fingerprint && (
                            <p>当前密钥指纹：{selected.current_fingerprint}</p>
                        )}
                        <p className="break-all">待登记密钥指纹：{selected?.fingerprint}</p>
                        <p className="break-all">最近来源 IP：{selected?.last_ip || "未知"}</p>
                    </div>
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    <AlertDialogFooter className="gap-2">
                        <Button
                            variant="outline"
                            disabled={pending}
                            onClick={close}
                        >
                            取消
                        </Button>
                        <Button
                            variant={selected && replacing(selected) ? "destructive" : "default"}
                            disabled={pending}
                            onClick={() => void admit()}
                        >
                            {pending ? "正在处理…" : selected && "确认" + actionName(selected)}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </section>
    )
}
