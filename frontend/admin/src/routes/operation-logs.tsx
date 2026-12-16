import { FetcherMethod, fetcher } from "@/api/api"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useMainStore } from "@/hooks/useMainStore"
import { RefreshCw, ScrollText, ShieldCheck } from "lucide-react"
import { useEffect, useState } from "react"

const results: Record<string, string> = {
    success: "成功",
    failed: "失败",
    denied: "已拦截",
    challenge: "要求验证",
}
interface Row {
    id: number
    username: string
    user_id: number
    source: string
    action: string
    target: string
    route: string
    result: string
    ip: string
    created_at: string
    verified: boolean
}
interface Data {
    items: Row[]
    total: number
}
export default function AdminOperationLogs() {
    const user = useMainStore((s) => s.profile)
    const admin = user?.role === 0
    const [criteria, set] = useState({ q: "", result: "", from: "", to: "", page: 1 })
    const [data, show] = useState<Data>()
    const [error, fail] = useState("")
    useEffect(() => {
        if (!admin) return
        const signal = new AbortController()
        fail("")
        show(undefined)
        fetcher<Data>(FetcherMethod.GET, "/api/v1/admin-operation-logs", criteria, signal.signal)
            .then((d) => {
                if (!signal.signal.aborted) show(d)
            })
            .catch((e) => {
                if (!signal.signal.aborted) fail(e.message || "读取失败")
            })
        return () => signal.abort()
    }, [criteria, admin, user?.id])
    if (!admin) return <div className="p-5">{user ? "仅管理员可查看操作日志" : "正在加载…"}</div>
    const pages = Math.max(1, Math.ceil((data?.total || 0) / 30))
    return (
        <Card className="min-w-0">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2">
                    <ScrollText className="size-5" />
                    管理员操作日志
                </CardTitle>
                <Button size="sm" variant="outline" onClick={() => set({ ...criteria, page: 1 })}>
                    <RefreshCw className="mr-1.5 size-4" />
                    刷新
                </Button>
            </CardHeader>
            <CardContent className="space-y-4">
                <form
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={(e) => {
                        e.preventDefault()
                        const form = new FormData(e.currentTarget)
                        const read = (key: string) => String(form.get(key) || "")
                        const date = (k: string) => (read(k) ? new Date(read(k)).toISOString() : "")
                        set({
                            q: read("q"),
                            result: read("result"),
                            from: date("from"),
                            to: date("to"),
                            page: 1,
                        })
                    }}
                >
                    <Input
                        className="min-w-0 flex-auto sm:max-w-xs"
                        name="q"
                        aria-label="搜索日志"
                        placeholder="操作人、操作、目标或 IP"
                    />
                    <select
                        name="result"
                        className="h-10 rounded-md border bg-background px-2 text-sm"
                        aria-label="操作结果"
                    >
                        <option value="">全部结果</option>
                        {Object.entries(results).map(([k, t]) => (
                            <option key={k} value={k}>
                                {t}
                            </option>
                        ))}
                    </select>
                    {["from", "to"].map((k, i) => (
                        <label className="min-w-0 text-xs text-muted-foreground" key={k}>
                            {i ? "结束时间" : "开始时间"}
                            <Input name={k} type="datetime-local" className="mt-1 max-w-full" />
                        </label>
                    ))}
                    <Button type="submit">查询</Button>
                </form>
                <p className="text-xs text-muted-foreground">
                    记录管理员登录、配置变更、敏感访问及验证结果。时间按本机时区显示，不记录密码、验证码、密钥或命令正文。
                </p>
                {error ? (
                    <p role="alert" className="text-destructive">
                        {error}
                    </p>
                ) : !data ? (
                    <p role="status">正在加载…</p>
                ) : (
                    <>
                        <div className="divide-y rounded-lg border">
                            {!data.items.length && (
                                <p className="p-6 text-center text-sm text-muted-foreground">
                                    没有匹配的操作记录
                                </p>
                            )}
                            {data.items.map((r) => (
                                <article
                                    key={r.id}
                                    className="grid min-w-0 gap-2 p-3 text-sm lg:grid-cols-[10rem_11rem_1fr_7rem] lg:items-center"
                                >
                                    <div className="text-xs text-muted-foreground">
                                        {new Date(r.created_at).toLocaleString()}
                                        <div>
                                            #{r.id} · {r.source}
                                        </div>
                                    </div>
                                    <div className="break-all">
                                        {r.username} · #{r.user_id}
                                        <div className="text-xs text-muted-foreground">{r.ip}</div>
                                    </div>
                                    <div className="min-w-0 break-all">
                                        <span className="font-medium">{r.action}</span>
                                        {r.target && (
                                            <details>
                                                <summary className="cursor-pointer text-xs text-muted-foreground">
                                                    目标 {r.target.slice(0, 36)}
                                                    {r.target.length > 36 ? "…" : ""}
                                                </summary>
                                                {r.target}
                                            </details>
                                        )}
                                        <div className="text-xs text-muted-foreground">
                                            {r.route}
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span
                                            className={
                                                "rounded-md border px-2 py-1 text-xs " +
                                                (r.result === "success"
                                                    ? "text-emerald-600 dark:text-emerald-400"
                                                    : r.result === "challenge"
                                                      ? "text-muted-foreground"
                                                      : "text-destructive")
                                            }
                                        >
                                            {results[r.result] || r.result}
                                        </span>
                                        {r.verified && (
                                            <ShieldCheck
                                                className="size-4"
                                                aria-label="已通过验证"
                                            />
                                        )}
                                    </div>
                                </article>
                            ))}
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
                            <span className="mr-auto text-muted-foreground">
                                共 {data.total} 条 · {criteria.page} / {pages}
                            </span>
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={criteria.page <= 1}
                                onClick={() => set({ ...criteria, page: criteria.page - 1 })}
                            >
                                上一页
                            </Button>
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={criteria.page >= pages}
                                onClick={() => set({ ...criteria, page: criteria.page + 1 })}
                            >
                                下一页
                            </Button>
                        </div>
                    </>
                )}
            </CardContent>
        </Card>
    )
}
