import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { RefreshCw, RotateCcw, Search, X } from "lucide-react"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"

// Reset only pagination when the query changes. Remounting the list also
// destroys confirmations opened while the search debounce was pending.
export function useReportPage(filters: string) {
    const [cursor, setCursor] = useState({ filters, page: 0 })
    const setPage = useCallback(
        (page: number) =>
            setCursor((current) => (current.filters === filters ? { filters, page } : current)),
        [filters],
    )
    if (cursor.filters !== filters) setCursor({ filters, page: 0 })
    return [cursor.filters === filters ? cursor.page : 0, setPage] as const
}

// Keep the clicked identity and version even if the row disappears on refresh.
export function useReportDialog<T extends object>() {
    const [selected, setSelected] = useState<T | null>(null)
    const [open, setOpen] = useState(false)
    const trigger = useRef<HTMLButtonElement | null>(null)
    function show(row: T, button: HTMLButtonElement) {
        trigger.current = button
        setSelected({ ...row })
        setOpen(true)
    }
    function restoreFocus(event: Event) {
        event.preventDefault()
        if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true })
    }
    return { selected, open, show, close: () => setOpen(false), restoreFocus }
}

export function ReportToolbar({
    initial = "",
    placeholder,
    onSearch,
    reset,
    filtered,
    children,
}: {
    initial?: string
    placeholder: string
    onSearch: (q: string) => void
    reset: () => void
    filtered: boolean
    children: ReactNode
}) {
    const [revision, setRevision] = useState(0)
    return (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ReportSearch
                key={revision}
                initial={revision ? "" : initial}
                placeholder={placeholder}
                onSearch={onSearch}
            />
            <div className="grid w-full min-w-0 grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
                {children}
                <Button
                    variant="outline"
                    type="button"
                    aria-label="重置筛选"
                    disabled={!filtered}
                    onClick={() => {
                        setRevision((v) => v + 1)
                        onSearch("")
                        reset()
                    }}
                    className="h-10 gap-1.5 px-3"
                >
                    <RotateCcw className="size-4" />
                    重置
                </Button>
            </div>
        </div>
    )
}

export function ReportHeader({
    title,
    total,
    refresh,
    loading,
    disabled = false,
}: {
    title: string
    total?: number
    refresh: () => void
    loading: boolean
    disabled?: boolean
}) {
    return (
        <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold">{title}</h3>
                {total != null && (
                    <span className="rounded-md border bg-muted/40 px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                        {total}
                    </span>
                )}
            </div>
            <Button variant="outline" size="sm" disabled={disabled || loading} onClick={refresh}>
                <RefreshCw className={"mr-1 size-4 " + (loading ? "animate-spin" : "")} />
                刷新
            </Button>
        </div>
    )
}

export function ReportPager({
    page,
    setPage,
    total,
    disabled = false,
}: {
    page: number
    setPage: (page: number) => void
    total?: number
    disabled?: boolean
}) {
    const pages = Math.ceil((total ?? 0) / 20)
    // A refreshed last page may become empty after another administrator's action.
    useEffect(() => {
        if (total != null && page > 0 && page >= pages) setPage(Math.max(0, pages - 1))
    }, [total, page, pages, setPage])
    if (pages <= 1 && page === 0) return null
    return (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums">
                {total != null && (
                    <>
                        第 {page + 1} / {Math.max(1, pages)} 页
                    </>
                )}
            </span>
            <div className="flex gap-2">
                <Button
                    variant="outline"
                    size="sm"
                    disabled={page === 0 || disabled}
                    onClick={() => setPage(page - 1)}
                >
                    上一页
                </Button>
                <Button
                    variant="outline"
                    size="sm"
                    disabled={page + 1 >= pages || disabled}
                    onClick={() => setPage(page + 1)}
                >
                    下一页
                </Button>
            </div>
        </div>
    )
}

function ReportSearch({
    initial = "",
    placeholder,
    onSearch,
}: {
    initial?: string
    placeholder: string
    onSearch: (value: string) => void
}) {
    const [value, setValue] = useState(initial)
    const [composing, setComposing] = useState(false)
    useEffect(() => {
        if (composing) return
        const t = window.setTimeout(() => onSearch(value.trim()), 280)
        return () => window.clearTimeout(t)
    }, [value, composing, onSearch])
    return (
        <div className="relative w-full min-w-0 sm:w-auto sm:min-w-56 sm:flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
                value={value}
                onChange={(e) => setValue(e.target.value)}
                maxLength={200}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                aria-label={placeholder}
                placeholder={placeholder}
                autoComplete="off"
                className="h-10 px-9"
            />
            {value && (
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="清空搜索"
                    className="absolute right-0 top-0 size-10"
                    onClick={() => {
                        setValue("")
                        onSearch("")
                    }}
                >
                    <X className="size-4" />
                </Button>
            )}
        </div>
    )
}

export function ReportFilter({
    label,
    value,
    options,
    onChange,
}: {
    label: string
    value: string
    options: Record<string, string>
    onChange: (value: string) => void
}) {
    return (
        <select
            className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm sm:flex-none"
            value={value}
            aria-label={label}
            onChange={(e) => onChange(e.target.value)}
        >
            {Object.entries(options).map(([key, text]) => (
                <option key={key} value={key}>
                    {text}
                </option>
            ))}
        </select>
    )
}

export function reportFilters(values: Record<string, string>) {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(values)) if (value) params.set(key, value)
    return params.size ? "&" + params.toString() : ""
}

export function ActivityBadge({ at }: { at: number }) {
    const age = Math.floor(Date.now() / 1000) - at
    return (
        <span
            className={
                "inline-block whitespace-nowrap rounded-md px-2 py-1 text-xs " +
                (age <= 120
                    ? "bg-amber-500/15 text-amber-800 dark:text-amber-200"
                    : age <= 86400
                      ? "bg-sky-500/10 text-sky-800 dark:text-sky-200"
                      : "bg-muted text-muted-foreground")
            }
        >
            {age <= 120 ? "近 2 分钟" : age <= 86400 ? "近 24 小时" : "历史记录"}
        </span>
    )
}
