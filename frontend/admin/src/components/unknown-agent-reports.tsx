import { swrFetcher } from "@/api/api"
import { AgentCredentialRejections } from "@/components/agent-credential-rejections"
import {
    ActivityBadge,
    ReportFilter,
    ReportHeader,
    ReportPager,
    ReportToolbar,
    reportFilters,
    useReportPage,
} from "@/components/agent-report-filters"
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table"
import { useUUIDRelease } from "@/components/uuid-release"
import { ShieldBan } from "lucide-react"
import { useState } from "react"
import useSWR from "swr"

interface UnknownReport {
    uuid: string
    kind: "deleted" | "unregistered" | "registered" | "conflict" | "uuid_missing" | "uuid_invalid"
    previous_ip?: string
    previous_peer?: string
    last_peer?: string
    name: string
    last_ip: string
    created_at: string
    first_report_at: number
    last_report_at: number
    report_count: number
    released_at: number
    block_version: number
}
interface UnknownReportPage {
    value: UnknownReport[]
    pagination: { total: number; offset: number; limit: number }
}
const date = (value: number | string) =>
    value
        ? new Date(typeof value === "number" ? value * 1000 : value).toLocaleString("zh-CN", {
              hour12: false,
          })
        : "—"

const labels = {
    deleted: "已删除节点重连",
    unregistered: "未登记 UUID 认证失败",
    registered: "已有 UUID 认证失败",
    conflict: "疑似 UUID 冲突",
    uuid_missing: "UUID 缺失",
    uuid_invalid: "UUID 格式不合法",
}
const reportKey = (row: UnknownReport) =>
    JSON.stringify([row.kind, row.uuid, row.uuid ? "" : row.last_ip])
const reportUUID = (row: UnknownReport) =>
    row.uuid || (row.kind === "uuid_missing" ? "UUID：未提供" : "UUID：格式不合法（原文不保存）")
const reportName = (row: UnknownReport) =>
    row.name ||
    (row.kind === "uuid_missing" || row.kind === "uuid_invalid"
        ? "未识别节点"
        : row.kind === "unregistered"
          ? "未登记节点"
          : row.kind === "deleted"
            ? "已删除节点"
            : "已有节点")
const reportStatus = (row: UnknownReport) =>
    row.kind === "conflict"
        ? "待核查 · 未自动封禁"
        : row.kind === "deleted"
          ? row.released_at
              ? "UUID 已放行"
              : "UUID 已拉黑"
          : "认证已拒绝"
function ReportSource({ row }: { row: UnknownReport }) {
    return (
        <div className="min-w-0 break-all font-mono text-xs">
            {row.kind === "conflict" ? (
                <>
                    <p>旧连接：{row.previous_ip || "未知"}</p>
                    <p>新连接：{row.last_ip || "未知"}</p>
                    <details className="mt-1 text-muted-foreground">
                        <summary className="cursor-pointer font-sans">连接端点</summary>
                        <p>{row.previous_peer || "—"}</p>
                        <p>{row.last_peer || "—"}</p>
                    </details>
                </>
            ) : (
                row.last_ip || "未知"
            )}
        </div>
    )
}

export function UnknownAgentReports({ initial = "" }: { initial?: string }) {
    const [q, setQ] = useState(initial)
    const [activity, setActivity] = useState("")
    const filters = reportFilters({ q, activity })
    return (
        <section className="min-w-0 space-y-3">
            <ReportToolbar
                initial={initial}
                placeholder="名称、UUID、IP 或密钥指纹"
                onSearch={setQ}
                filtered={!!filters}
                reset={() => setActivity("")}
            >
                <ReportFilter
                    label="最近活动"
                    value={activity}
                    onChange={setActivity}
                    options={{
                        "": "全部时间",
                        active: "近 2 分钟",
                        recent: "2 分钟至 24 小时",
                        history: "24 小时以前",
                    }}
                />
            </ReportToolbar>
            <p className="text-xs leading-relaxed text-muted-foreground">
                同一次连接可能出现在两组记录中，次数不叠加。来源信息未经验证，疑似冲突仅供核查。
            </p>
            <AgentCredentialRejections filters={filters} />
            <ConnectionReports filters={filters} />
        </section>
    )
}

function ConnectionReports({ filters }: { filters: string }) {
    const [page, setPage] = useReportPage(filters)
    const { releaseButton, releaseDialog } = useUUIDRelease()
    const size = 20
    const { data, error, isLoading, isValidating, mutate } = useSWR<UnknownReportPage>(
        `/api/v1/waf/unknown-reports?offset=${page * size}&limit=${size}${filters}`,
        swrFetcher,
        { refreshInterval: 15000 },
    )
    const rows = data?.value ?? []
    const total = data?.pagination.total ?? 0
    return (
        <section className="min-w-0 space-y-3 border-t pt-4">
            <ReportHeader
                title="连接异常记录"
                total={data ? total : undefined}
                refresh={() => void mutate()}
                loading={isValidating}
            />
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {data ? "刷新失败，显示上次加载的记录。" : "加载认证记录失败，请重试。"}
                </p>
            )}
            {error && !rows.length ? null : isLoading ? (
                <p className="py-8 text-center text-sm text-muted-foreground">加载中…</p>
            ) : rows.length === 0 ? (
                <div className="rounded-md border py-10 text-center text-sm text-muted-foreground">
                    <ShieldBan className="mx-auto mb-2 size-6" />
                    {filters ? "没有匹配的连接异常记录" : "暂无认证异常记录"}
                    {!filters && (
                        <p className="mt-1 text-xs text-muted-foreground">
                            已删除但尚未重连的节点，请查看“已删除服务器”。
                        </p>
                    )}
                </div>
            ) : (
                <>
                    <div className="hidden overflow-x-auto rounded-md border md:block">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    {[
                                        "节点 / UUID",
                                        "类型",
                                        "最近来源 IP",
                                        "累计次数",
                                        "首次记录",
                                        "最近记录",
                                        "处理",
                                    ].map((label) => (
                                        <TableHead key={label} className="whitespace-nowrap">
                                            {label}
                                        </TableHead>
                                    ))}
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {rows.map((row) => (
                                    <TableRow
                                        key={reportKey(row)}
                                        className={
                                            row.kind === "conflict" ? "bg-amber-500/10" : undefined
                                        }
                                    >
                                        <TableCell>
                                            <p>{reportName(row)}</p>
                                            <p className="mt-1 font-mono text-xs text-muted-foreground">
                                                {reportUUID(row)}
                                            </p>
                                        </TableCell>
                                        <TableCell className="max-w-40 text-xs">
                                            {labels[row.kind]}
                                        </TableCell>
                                        <TableCell className="font-mono text-xs">
                                            <ReportSource row={row} />
                                        </TableCell>
                                        <TableCell>{row.report_count}</TableCell>
                                        <TableCell className="text-xs">
                                            {date(row.first_report_at)}
                                        </TableCell>
                                        <TableCell className="text-xs">
                                            {date(row.last_report_at)}
                                            <div className="mt-1">
                                                <ActivityBadge at={row.last_report_at} />
                                            </div>
                                        </TableCell>
                                        <TableCell>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="whitespace-nowrap rounded border px-2 py-1 text-xs">
                                                    {reportStatus(row)}
                                                </span>
                                                {row.kind === "deleted" && releaseButton(row)}
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                    <div className="space-y-2 md:hidden">
                        {rows.map((row) => (
                            <article
                                key={reportKey(row)}
                                className={
                                    "min-w-0 rounded-md border p-3 text-sm " +
                                    (row.kind === "conflict"
                                        ? "border-amber-500/60 bg-amber-500/10"
                                        : "")
                                }
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <strong className="break-all">{reportName(row)}</strong>
                                    <span className="shrink-0 text-xs text-muted-foreground">
                                        {labels[row.kind]} · {row.report_count} 次
                                    </span>
                                </div>
                                <p className="my-2 break-all font-mono text-xs text-muted-foreground">
                                    {reportUUID(row)}
                                </p>
                                <dl className="space-y-1 text-xs">
                                    <div className="flex justify-between gap-3">
                                        <dt className="shrink-0">最近来源 IP</dt>
                                        <dd className="min-w-0">
                                            <ReportSource row={row} />
                                        </dd>
                                    </div>
                                    <div className="flex justify-between gap-3">
                                        <dt className="shrink-0">首次记录</dt>
                                        <dd>{date(row.first_report_at)}</dd>
                                    </div>
                                    <div className="flex justify-between gap-3">
                                        <dt className="shrink-0">最近记录</dt>
                                        <dd>{date(row.last_report_at)}</dd>
                                    </div>
                                </dl>
                                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                                    <span>{reportStatus(row)}</span>
                                    <ActivityBadge at={row.last_report_at} />
                                    {row.kind === "deleted" && releaseButton(row)}
                                </div>
                            </article>
                        ))}
                    </div>
                </>
            )}
            <ReportPager page={page} setPage={setPage} total={data ? total : undefined} />
            {releaseDialog}
        </section>
    )
}
