import { getServerConfig, setServerConfig } from "@/api/server"
import { HomeNetworkPicker } from "@/components/home-network-picker"
import { NetworkInterfacePicker } from "@/components/network-interface-picker"
import { NICChangeReminder, useNICChangeReminder } from "@/components/nic-change-reminder"
import { ServerServicePicker } from "@/components/server-service-picker"
import { ConfigIssueTooltip, ConfigWarningIcon, IssueList, describeIssues } from "@/components/server-config-issues"
import { Button, ButtonProps } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog"
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Textarea } from "@/components/ui/textarea"
import { useHomeNetworkDraft } from "@/hooks/use-home-network-draft"
import { singleAgentConfigLabels } from "@/lib/agent-config-fields"
import { completeTaskResult } from "@/lib/agent-task-result"
import { parseNetworkInventory } from "@/lib/network-interfaces"
import { asOptionalField, cn } from "@/lib/utils"
import { ModelServerTaskResponse } from "@/types"
import { zodResolver } from "@hookform/resolvers/zod"
import { CogIcon } from "lucide-react"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"

const agentConfigSchema = z.object({
    debug: asOptionalField(z.boolean()),
    disable_auto_update: asOptionalField(z.boolean()),
    disable_command_execute: asOptionalField(z.boolean()),
    disable_force_update: asOptionalField(z.boolean()),
    disable_nat: asOptionalField(z.boolean()),
    disable_send_query: asOptionalField(z.boolean()),
    gpu: asOptionalField(z.boolean()),
    hard_drive_partition_allowlist: asOptionalField(z.array(z.string())),
    hard_drive_partition_allowlist_raw: asOptionalField(
        z.string().refine(
            (val) => {
                try {
                    const partitions = JSON.parse(val)
                    return (
                        Array.isArray(partitions) &&
                        partitions.every((item) => typeof item === "string" && item.trim().length > 0) &&
                        new Set(partitions).size === partitions.length
                    )
                } catch {
                    return false
                }
            },
            {
                message: '请填写分区名称的 JSON 数组，例如 ["/", "/data"]。路径不能为空或重复。',
            },
        ),
    ),
    ip_report_period: asOptionalField(z.coerce.number().int("请输入整数秒").min(30, "IP 更新间隔至少为 30 秒")),
    nic_allowlist: asOptionalField(z.record(z.string(), z.boolean()).nullable()),
    report_delay: asOptionalField(z.coerce.number().int("请输入整数秒").min(1, "状态上报间隔为 1 至 4 秒").max(4, "状态上报间隔为 1 至 4 秒")),
    skip_connection_count: asOptionalField(z.boolean()),
    skip_procs_count: asOptionalField(z.boolean()),
    temperature: asOptionalField(z.boolean()),
})

type AgentConfig = z.infer<typeof agentConfigSchema>

async function readAgentConfig(
    sid: number,
): Promise<AgentConfig & { network_interfaces?: unknown }> {
    const raw = await getServerConfig(sid)
    // Older panels omit data when the server is missing or its task stream is offline.
    if (raw == null || (typeof raw === "string" && !raw.trim())) {
        throw new Error("面板未返回配置，请确认服务器仍在列表中且 Agent 已连接。")
    }
    if (typeof raw === "string") {
        try {
            const config = JSON.parse(raw)
            if (config && typeof config === "object" && !Array.isArray(config)) return config
        } catch {
            // A SyntaxError can include fragments of private configuration.
        }
    }
    throw new Error("Agent 返回的配置格式不正确，请检查 Agent 版本。")
}

function configError(error: unknown, fallback: string): string {
    if (error instanceof TypeError) return "无法连接面板，请检查网络后重试。"
    if (!(error instanceof Error) || !error.message || error instanceof SyntaxError) return fallback
    if (error.message === "ApiErrorUnauthorized") return "登录已过期，请重新登录。"
    if (error.message === "permission denied") return "没有操作权限，请检查账号权限。"
    return error.message
}

const boolFields: (keyof AgentConfig)[] = [
    "disable_auto_update",
    "disable_command_execute",
    "disable_force_update",
    "disable_nat",
    "disable_send_query",
    "gpu",
    "temperature",
    "skip_connection_count",
    "skip_procs_count",
    "debug",
]

const groupedBoolFields: (keyof AgentConfig)[][] = []
for (let i = 0; i < boolFields.length; i += 2) {
    groupedBoolFields.push(boolFields.slice(i, i + 2))
}

interface ServerConfigCardProps extends ButtonProps {
    sid: number
    menuItem?: boolean
}

export const ServerConfigCard = ({ sid, menuItem = false, ...props }: ServerConfigCardProps) => {
    const { t } = useTranslation()
    const [revision, setRevision] = useState(0)
    const [open, setOpen] = useState(false)
    const { notices, issues } = useNICChangeReminder()
    const unread = notices[sid]
    const tooltipId = useId()
    const [anchor, setAnchor] = useState<HTMLElement | null>(null)
    const [readIssues, setReadIssues] = useState<string[]>([])
    const messages = [...new Set([...describeIssues(issues?.[sid]), ...readIssues])]
    const tips = unread ? [...messages, "网口变化待查看"] : messages
    const warned = messages.length > 0
    const showTooltip = !open && !!anchor && tips.length > 0
    const trigger = {
        "aria-describedby": showTooltip ? tooltipId : undefined,
        onMouseEnter: (event: React.MouseEvent<HTMLButtonElement>) => {
            if (tips.length) setAnchor(event.currentTarget)
        },
        onMouseLeave: () => setAnchor(null),
        onFocus: (event: React.FocusEvent<HTMLButtonElement>) => {
            if (tips.length && event.currentTarget.matches(":focus-visible")) setAnchor(event.currentTarget)
        },
        onBlur: () => setAnchor(null),
        onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
            if (event.key === "Escape") setAnchor(null)
        },
    }
    const submitting = useRef(false)
    const changeOpen = (value: boolean) => {
        if (submitting.current) return
        if (value) {
            setAnchor(null)
            setRevision(previous => previous + 1)
        }
        setOpen(value)
    }

    return (
        <Dialog open={open} onOpenChange={changeOpen}>
            <DialogTrigger asChild>
                {menuItem ? (
                    <button
                        {...trigger}
                        type="button"
                        className="flex w-full items-center text-sm px-2 py-2 hover:bg-accent hover:text-accent-foreground"
                        onClick={() => changeOpen(true)}
                    >
                        <span className="relative mr-2 flex size-5 items-center justify-center">
                            {warned ? <ConfigWarningIcon /> : <CogIcon className="h-4 w-4" />}
                            {warned && <span className="sr-only">设置异常</span>}
                            {!warned && unread && (
                                <span
                                    aria-label="网口变化待查看"
                                    className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-red-500 ring-2 ring-background"
                                />
                            )}
                        </span>
                        <span>{t("Config")}</span>
                    </button>
                ) : (
                    <Button
                        {...props}
                        {...trigger}
                        size="icon"
                        aria-label={warned ? "配置，设置异常" : unread ? "配置，网口变化待查看" : t("Config")}
                        data-config-warning={warned ? "true" : undefined}
                        data-nic-unread={unread ? "true" : undefined}
                        className={cn(
                            "relative rounded-lg shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]",
                            props.className,
                            warned
                                ? "border-red-500/35 bg-red-500/[0.06] hover:bg-red-500/[0.12] [&_svg]:size-5"
                                : unread && "after:absolute after:right-1 after:top-1 after:h-2 after:w-2 after:rounded-full after:bg-red-500 after:ring-2 after:ring-background",
                        )}
                    >
                        {warned ? <ConfigWarningIcon /> : <CogIcon />}
                    </Button>
                )}
            </DialogTrigger>
            {showTooltip && <ConfigIssueTooltip id={tooltipId} anchor={anchor} messages={tips} />}
            <DialogContent className="sm:max-w-xl">
                <ConfigEditor key={revision} sid={sid} open={open} setOpen={setOpen}
                    submitting={submitting} unread={unread} messages={messages}
                    setReadIssues={setReadIssues} />
            </DialogContent>
        </Dialog>
    )
}

function ConfigEditor({ sid, open, setOpen, submitting, unread, messages, setReadIssues }: {
    sid: number
    open: boolean
    setOpen: (value: boolean) => void
    submitting: { current: boolean }
    unread?: string
    messages: string[]
    setReadIssues: (issues: string[]) => void
}) {
    const { t } = useTranslation()
    const warned = messages.length > 0
    const [data, setData] = useState<(AgentConfig & { network_interfaces?: unknown }) | undefined>(
        undefined,
    )
    const [inventory, setInventory] = useState<unknown>()
    const [loading, setLoading] = useState(true)
    const checkSettings = useCallback((parsed: AgentConfig & { network_interfaces?: unknown }) => {
        const invalid = agentConfigSchema.safeParse({
            ...parsed,
            hard_drive_partition_allowlist_raw: JSON.stringify(parsed.hard_drive_partition_allowlist),
        })
        const problems: string[] = []
        if (!invalid.success) {
            for (const issue of invalid.error.issues) {
                const field = String(issue.path[0]).replace(/_raw$/, "")
                const label = singleAgentConfigLabels[field] ?? "配置"
                problems.push(label + " · " + (issue.code === "invalid_type" ? "设置格式错误" : issue.message))
            }
        }
        if (parsed.network_interfaces != null && !parseNetworkInventory(parsed.network_interfaces)?.available) {
            problems.push("监控网卡 · 设备列表读取失败，已保留原设置")
        }
        setReadIssues(problems)
    }, [setReadIssues])
    const noticeRef = useRef(unread)
    noticeRef.current = unread
    const [openedNotice, setOpenedNotice] = useState<string>()
    const dispatched = useRef<string | undefined>(undefined)

    useEffect(() => {
        let active = true
        const fetchData = async () => {
            setLoading(true)
            setData(undefined)
            try {
                const parsed = await readAgentConfig(sid)
                if (active) {
                    checkSettings(parsed)
                    setData(parsed)
                    setInventory(parsed.network_interfaces)
                    setOpenedNotice(noticeRef.current)
                }
            } catch (error) {
                if (!active) return
                toast.error(`无法读取服务器 #${sid} 的配置`, {
                    description: configError(error, "读取配置失败，请稍后重试。"),
                })
                setOpen(false)
                return
            } finally {
                if (active) setLoading(false)
            }
        }
        if (open) fetchData()
        return () => {
            active = false
        }
    }, [open, sid, checkSettings, setOpen])

    const form = useForm({
        resolver: zodResolver(agentConfigSchema) as any,
        defaultValues: {
            ...data,
            hard_drive_partition_allowlist_raw: JSON.stringify(
                data?.hard_drive_partition_allowlist,
            ),
        },
        resetOptions: {
            keepDefaultValues: false,
        },
    })

    useEffect(() => {
        if (data) {
            form.reset({
                ...data,
                hard_drive_partition_allowlist_raw: JSON.stringify(
                    data.hard_drive_partition_allowlist,
                ),
            })
        }
    }, [data, form])

    useEffect(() => {
        if (!open || loading || !data) return
        let active = true
        let busy = false
        const refresh = async () => {
            if (
                busy ||
                submitting.current ||
                dispatched.current ||
                document.visibilityState === "hidden"
            )
                return
            busy = true
            try {
                const parsed = await readAgentConfig(sid)
                if (!active || submitting.current || dispatched.current) return
                checkSettings(parsed)
                const latestInventory = parseNetworkInventory(parsed.network_interfaces)
                if (!latestInventory?.available) return
                setInventory(latestInventory)
                const selection = agentConfigSchema.shape.nic_allowlist.safeParse(
                    parsed.nic_allowlist,
                )
                if (
                    // The public-device Agent omits empty maps after returning to automatic mode.
                    (Object.prototype.hasOwnProperty.call(parsed, "nic_allowlist") ||
                        latestInventory.default_policy === "public_device") &&
                    selection.success &&
                    !form.getFieldState("nic_allowlist").isDirty
                ) {
                    form.setValue("nic_allowlist", selection.data ?? null, { shouldDirty: false })
                }
            } catch {
                // Keep the last complete inventory and every unsaved field.
            } finally {
                busy = false
            }
        }
        const timer = window.setInterval(refresh, 10000)
        return () => {
            active = false
            window.clearInterval(timer)
        }
    }, [open, loading, sid, data, form, checkSettings, submitting])

    const devices = useMemo(
        () => (open ? parseNetworkInventory(inventory) : undefined),
        [inventory, open],
    )
    const { dirtyFields, isSubmitting } = form.formState
    const editingMonitoring = !!dirtyFields.nic_allowlist
    const home = useHomeNetworkDraft(
        open && data && !loading ? sid : undefined,
        devices,
        open ? form.watch("nic_allowlist") : undefined,
        editingMonitoring,
    )

    const blocked = home.needsChoice || (editingMonitoring && !home.ready && !home.error)

    const sendAgent = async (config: string) => {
        let resp: ModelServerTaskResponse
        try {
            resp = await setServerConfig({ config, servers: [sid] })
        } catch (e) {
            toast.error(`未能确认服务器 #${sid} 的配置下发结果`, {
                description: configError(e, "请检查节点状态，当前修改已保留。"),
            })
            return false
        }
        const confirmed = completeTaskResult(resp, [sid])
        if (!confirmed || !resp.success?.includes(sid)) {
            const reason = !confirmed
                ? "未能确认配置是否下发，请先核对节点状态。"
                : resp.offline?.includes(sid)
                  ? "Agent 未连接，配置未下发。请等待连接恢复后再试。"
                  : "配置发送失败，请检查 Agent 连接后重试。"
            toast.error(`服务器 #${sid} 的修改已保留`, { description: reason })
            return false
        }
        return true
    }

    const onSubmit = async (values: AgentConfig) => {
        if (submitting.current || blocked) return
        submitting.current = true
        try {
            const { hard_drive_partition_allowlist_raw, ...config } = values
            config.hard_drive_partition_allowlist = hard_drive_partition_allowlist_raw
                ? JSON.parse(hard_drive_partition_allowlist_raw)
                : undefined
            const payload = JSON.stringify(config)
            // A display-only edit must never reconfigure the Agent. If the second
            // request failed, retry only that request unless the Agent draft changed.
            const send =
                dispatched.current !== undefined
                    ? dispatched.current !== payload
                    : !home.changed || Object.keys(dirtyFields).length > 0
            if (send) {
                if (!(await sendAgent(payload))) return
                dispatched.current = payload
            }
            if (home.changed) {
                try {
                    await home.save()
                } catch {
                    toast.error(
                        dispatched.current
                            ? "监控配置已下发，首页网卡保存未确认"
                            : "首页网卡保存未确认",
                        {
                            description: "已保留选择，请再次提交。",
                        },
                    )
                    return
                }
            }
            toast.success(
                dispatched.current
                    ? home.changed
                        ? "监控配置已下发，首页网卡已保存。"
                        : `配置已下发到服务器 #${sid}，请稍后核对是否生效。`
                    : "首页网卡设置已保存",
            )
            setOpen(false)
            form.reset()
        } finally {
            submitting.current = false
        }
    }

    return (
        <>
            {loading ? (
                    <div className="items-center mx-1">
                        <DialogHeader>
                            <DialogTitle>Loading...</DialogTitle>
                            <DialogDescription />
                        </DialogHeader>
                    </div>
                ) : (
                    <ScrollArea className="max-h-[calc(100dvh-5rem)] p-3">
                        <div className="items-center mx-1">
                            <DialogHeader>
                                <DialogTitle>{t("EditServerConfig")}</DialogTitle>
                                <DialogDescription />
                            </DialogHeader>
                            {warned && (
                                <div role="status" className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-red-800 dark:text-red-200">
                                    <IssueList messages={messages} />
                                </div>
                            )}
                            <Form {...form}>
                                <form noValidate onSubmit={form.handleSubmit(onSubmit)} className="my-2">
                                    <fieldset disabled={isSubmitting} className="min-w-0 space-y-2">
                                        <FormField
                                            control={form.control}
                                            name="ip_report_period"
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormLabel title="ip_report_period">
                                                        {singleAgentConfigLabels.ip_report_period}
                                                    </FormLabel>
                                                    <FormControl>
                                                        <Input
                                                            type="number"
                                                            placeholder="0"
                                                            {...field}
                                                            value={field.value ?? ""}
                                                        />
                                                    </FormControl>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <FormField
                                            control={form.control}
                                            name="report_delay"
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormLabel title="report_delay">
                                                        {singleAgentConfigLabels.report_delay}
                                                    </FormLabel>
                                                    <FormControl>
                                                        <Input
                                                            type="number"
                                                            placeholder="0"
                                                            {...field}
                                                            value={field.value ?? ""}
                                                        />
                                                    </FormControl>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <FormField
                                            control={form.control}
                                            name="hard_drive_partition_allowlist_raw"
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormLabel title="hard_drive_partition_allowlist">
                                                        {
                                                            singleAgentConfigLabels.hard_drive_partition_allowlist
                                                        }
                                                    </FormLabel>
                                                    <FormControl>
                                                        <Textarea
                                                            className="resize-y"
                                                            {...field}
                                                            value={field.value ?? ""}
                                                        />
                                                    </FormControl>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <FormField
                                            control={form.control}
                                            name="nic_allowlist"
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormLabel title="nic_allowlist">
                                                        {singleAgentConfigLabels.nic_allowlist}
                                                    </FormLabel>
                                                    <FormControl>
                                                        <div role="group" aria-label="监控网卡">
                                                            <NetworkInterfacePicker
                                                                inventory={devices}
                                                                value={field.value}
                                                                onChange={(next) => {
                                                                    home.link(next)
                                                                    field.onChange(next)
                                                                }}
                                                            />
                                                        </div>
                                                    </FormControl>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        {openedNotice && (
                                            <NICChangeReminder sid={sid} eventID={openedNotice} />
                                        )}
                                        <HomeNetworkPicker draft={home} />
                                        {editingMonitoring && home.error && (
                                            <p
                                                role="status"
                                                className="text-xs leading-5 text-amber-800 dark:text-amber-300"
                                            >
                                                首页设置读取失败。提交将保留原首页范围，可展开「首页显示网卡」重试。
                                            </p>
                                        )}
                                        {home.needsChoice && (
                                            <p
                                                role="alert"
                                                className="text-xs leading-5 text-amber-800 dark:text-amber-300"
                                            >
                                                首页指定的网卡已取消监控。请在「首页显示网卡」中改选网卡或选择「全部」。
                                            </p>
                                        )}
                                        <ServerServicePicker key={sid} sid={sid} />
                                        {groupedBoolFields.map((group, idx) => (
                                            <div
                                                className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2"
                                                key={idx}
                                            >
                                                {group.map((field) => (
                                                    <FormField
                                                        key={field}
                                                        control={form.control}
                                                        name={field}
                                                        render={({ field: controllerField }) => (
                                                            <FormItem className="flex min-w-0 items-start gap-2 space-y-0">
                                                                <FormControl>
                                                                    <Checkbox
                                                                        className="mt-0.5 shrink-0"
                                                                        checked={
                                                                            !!controllerField.value
                                                                        }
                                                                        onCheckedChange={
                                                                            controllerField.onChange
                                                                        }
                                                                    />
                                                                </FormControl>
                                                                <FormLabel
                                                                    title={field}
                                                                    className="min-w-0 cursor-pointer text-sm leading-5"
                                                                >
                                                                    {singleAgentConfigLabels[field]}
                                                                </FormLabel>
                                                                <FormMessage />
                                                            </FormItem>
                                                        )}
                                                    />
                                                ))}
                                            </div>
                                        ))}
                                        <DialogFooter className="justify-end">
                                            <DialogClose asChild>
                                                <Button
                                                    type="button"
                                                    className="my-2"
                                                    variant="secondary"
                                                >
                                                    {t("Close")}
                                                </Button>
                                            </DialogClose>
                                            <Button
                                                type="submit"
                                                disabled={isSubmitting || blocked}
                                                className="my-2"
                                            >
                                                {isSubmitting ? "提交中…" : t("Submit")}
                                            </Button>
                                        </DialogFooter>
                                    </fieldset>
                                </form>
                            </Form>
                        </div>
                    </ScrollArea>
                )}
        </>
    )
}
