import { FetcherMethod, fetcher } from "@/api/api"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { ShieldCheck } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"

const actions = [
    ["ssh", "网页 SSH"],
    ["ssh_security", "SSH 安全"],
    ["commands", "批量执行命令"],
    ["delete", "批量删除服务器"],
    ["agent", "批量更新或卸载 Agent"],
    ["token", "创建高权限 API 令牌"],
    ["password", "修改账号密码"],
    ["credentials", "修改 Agent 认证配置"],
    ["restore", "数据库恢复与备份下载"],
]
const actionHints: Record<string, string> = {
    ssh: "点击终端时先验证，通过后再打开网页 SSH。恢复连接和管理 tmux 也受保护。开启后 Telegram 终端不可用。",
    ssh_security: "点击盾牌进入 SSH 安全前验证。单次模式下，本页可连续查看 10 分钟，修改策略、封禁或解封需另行验证。",
    commands:
        "点击新建、编辑或手动执行时先验证，再打开对应表单或确认框。查看、删除任务不触发，已有定时任务照常运行。",
    delete: "删除一台或多台服务器前需要验证。删除时系统也会尝试卸载对应的 Agent。",
    agent: "强制更新 Agent 或通过删除服务器卸载 Agent 时需要验证，包括单台操作。",
    token: "创建含写入、删除、执行、管理或服务器敏感读取权限的令牌时需要验证。仅查看节点清单的令牌不触发此项。",
    password: "提交当前账号的用户名、密码或密码登录设置时需要验证。仍需填写原密码。",
    credentials:
        "查看或修改 Agent 配置、管理认证凭证、解除 UUID 限制、生成替换命令或保存系统基础设置时需要验证。",
    restore:
        "管理或执行备份、查看对接命令、下载备份或恢复包时需要验证。离线替换数据库不受面板控制。",
}
const actionLabels = new Map(actions.map(([key, label]) => [key, label] as const))

interface Policy {
    enabled: boolean
    method: string
    validity: string
    actions: string[]
    revision: string
}
const endpoint = "/api/v1/profile/danger"
// Own the saved policy for this profile only. The editor itself is still
// unmounted on collapse, so reopening discards drafts but retains saved changes.
export function useDangerPolicy() {
    const [original, save] = useState<Policy>()
    const [failed, setFailed] = useState(false)
    const [attempt, refresh] = useState(0)
    useEffect(() => {
        const controller = new AbortController()
        const timeout = window.setTimeout(() => {
            controller.abort()
            setFailed(true)
        }, 10000)
        fetcher<Policy>(FetcherMethod.GET, endpoint, undefined, controller.signal)
            .then((value) => {
                if (controller.signal.aborted) return
                save({ ...value, actions: value.actions.filter((key) => actionLabels.has(key)) })
            })
            .catch(() => {
                if (!controller.signal.aborted) setFailed(true)
            })
            .finally(() => window.clearTimeout(timeout))
        return () => {
            window.clearTimeout(timeout)
            controller.abort()
        }
    }, [attempt])
    function retry() {
        setFailed(false)
        refresh((n) => n + 1)
    }
    return { original, save, failed, retry, loading: !original && !failed }
}

export function DangerSettings({
    bound,
    settings,
}: {
    bound: boolean
    settings: ReturnType<typeof useDangerPolicy>
}) {
    const { original, save, failed, retry } = settings
    const [draft, change] = useState<Policy>()
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState("")
    const policy = draft ?? original
    if (failed)
        return (
            <div role="alert" className="text-sm py-2">
                二次验证设置加载失败
                <Button type="button" onClick={retry} variant="ghost" size="sm">
                    重试
                </Button>
            </div>
        )
    if (!policy || !original) return null
    const dirty = JSON.stringify(original) !== JSON.stringify(policy)
    const canSave =
        dirty &&
        !busy &&
        (!policy.enabled || (policy.actions.length > 0 && (policy.method === "password" || bound)))
    const group = (name: "validity" | "method", title: string, choices: string[][]) => (
        <div className="space-y-1.5">
            <span className="text-xs text-muted-foreground">{title}</span>
            <div
                role="group"
                aria-label={title}
                className="grid grid-cols-3 rounded-lg border bg-background/30 p-1"
            >
                {choices.map(([key, label]) => (
                    <Button
                        type="button"
                        size="sm"
                        className="h-8 min-w-0 px-1 text-xs"
                        key={key}
                        variant={policy[name] === key ? "default" : "ghost"}
                        aria-pressed={policy[name] === key}
                        disabled={busy || (!bound && name === "method" && key !== "password")}
                        onClick={() => change({ ...policy, [name]: key })}
                    >
                        {label}
                    </Button>
                ))}
            </div>
        </div>
    )
    return (
        <section className="space-y-3 border-t pt-4 mb-4" aria-label="危险操作二次验证">
            <div className="flex items-center justify-between gap-3">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <ShieldCheck className="size-4" />
                    危险操作二次验证
                </h3>
                <Switch
                    aria-label="启用危险操作二次验证"
                    checked={policy.enabled}
                    disabled={busy}
                    onCheckedChange={(enabled) => change({ ...policy, enabled })}
                />
            </div>
            <p className="text-xs text-muted-foreground">
                仅保护当前账号。修改保护设置始终需要重新验证。开启后，新增面板账号也需验证。
            </p>
            {policy.enabled && (
                <>
                    <div className="grid gap-3 @min-[34rem]:grid-cols-2">
                        {group("method", "验证方式", [
                            ["password", "账号密码"],
                            ["totp", "动态码"],
                            ["password_totp", "账密+动态"],
                        ])}
                        {group("validity", "同类操作有效期", [
                            ["once", "单次"],
                            ["10m", "10 分钟"],
                            ["session", "本次登录"],
                        ])}
                    </div>
                    {!bound && (
                        <p className="text-xs text-muted-foreground">
                            绑定身份验证器后，才可选择「动态码」或「账密+动态」。
                        </p>
                    )}
                    {bound && policy.method === "password_totp" && (
                        <p className="text-xs text-muted-foreground">
                            每次验证需同时输入当前账号密码和 6 位动态码。
                        </p>
                    )}
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>
                            需验证的操作 · 已选 {policy.actions.length} / {actions.length}
                        </span>
                        <Button
                            size="sm"
                            type="button"
                            disabled={busy}
                            variant="ghost"
                            onClick={() =>
                                change({
                                    ...policy,
                                    actions:
                                        policy.actions.length === actions.length
                                            ? []
                                            : [
                                                  ...new Set([
                                                      ...policy.actions,
                                                      ...actionLabels.keys(),
                                                  ]),
                                              ],
                                })
                            }
                        >
                            {policy.actions.length === actions.length ? "清空" : "全选"}
                        </Button>
                    </div>
                    <div className="grid grid-cols-1 gap-2 @min-[30rem]:grid-cols-2">
                        {actions.map(([key, label]) => (
                            <div
                                key={key}
                                className="flex items-center justify-between gap-2 rounded-lg border bg-background/30 px-3 py-2 text-sm"
                            >
                                <label htmlFor={"protect-" + key} className="flex-1 cursor-pointer">
                                    {label}
                                </label>
                                <Switch
                                    id={"protect-" + key}
                                    aria-label={label}
                                    checked={policy.actions.includes(key)}
                                    disabled={busy}
                                    onCheckedChange={(on) =>
                                        change({
                                            ...policy,
                                            actions: on
                                                ? [...policy.actions, key]
                                                : policy.actions.filter((k) => k !== key),
                                        })
                                    }
                                />
                            </div>
                        ))}
                    </div>
                    <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
                        {!policy.actions.length && <p>请至少选择一项操作。</p>}
                        {policy.actions.length > 0 && (
                            <>
                                <ol aria-label="操作验证说明" className="space-y-1.5">
                                    {policy.actions.map((key, index) => (
                                        <li key={key} className="flex items-baseline gap-2">
                                            <span
                                                aria-hidden="true"
                                                className="min-w-3 shrink-0 text-right tabular-nums"
                                            >
                                                {index + 1}.
                                            </span>
                                            <span>
                                                <strong className="mr-2 font-medium text-foreground">
                                                    {actionLabels.get(key)}
                                                </strong>
                                                {actionHints[key]}
                                            </span>
                                        </li>
                                    ))}
                                </ol>
                                <div className="space-y-1 border-t pt-2">
                                    <p>
                                        受保护的操作不能通过 API 令牌执行。
                                        {policy.validity === "once"
                                            ? "每次操作都需验证。"
                                            : policy.validity === "10m"
                                              ? "验证后，当前登录会话内的同类操作 10 分钟内免重复验证。"
                                              : "验证后，本次登录期间的同类操作免重复验证。"}
                                    </p>
                                    {(policy.actions.includes("ssh") ||
                                        policy.actions.includes("commands")) && (
                                        <p>开启网页 SSH 或批量执行命令保护后，MCP 不能执行命令。</p>
                                    )}
                                    {policy.method !== "password" && (
                                        <p>
                                            使用动态码时，解绑身份验证器前请先改用密码验证或关闭危险操作二次验证。
                                        </p>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                </>
            )}
            {(dirty || policy.enabled) && (
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        size="sm"
                        disabled={!canSave}
                        onClick={async () => {
                            setBusy(true)
                            setError("")
                            try {
                                const updated = await fetcher<Policy>(
                                    FetcherMethod.PUT,
                                    endpoint,
                                    policy,
                                )
                                change(undefined)
                                save(updated)
                                toast.success("危险操作验证设置已保存")
                            } catch (e) {
                                setError(e instanceof Error ? e.message : "保存失败，请重试")
                            } finally {
                                setBusy(false)
                            }
                        }}
                    >
                        {busy ? "正在验证…" : "保存二次验证设置"}
                    </Button>
                    {dirty && (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                                change(undefined)
                                setError("")
                            }}
                        >
                            取消修改
                        </Button>
                    )}
                </div>
            )}
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
        </section>
    )
}
