import { swrFetcher } from "@/api/api"
import {
    ReportFilter,
    ReportHeader,
    ReportPager,
    ReportToolbar,
    reportFilters,
    useReportPage,
} from "@/components/agent-report-filters"
import { useDeletedServerRecordDelete } from "@/components/deleted-server-record-delete"
import { Button } from "@/components/ui/button"
import { useUUIDRelease } from "@/components/uuid-release"
import { Archive, ShieldAlert } from "lucide-react"
import { useState } from "react"
import useSWR, { useSWRConfig } from "swr"

interface DeletedServer {
    cleanup_state?: string
    cleanup_message?: string
    cleanup_revision?: number
    uuid: string
    name: string
    original_id: number
    created_at: string
    deleted_by_id: number
    deleted_by_name: string
    report_count: number
    block_version: number
    released_at: number
    released_by_name: string
    last_report_at: number
    last_ip?: string
}
const cleanupOptions: Record<string, string> = {
    "": "全部卸载状态",
    offline: "离线未卸载",
    unsupported: "需手动卸载",
    online_running: "尝试卸载中",
    started: "已启动待确认",
    failed: "卸载异常",
    other: "其他或未确认",
}
const recent = (row: DeletedServer) =>
    !row.released_at && row.last_report_at >= Math.floor(Date.now() / 1000) - 120
type Review = { onReview: (uuid: string) => void }
export function DeletedServers({ onReview }: Review) {
    const [q, setQ] = useState("")
    const [order, setOrder] = useState("")
    const [cleanup, setCleanup] = useState("")
    const [reconnect, setReconnect] = useState("")
    const filters = reportFilters({ q, order, cleanup, reconnect })
    return (
        <section className="min-w-0 space-y-3">
            <ReportToolbar
                placeholder="名称、UUID、最近 IP 或原 ID"
                onSearch={setQ}
                filtered={!!filters}
                reset={() => {
                    setOrder("")
                    setCleanup("")
                    setReconnect("")
                }}
            >
                <ReportFilter
                    label="重连状态"
                    value={reconnect}
                    onChange={setReconnect}
                    options={{
                        "": "全部重连状态",
                        recent: "近 2 分钟重连",
                        attempted: "曾尝试重连",
                        none: "未重连",
                        released: "UUID 已放行",
                    }}
                />
                <ReportFilter
                    label="卸载状态"
                    value={cleanup}
                    onChange={setCleanup}
                    options={cleanupOptions}
                />
                <ReportFilter
                    label="删除时间排序"
                    value={order}
                    onChange={setOrder}
                    options={{ "": "最近删除优先", oldest: "最早删除优先" }}
                />
            </ReportToolbar>
            <p className="text-xs leading-relaxed text-muted-foreground">
                清理记录不解除 UUID 封禁。卸载命令已启动时，仍需在节点上确认结果。
            </p>
            <DeletedServerList filters={filters} onReview={onReview} />
        </section>
    )
}
function DeletedServerList({ filters, onReview }: Review & { filters: string }) {
    const [page, setPage] = useReportPage(filters)
    const { releaseButton, releaseDialog } = useUUIDRelease()
    const { mutate: refresh } = useSWRConfig()
    const { data, error, isLoading, isValidating, mutate } = useSWR<{
        value: DeletedServer[]
        pagination: { total: number }
    }>(`/api/v1/waf/deleted-servers?offset=${page * 20}&limit=20${filters}`, swrFetcher, {
        refreshInterval: 5000,
    })
    const rows = data?.value ?? [],
        total = data?.pagination.total ?? 0
    const { deleteButton, deleteDialog } = useDeletedServerRecordDelete((uuid) => {
        void mutate(
            (current) =>
                current?.value?.some((row) => row.uuid === uuid)
                    ? {
                          ...current,
                          value: current.value.filter((row) => row.uuid !== uuid),
                          pagination: { total: Math.max(0, current.pagination.total - 1) },
                      }
                    : current,
            { revalidate: false },
        )
        if (rows.length === 1 && rows[0].uuid === uuid && page > 0) setPage(page - 1)
        void refresh(
            (key) =>
                typeof key === "string" &&
                [
                    "/api/v1/waf/deleted-servers",
                    "/api/v1/waf/uuid-blacklist",
                    "/api/v1/waf/unknown-reports",
                    "/api/v1/server/operations",
                ].some((prefix) => key.startsWith(prefix)),
        ).catch(() => undefined)
    })
    return (
        <section className="min-w-0 space-y-3">
            <ReportHeader
                title="删除记录"
                total={data ? total : undefined}
                refresh={() => void mutate()}
                loading={isValidating}
            />
            {error && (
                <p role="alert" className="py-6 text-sm text-destructive">
                    {data ? "刷新失败，显示上次加载的记录。" : "加载已删除服务器失败，请重试。"}
                </p>
            )}
            {error && !rows.length ? null : isLoading ? (
                <p className="py-6 text-center text-sm">加载中…</p>
            ) : rows.length === 0 ? (
                <div className="rounded-md border py-10 text-center text-sm text-muted-foreground">
                    <Archive className="mx-auto mb-2 size-6" />
                    {filters ? "没有匹配的已删除服务器" : "暂无已删除服务器"}
                </div>
            ) : (
                <div
                    className={rows.length === 1 ? "min-w-0" : "grid min-w-0 gap-3 lg:grid-cols-2"}
                >
                    {rows.map((row) => (
                        <article
                            key={row.uuid}
                            className={
                                "flex min-w-0 flex-col rounded-md border p-3 text-sm sm:p-4 " +
                                (row.cleanup_state === "attention" && !row.released_at
                                    ? "border-red-500 bg-red-500/5"
                                    : recent(row)
                                      ? "border-amber-500/60 bg-amber-500/5"
                                      : "")
                            }
                        >
                            <div className="flex items-start justify-between gap-3">
                                <strong className="min-w-0 break-all">
                                    {row.name || "历史删除节点"}
                                    <span className="mt-0.5 block whitespace-nowrap text-xs font-normal text-muted-foreground sm:ml-2 sm:inline">
                                        {row.original_id
                                            ? "原 ID #" + row.original_id
                                            : "原 ID 未记录"}
                                    </span>
                                </strong>
                                <div className="flex shrink-0 items-center gap-1">
                                    <span className="rounded border px-1.5 py-0.5 text-xs">
                                        {row.released_at ? "已删除 · 已放行" : "已删除"}
                                    </span>
                                    {deleteButton(row)}
                                </div>
                            </div>
                            <p className="my-2 break-all font-mono text-xs text-muted-foreground">
                                UUID：{row.uuid}
                            </p>
                            <div
                                className={
                                    rows.length === 1 && row.report_count > 0 && !row.released_at
                                        ? "mb-3 lg:grid lg:grid-cols-2 lg:items-center lg:gap-6"
                                        : "mb-3"
                                }
                            >
                                <dl className="min-w-0 space-y-1.5 text-xs">
                                    <div className="flex flex-wrap justify-between gap-2">
                                        <dt className="text-muted-foreground">删除时间</dt>
                                        <dd>
                                            {new Date(row.created_at).toLocaleString("zh-CN", {
                                                hour12: false,
                                            })}
                                        </dd>
                                    </div>
                                    <div className="flex flex-wrap justify-between gap-2">
                                        <dt className="text-muted-foreground">操作人</dt>
                                        <dd className="break-all">
                                            {row.deleted_by_name || "历史记录，未记录操作人"}
                                            {row.deleted_by_id
                                                ? " (#" + row.deleted_by_id + ")"
                                                : ""}
                                        </dd>
                                    </div>
                                    <div className="flex flex-wrap justify-between gap-2">
                                        <dt className="text-muted-foreground">删除后重连</dt>
                                        <dd>
                                            {row.report_count
                                                ? row.report_count +
                                                  (row.released_at
                                                      ? " 次 · 放行前已拦截"
                                                      : " 次 · 已拒绝连接")
                                                : "未记录到重连"}
                                        </dd>
                                    </div>

                                    <div className="flex flex-wrap justify-between gap-2">
                                        <dt className="text-muted-foreground">
                                            {row.released_at ? "放行时间" : "认证状态"}
                                        </dt>
                                        <dd className="min-w-0 break-all text-right">
                                            {row.released_at ? (
                                                <>
                                                    {new Date(
                                                        row.released_at * 1000,
                                                    ).toLocaleString("zh-CN", {
                                                        hour12: false,
                                                    })}{" "}
                                                    · {row.released_by_name || "管理员"}
                                                </>
                                            ) : (
                                                "UUID 已拉黑"
                                            )}
                                        </dd>
                                    </div>
                                </dl>
                                <div className="min-w-0">
                                    {row.report_count > 0 && !row.released_at && (
                                        <div
                                            className={
                                                "mt-2 flex items-start gap-1.5 rounded-md px-2 py-1.5 text-xs " +
                                                (recent(row)
                                                    ? "bg-amber-500/10 text-amber-800 dark:text-amber-200"
                                                    : "bg-muted/40 text-muted-foreground")
                                            }
                                        >
                                            <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
                                            <span>
                                                <strong>
                                                    {recent(row)
                                                        ? "近 2 分钟有重连尝试"
                                                        : "曾尝试重连"}
                                                </strong>
                                                <span className="ml-1">· 连接已拦截</span>
                                                <span className="mt-0.5 block opacity-80">
                                                    最近尝试：
                                                    {row.last_report_at
                                                        ? new Date(
                                                              row.last_report_at * 1000,
                                                          ).toLocaleString("zh-CN", {
                                                              hour12: false,
                                                          })
                                                        : "未记录"}{" "}
                                                    {row.last_ip && (
                                                        <span className="mt-0.5 block break-all">
                                                            最近来源 IP：{row.last_ip}
                                                        </span>
                                                    )}
                                                </span>
                                            </span>
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                                <div className="min-w-0 flex-1 basis-40 break-words text-xs">
                                    <span className="font-medium">
                                        {cleanupOptions[row.cleanup_state || "other"] ||
                                            "结果未确认"}
                                    </span>
                                    {row.cleanup_message && (
                                        <p className="mt-1 text-muted-foreground">
                                            {row.cleanup_message.replace(/；UUID 仍被拉黑$/, "")}
                                        </p>
                                    )}
                                </div>
                                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto [&>button]:h-9 [&>button]:flex-1 [&>button]:px-2 [&>button]:text-xs sm:[&>button]:flex-auto">
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => onReview(row.uuid)}
                                    >
                                        查看认证记录
                                    </Button>
                                    {releaseButton(row)}
                                </div>
                            </div>
                        </article>
                    ))}
                </div>
            )}
            <ReportPager page={page} setPage={setPage} total={data ? total : undefined} />
            {deleteDialog}
            {releaseDialog}
        </section>
    )
}
