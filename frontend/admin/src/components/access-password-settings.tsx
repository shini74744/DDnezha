import { FetcherMethod, fetcher } from "@/api/api"
import { ProfileGlassCard as Card } from "@/components/profile-glass"
import { Button } from "@/components/ui/button"
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { ChevronDown, ListFilter, Plus, ShieldCheck } from "lucide-react"
import { FormEvent, useId, useState } from "react"
import { toast } from "sonner"
import useSWR from "swr"

interface Schedule {
    enabled: boolean
    start: string
    end: string
}
const defaultSchedule: Schedule = { enabled: false, start: "08:00", end: "23:00" }
const sameSchedule = (a: Schedule, b: Schedule) =>
    a.enabled === b.enabled && a.start === b.start && a.end === b.end
const scheduleText = (enabled: boolean, schedule: Schedule) =>
    !enabled
        ? "未启用"
        : !schedule.enabled
          ? "全天验证"
          : schedule.start + "–" + schedule.end + (schedule.end < schedule.start ? "（次日）" : "")

type Scope = "frontend" | "backend"
type ListConfig = { enabled: boolean; entries: string[] }
type Draft = { enabled: boolean; text: string }
const scopes = ["frontend", "backend"] as const
const names = { frontend: "前台", backend: "后台" }
const entries = (text: string) => [...new Set(text.split(/[\s,，;；]+/).filter(Boolean))]
const draftOf = (list?: ListConfig): Draft => ({
    enabled: !!list?.enabled,
    text: (list?.entries ?? []).join("\n"),
})
interface AccessSettings {
    client_ip?: string
    frontend_ip_allowlist?: ListConfig
    backend_ip_allowlist?: ListConfig
    frontend_password_schedule?: Schedule
    backend_password_schedule?: Schedule
    frontend_password_required: boolean
    backend_password_required: boolean
    backend_password_failures: number
    backend_password_ban_minutes: number
}
const endpoint = "/api/v1/setting/access-passwords"

export function AccessPasswordSettings() {
    const id = useId()
    const { data, error, mutate, isLoading } = useSWR<AccessSettings>(
        endpoint,
        (url: string) => fetcher(FetcherMethod.GET, url),
        { revalidateOnFocus: false },
    )
    const [scope, setScope] = useState<Scope>("frontend")
    const [drafts, setDrafts] = useState<Partial<Record<Scope, Draft>>>({})
    const current = (key: Scope) => drafts[key] ?? draftOf(data?.[`${key}_ip_allowlist` as const])
    function changed(key: Scope) {
        const saved = draftOf(data?.[`${key}_ip_allowlist` as const]),
            d = current(key)
        return d.enabled !== saved.enabled || entries(d.text).join("\n") !== saved.text
    }
    const [expanded, setExpanded] = useState(false)
    const [frontSchedule, setFrontSchedule] = useState<Schedule | null>(null)
    const [backSchedule, setBackSchedule] = useState<Schedule | null>(null)
    const savedFrontSchedule = data?.frontend_password_schedule ?? defaultSchedule
    const savedBackSchedule = data?.backend_password_schedule ?? defaultSchedule
    const activeFrontSchedule = frontSchedule ?? savedFrontSchedule
    const activeBackSchedule = backSchedule ?? savedBackSchedule
    const [front, setFront] = useState("")
    const [frontConfirm, setFrontConfirm] = useState("")
    const [back, setBack] = useState("")
    const [backConfirm, setBackConfirm] = useState("")
    const [clearFront, setClearFront] = useState(false)
    const [clearBack, setClearBack] = useState(false)
    const [failures, setFailures] = useState<string | null>(null)
    const [minutes, setMinutes] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState("")
    const countChanged =
        (failures !== null && failures !== String(data?.backend_password_failures)) ||
        (minutes !== null && minutes !== String(data?.backend_password_ban_minutes))
    const dirty = Boolean(
        scopes.some(changed) ||
        front ||
        back ||
        frontConfirm ||
        backConfirm ||
        clearFront ||
        clearBack ||
        !sameSchedule(activeFrontSchedule, savedFrontSchedule) ||
        !sameSchedule(activeBackSchedule, savedBackSchedule) ||
        countChanged,
    )

    function resetDraft() {
        setDrafts({})
        setFront("")
        setFrontConfirm("")
        setBack("")
        setBackConfirm("")
        setClearFront(false)
        setClearBack(false)
        setFailures(null)
        setMinutes(null)
        setFrontSchedule(null)
        setBackSchedule(null)
        setMessage("")
    }
    function toggleExpanded() {
        if (expanded) resetDraft()
        setScope("frontend")
        setExpanded((value) => !value)
    }
    async function save(event: FormEvent) {
        event.preventDefault()
        if (!data || busy || !dirty) return
        setMessage("")
        if (front !== frontConfirm || back !== backConfirm) {
            setScope(front !== frontConfirm ? "frontend" : "backend")
            setMessage("两次输入的密码不一致，请检查后再保存。")
            return
        }
        if ([front, back].some((value) => new TextEncoder().encode(value).length > 72)) {
            setScope(new TextEncoder().encode(front).length > 72 ? "frontend" : "backend")
            setMessage("密码最多 72 字节，请缩短后重试。")
            return
        }
        const count = Number(failures ?? data.backend_password_failures)
        const duration = Number(minutes ?? data.backend_password_ban_minutes)
        if (
            !Number.isInteger(count) ||
            count < 1 ||
            count > 100 ||
            !Number.isInteger(duration) ||
            duration < 1 ||
            duration > 10080
        ) {
            setScope("backend")
            setMessage("错误次数需为 1–100 次，封禁时长需为 1–10080 分钟。")
            return
        }
        const invalidTime = [activeFrontSchedule, activeBackSchedule].findIndex(
            (s) =>
                !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.start) ||
                !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.end) ||
                s.start === s.end,
        )
        if (invalidTime >= 0) {
            setScope(scopes[invalidTime])
            setMessage("请选择不同的开始、结束时间；全天验证请关闭定时选项。")
            return
        }
        const patch: Record<string, string | number | boolean | Schedule | ListConfig> = {}
        for (const key of scopes) {
            if (!changed(key)) continue
            const draft = current(key)
            const list = entries(draft.text)
            if ((draft.enabled && !list.length) || list.length > 256) {
                setScope(key)
                setMessage(
                    names[key] +
                        "白名单" +
                        (list.length ? "最多 256 条。" : "至少需要一个 IP 或网段。"),
                )
                return
            }
            patch[key + "_ip_allowlist"] = { enabled: draft.enabled, entries: list }
        }
        if (!sameSchedule(activeFrontSchedule, savedFrontSchedule))
            patch.frontend_password_schedule = activeFrontSchedule
        if (!sameSchedule(activeBackSchedule, savedBackSchedule))
            patch.backend_password_schedule = activeBackSchedule
        if (front) patch.frontend_password = front
        if (back) patch.backend_password = back
        if (clearFront) patch.clear_frontend_password = true
        if (clearBack) patch.clear_backend_password = true
        if (count !== data.backend_password_failures) patch.backend_password_failures = count
        if (duration !== data.backend_password_ban_minutes)
            patch.backend_password_ban_minutes = duration
        setBusy(true)
        try {
            const saved = await fetcher<AccessSettings>(FetcherMethod.PATCH, endpoint, patch)
            await mutate(saved, false)
            resetDraft()
            toast.success("访问设置已保存")
        } catch (err) {
            if (err instanceof Error && /^(前台|后台)/.test(err.message))
                setScope(err.message.startsWith("前台") ? "frontend" : "backend")
            setMessage(err instanceof Error ? err.message : "保存失败，请重试")
        } finally {
            setBusy(false)
        }
    }

    return (
        <Card className="w-full min-w-0" data-testid="access-password-settings">
            <CardHeader className="p-4 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-1">
                    <CardTitle className="flex items-center gap-2 text-base">
                        <ShieldCheck className="size-4 shrink-0" />
                        访问控制
                    </CardTitle>
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-9 gap-1 px-2 text-xs"
                        disabled={busy || !data}
                        aria-expanded={expanded}
                        aria-controls={id + "-settings"}
                        onClick={toggleExpanded}
                    >
                        {expanded ? (dirty ? "取消修改" : "收起设置") : "展开设置"}
                        <ChevronDown
                            className={
                                "size-4 transition-transform " + (expanded ? "rotate-180" : "")
                            }
                        />
                    </Button>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                    访问密码与 IP 白名单 · 仅管理员可修改
                </p>
            </CardHeader>
            <CardContent className="p-4 pt-0">
                {isLoading && (
                    <p role="status" className="text-sm">
                        正在读取设置…
                    </p>
                )}
                {error && !data && (
                    <div role="alert" className="space-y-2 text-sm">
                        <p>读取失败，请重试。</p>
                        <Button type="button" variant="outline" onClick={() => mutate()}>
                            重新读取
                        </Button>
                    </div>
                )}
                {data && !expanded && (
                    <div className="space-y-2 text-xs" aria-label="访问密码状态">
                        {scopes.map((key) => {
                            const list =
                                data[
                                    (key + "_ip_allowlist") as
                                        "frontend_ip_allowlist" | "backend_ip_allowlist"
                                ]
                            return (
                                <div
                                    key={key}
                                    className="flex flex-wrap items-center justify-between gap-1"
                                >
                                    <span className="font-medium">{names[key]}</span>
                                    <span className="text-muted-foreground">
                                        {key === "frontend"
                                            ? scheduleText(
                                                  data.frontend_password_required,
                                                  savedFrontSchedule,
                                              )
                                            : scheduleText(
                                                  data.backend_password_required,
                                                  savedBackSchedule,
                                              )}
                                    </span>
                                    <span className="rounded-md bg-muted/60 px-1.5 py-1">
                                        {list?.enabled
                                            ? "白名单 " + list.entries.length + " 条"
                                            : "白名单关闭"}
                                    </span>
                                </div>
                            )
                        })}
                        {((data.frontend_password_required && savedFrontSchedule.enabled) ||
                            (data.backend_password_required && savedBackSchedule.enabled)) && (
                            <p className="text-muted-foreground">每天 · 北京时间（UTC+8）</p>
                        )}
                    </div>
                )}
                {data && expanded && (
                    <form noValidate id={id + "-settings"} onSubmit={save} className="space-y-4">
                        <fieldset disabled={busy} className="min-w-0 space-y-4">
                            <div
                                role="group"
                                aria-label="访问区域"
                                className="grid grid-cols-2 gap-1 rounded-lg border bg-muted/40 p-1"
                            >
                                {scopes.map((key) => (
                                    <button
                                        type="button"
                                        key={key}
                                        aria-pressed={scope === key}
                                        onClick={() => {
                                            setScope(key)
                                            setMessage("")
                                        }}
                                        className="min-h-9 rounded-md text-sm font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
                                    >
                                        {names[key]}
                                    </button>
                                ))}
                            </div>
                            <ListEditor
                                label={names[scope]}
                                client={data.client_ip}
                                draft={current(scope)}
                                onChange={(value) => {
                                    setDrafts({ ...drafts, [scope]: value })
                                    setMessage("")
                                }}
                            />
                            {scope === "frontend" ? (
                                <PasswordFields
                                    key="front"
                                    label="前台"
                                    enabled={data.frontend_password_required}
                                    value={front}
                                    confirm={frontConfirm}
                                    clear={clearFront}
                                    onValue={setFront}
                                    onConfirm={setFrontConfirm}
                                    onClear={setClearFront}
                                    schedule={activeFrontSchedule}
                                    onSchedule={setFrontSchedule}
                                />
                            ) : (
                                <>
                                    <PasswordFields
                                        key="back"
                                        label="后台"
                                        enabled={data.backend_password_required}
                                        value={back}
                                        confirm={backConfirm}
                                        clear={clearBack}
                                        onValue={setBack}
                                        onConfirm={setBackConfirm}
                                        onClear={setClearBack}
                                        schedule={activeBackSchedule}
                                        onSchedule={setBackSchedule}
                                    />
                                    <section className="space-y-2 border-t pt-3">
                                        <h3 className="text-sm font-medium">后台密码防护</h3>
                                        <div className="grid grid-cols-2 gap-2 pt-1">
                                            <div className="min-w-0 space-y-1">
                                                <label
                                                    htmlFor={id + "-failures"}
                                                    className="text-xs"
                                                >
                                                    输错次数（次）
                                                </label>
                                                <Input
                                                    id={id + "-failures"}
                                                    type="number"
                                                    inputMode="numeric"
                                                    min={1}
                                                    max={100}
                                                    step={1}
                                                    required
                                                    value={
                                                        failures ?? data.backend_password_failures
                                                    }
                                                    onChange={(e) => setFailures(e.target.value)}
                                                    className="text-base md:text-sm"
                                                />
                                            </div>
                                            <div className="min-w-0 space-y-1">
                                                <label
                                                    htmlFor={id + "-minutes"}
                                                    className="text-xs"
                                                >
                                                    封禁时长（分钟）
                                                </label>
                                                <Input
                                                    id={id + "-minutes"}
                                                    type="number"
                                                    inputMode="numeric"
                                                    min={1}
                                                    max={10080}
                                                    step={1}
                                                    required
                                                    value={
                                                        minutes ?? data.backend_password_ban_minutes
                                                    }
                                                    onChange={(e) => setMinutes(e.target.value)}
                                                    className="text-base md:text-sm"
                                                />
                                            </div>
                                        </div>
                                        <p className="text-xs leading-relaxed text-muted-foreground">
                                            连续输错达到上限后，整个 IP
                                            的后台访问都会被封禁。未达上限时，15
                                            分钟无尝试会重置计数。时段结束不提前解封，前台和 Agent
                                            上报不受影响。
                                        </p>
                                    </section>
                                </>
                            )}
                        </fieldset>
                        {dirty && (
                            <p className="text-xs text-muted-foreground">
                                待保存 ·{" "}
                                {[
                                    (changed("frontend") ||
                                        front ||
                                        frontConfirm ||
                                        clearFront ||
                                        !sameSchedule(activeFrontSchedule, savedFrontSchedule)) &&
                                        "前台",
                                    (changed("backend") ||
                                        back ||
                                        backConfirm ||
                                        clearBack ||
                                        !sameSchedule(activeBackSchedule, savedBackSchedule) ||
                                        countChanged) &&
                                        "后台",
                                ]
                                    .filter(Boolean)
                                    .join("、")}
                            </p>
                        )}
                        {message && (
                            <p role="alert" className="break-words text-sm text-destructive">
                                {message}
                            </p>
                        )}
                        <Button type="submit" disabled={!dirty || busy} className="w-full">
                            {busy ? "保存中…" : "保存访问设置"}
                        </Button>
                    </form>
                )}
            </CardContent>
        </Card>
    )
}

function ScheduleFields({
    id,
    label,
    value,
    onChange,
}: {
    id: string
    label: string
    value: Schedule
    onChange: (value: Schedule) => void
}) {
    return (
        <div className="space-y-2 rounded-md border p-2.5">
            <label className="flex min-h-9 cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                    checked={value.enabled}
                    onCheckedChange={(checked) => onChange({ ...value, enabled: checked === true })}
                />
                {label}仅在指定时间段验证
            </label>
            {value.enabled ? (
                <>
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
                        <div className="min-w-0 space-y-1">
                            <label htmlFor={id + "-start"} className="text-xs">
                                开始时间
                            </label>
                            <Input
                                id={id + "-start"}
                                aria-label={label + "开始时间"}
                                type="time"
                                step={60}
                                required
                                value={value.start}
                                onChange={(e) => onChange({ ...value, start: e.target.value })}
                                className="min-w-0 max-w-full px-2 text-base md:text-sm"
                            />
                        </div>
                        <div className="min-w-0 space-y-1">
                            <label htmlFor={id + "-end"} className="text-xs">
                                结束时间{value.end < value.start ? "（次日）" : ""}
                            </label>
                            <Input
                                id={id + "-end"}
                                aria-label={label + "结束时间"}
                                type="time"
                                step={60}
                                required
                                value={value.end}
                                onChange={(e) => onChange({ ...value, end: e.target.value })}
                                className="min-w-0 max-w-full px-2 text-base md:text-sm"
                            />
                        </div>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                        每天按北京时间（UTC+8）生效，支持跨午夜。仅此时段需访问密码，其他时间免验证
                        {label === "后台" ? "，账号登录仍保留" : ""}。需先设置密码。
                    </p>
                </>
            ) : (
                <p className="text-xs leading-relaxed text-muted-foreground">
                    设置密码后全天验证；勾选可限定每天的验证时段。
                </p>
            )}
        </div>
    )
}

function ListEditor({
    label,
    client,
    draft,
    onChange,
}: {
    label: string
    client?: string
    draft: Draft
    onChange: (value: Draft) => void
}) {
    const list = entries(draft.text)
    const id = useId()
    return (
        <section className="space-y-2" aria-label={label + " IP 白名单"}>
            <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm font-medium">
                <ListFilter className="size-4" />
                IP 白名单
                <Switch
                    aria-label={label + " IP 白名单"}
                    className="ml-auto"
                    checked={draft.enabled}
                    onCheckedChange={(enabled) => onChange({ ...draft, enabled })}
                />
            </label>
            <p className="text-xs leading-relaxed text-muted-foreground">
                {draft.enabled
                    ? "全天仅允许名单内的 IP 访问" + label + "，仍需通过原有验证。"
                    : "未限制" + label + " IP。关闭后保留已保存的地址。"}
            </p>
            {draft.enabled && (
                <>
                    <div className="rounded-lg border bg-muted/25 px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                            <span className="text-muted-foreground">当前 IP</span>
                            {client && (
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    type="button"
                                    className="h-8 gap-1 px-1 text-xs"
                                    disabled={list.includes(client)}
                                    onClick={() =>
                                        onChange({ ...draft, text: [...list, client].join("\n") })
                                    }
                                >
                                    <Plus className="size-3" />
                                    {list.includes(client) ? "已添加" : "添加当前 IP"}
                                </Button>
                            )}
                        </div>
                        <p className="break-all font-mono text-xs leading-5">
                            {client || "无法确认访问来源"}
                        </p>
                    </div>
                    <label htmlFor={id} className="flex justify-between gap-2 text-xs">
                        {label}允许的 IP 或网段
                        <span className="text-muted-foreground">{list.length} / 256</span>
                    </label>
                    <textarea
                        id={id}
                        aria-label={label + "允许的 IP 或网段"}
                        rows={4}
                        spellCheck={false}
                        autoCapitalize="off"
                        autoCorrect="off"
                        value={draft.text}
                        onChange={(e) => onChange({ ...draft, text: e.target.value })}
                        placeholder={"192.0.2.1\n2001:db8::/48"}
                        className="block min-h-24 w-full resize-y rounded-md border border-input bg-transparent p-2.5 font-mono text-base leading-6 placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
                    />
                    <p className="text-xs leading-relaxed text-muted-foreground">
                        IPv4、IPv6 或 CIDR 网段，每行一条。
                        {label === "后台"
                            ? "必须包含当前 IP 或所在网段。"
                            : "也会限制已登录用户访问前台。"}
                    </p>
                </>
            )}
        </section>
    )
}
function PasswordFields({
    label,
    enabled,
    value,
    confirm,
    clear,
    onValue,
    onConfirm,
    onClear,
    schedule,
    onSchedule,
}: {
    label: string
    enabled: boolean
    value: string
    confirm: string
    clear: boolean
    onValue: (v: string) => void
    onConfirm: (v: string) => void
    onClear: (v: boolean) => void
    schedule: Schedule
    onSchedule: (v: Schedule) => void
}) {
    const id = useId()
    return (
        <section className="space-y-2 border-t pt-3">
            <div className="flex flex-wrap items-center justify-between gap-1">
                <h3 className="text-sm font-medium">{label}访问密码</h3>
                <span className="text-xs text-muted-foreground">
                    {enabled ? "已启用" : "未启用"}
                </span>
            </div>
            <Input
                type="password"
                aria-label={"新" + label + "访问密码"}
                autoComplete="new-password"
                maxLength={72}
                placeholder={enabled ? "留空保持不变" : "输入新访问密码"}
                value={value}
                disabled={clear}
                onChange={(e) => onValue(e.target.value)}
                className="text-base md:text-sm"
            />
            {value && (
                <div className="space-y-1">
                    <label htmlFor={id} className="text-xs">
                        确认{label}访问密码
                    </label>
                    <Input
                        id={id}
                        type="password"
                        autoComplete="new-password"
                        value={confirm}
                        onChange={(e) => onConfirm(e.target.value)}
                        className="text-base md:text-sm"
                    />
                </div>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
                {label === "前台"
                    ? "输入访问密码后才能查看监控页面。"
                    : "通过访问验证后，仍需登录后台账号。"}
            </p>
            {enabled && (
                <label className="flex min-h-9 cursor-pointer items-center gap-2 text-xs">
                    <Checkbox
                        checked={clear}
                        onCheckedChange={(v) => {
                            onClear(v === true)
                            onValue("")
                            onConfirm("")
                        }}
                    />
                    清除并关闭{label}访问密码
                </label>
            )}
            <ScheduleFields
                id={id + "-time"}
                label={label}
                value={schedule}
                onChange={onSchedule}
            />
        </section>
    )
}
