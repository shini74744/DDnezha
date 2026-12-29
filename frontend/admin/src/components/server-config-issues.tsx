import { useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"

const descriptions: Record<string, string> = {
    nic_empty: "监控网卡 · 未选中可统计的网卡，请手动勾选",
    nic_missing: "监控网卡 · 部分已选网卡未检测到，请检查名称或连接",
    nic_failed: "监控网卡 · 采集失败，请检查设备状态和读取权限",
    home_invalid: "首页显示网卡 · 已保存的设置无效，请重新选择",
    home_missing: "首页显示网卡 · 所选网卡未全部参与监控，请重新选择或改为全部",
    services_invalid: "服务选择 · 配置格式、服务编号或颜色无效",
    services_missing: "服务选择 · 已选服务有失效项，请重新选择",
    disk_failed: "监控磁盘分区 · 读取失败，请检查挂载路径和权限",
    disk_duplicate: "监控磁盘分区 · 路径重复，可能导致重复统计",
    connections_failed: "网络连接数 · 采集失败，请检查系统权限",
    processes_failed: "进程数 · 采集失败，请检查系统权限",
    gpu_failed: "GPU 监控 · 连续采集失败，请检查设备和驱动",
    temperature_failed: "温度监控 · 连续采集失败，请检查传感器和权限",
}

export function describeIssues(codes: string[] = []) {
    return codes
        .filter((code) => Object.prototype.hasOwnProperty.call(descriptions, code))
        .map((code) => descriptions[code])
}

export function ConfigWarningIcon() {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="pointer-events-none size-5 text-red-600 dark:text-red-400"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
        >
            <path d="M10.7 2h2.6l.8 2.3 1.9.8 2.2-1 1.7 1.7-1 2.2.8 1.9 2.3.8v2.6l-2.3.8-.8 1.9 1 2.2-1.7 1.7-2.2-1-1.9.8-.8 2.3h-2.6l-.8-2.3-1.9-.8-2.2 1-1.7-1.7 1-2.2-.8-1.9-2.3-.8v-2.6l2.3-.8.8-1.9-1-2.2 1.7-1.7 2.2 1 1.9-.8Z" />
            <path d="M12 7.5v5.1" strokeWidth="2.6" />
            <circle cx="12" cy="16.35" r="1.35" fill="currentColor" stroke="none" />
        </svg>
    )
}

export function IssueList({ messages }: { messages: string[] }) {
    return (
        <ol className="text-left text-xs leading-5">
            {messages.map((message, index) => (
                <li
                    key={message}
                    className="flex items-baseline gap-1.5 border-t border-current/15 py-1.5 first:border-t-0 first:pt-0 last:pb-0"
                >
                    <span
                        aria-hidden="true"
                        className="w-4 shrink-0 text-right font-medium tabular-nums opacity-70"
                    >
                        {index + 1}.
                    </span>
                    <span className="min-w-0 break-words">{message}</span>
                </li>
            ))}
        </ol>
    )
}

// Portal outside the scrollable table. Observe geometry only while open.
export function ConfigIssueTooltip({
    anchor,
    messages,
    id,
}: {
    anchor: HTMLElement
    messages: string[]
    id: string
}) {
    const box = useRef<HTMLDivElement>(null)
    const [position, setPosition] = useState<{ left: number; top: number }>()
    const messageKey = messages.join("\n")
    useLayoutEffect(() => {
        const place = () => {
            if (!box.current) return
            const rect = anchor.getBoundingClientRect()
            const { width, height } = box.current.getBoundingClientRect()
            const top = rect.top - height - 8
            setPosition({
                left: Math.max(
                    8,
                    Math.min(rect.left + (rect.width - width) / 2, innerWidth - width - 8),
                ),
                top:
                    top >= 8
                        ? top
                        : Math.max(8, Math.min(rect.bottom + 8, innerHeight - height - 8)),
            })
        }
        place()
        window.addEventListener("resize", place)
        window.addEventListener("scroll", place, true)
        return () => {
            window.removeEventListener("resize", place)
            window.removeEventListener("scroll", place, true)
        }
    }, [anchor, messageKey])
    return createPortal(
        <div
            id={id}
            ref={box}
            role="tooltip"
            style={position ?? { visibility: "hidden" }}
            className="pointer-events-none fixed z-[100] max-h-[calc(100dvh-16px)] w-max max-w-[min(20rem,calc(100vw-16px))] overflow-hidden rounded-lg border bg-popover px-3 py-2 text-popover-foreground shadow-lg"
        >
            <IssueList messages={messages} />
        </div>,
        document.body,
    )
}
