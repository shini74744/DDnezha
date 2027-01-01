import { reassignServerIDs, updateServerOrder } from "@/api/server"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog"
import { IconButton } from "@/components/xui/icon-button"
import { mergeServerOrder, sameOrder, serverKey } from "@/lib/server-list"
import { useServerOrderDrag } from "@/hooks/use-server-order-drag"
import { ModelServer } from "@/types"
import { ArrowDown, ArrowLeft, ArrowUp, GripVertical, ListRestart, LocateFixed, Search, X } from "lucide-react"
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { KeyedMutator } from "swr"

interface ServerSortDialogProps {
    servers: ModelServer[]
    mutate: KeyedMutator<ModelServer[]>
}

export function reorderServers(
    current: ModelServer[],
    draggedID: number,
    targetID: number,
    after: boolean,
): ModelServer[] {
    if (draggedID === targetID) return current
    const from = current.findIndex((server) => server.id === draggedID)
    if (from < 0 || !current.some((server) => server.id === targetID)) return current
    const next = [...current]
    const [moved] = next.splice(from, 1)
    const targetIndex = next.findIndex((server) => server.id === targetID)
    next.splice(targetIndex + (after ? 1 : 0), 0, moved)
    return next
}

export function moveServerToPosition(current: ModelServer[], id: number, position: number): ModelServer[] {
    if (!Number.isInteger(position) || position < 1 || position > current.length) return current
    const from = current.findIndex(server => server.id === id)
    if (from < 0 || from === position - 1) return current
    return reorderServers(current, id, current[position - 1].id, from < position - 1)
}

// The grip is pointer-driven. Prevent a native fling from swallowing the next
// tap after a drag, without intercepting scrolls anywhere else on the row.
function bindGripTouch(grip: HTMLSpanElement | null) {
    if (!grip) return
    const start = (event: TouchEvent) => {
        if (event.touches.length === 1 && event.cancelable) event.preventDefault()
    }
    grip.addEventListener("touchstart", start, { passive: false })
    return () => grip.removeEventListener("touchstart", start)
}

function matchesName(name: string, term: string) {
    if (name.includes(term)) return true
    // Keep numeric searches contiguous so 12 does not match 102.
    if (/^\d+$/.test(term)) return false
    let offset = 0
    for (const char of term) {
        const found = name.indexOf(char, offset)
        if (found < 0) return false
        offset = found + char.length
    }
    return true
}

export function filterSortableServers(current: ModelServer[], search: string) {
    const terms = search.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean)
    const rows = current.map((server, index) => ({ server, index }))
    if (!terms.length) return rows
    return rows.filter(({ server }) => {
        const name = (server.name ?? "").normalize("NFKC").toLowerCase()
        const id = String(server.id)
        return terms.every(term => id.includes(term) || matchesName(name, term))
    })
}

function ServerPositionInput({ server, total, busy, onMove }: {
    server: ModelServer; total: number; busy: boolean; onMove: (position: number) => void
}) {
    const { t } = useTranslation()
    const [value, setValue] = useState("")
    const [editing, setEditing] = useState(false)
    const inputRef = useRef<HTMLInputElement>(null)
    const triggerRef = useRef<HTMLButtonElement>(null)
    const editorRef = useRef<HTMLDivElement>(null)
    const restoreFocus = useRef(false)
    useEffect(() => {
        if (editing) inputRef.current?.focus({ preventScroll: true })
        else if (restoreFocus.current) {
            restoreFocus.current = false
            triggerRef.current?.focus({ preventScroll: true })
        }
    }, [editing])
    useEffect(() => {
        if (!editing) return
        const outside = (event: PointerEvent) => {
            if (editorRef.current?.contains(event.target as Node)) return
            restoreFocus.current = false
            setEditing(false); setValue("")
        }
        document.addEventListener("pointerdown", outside, true)
        return () => document.removeEventListener("pointerdown", outside, true)
    }, [editing])
    const close = (focusTrigger = false) => {
        restoreFocus.current = focusTrigger
        setEditing(false)
        setValue("")
    }
    const apply = () => {
        if (busy || !value.trim()) return
        const position = Number(value)
        if (!Number.isInteger(position) || position < 1 || position > total) {
            toast.error(t("ServerPositionInvalid", { total })); return
        }
        onMove(position); close(true)
    }
    return <div ref={editorRef} className="flex items-center gap-1" data-position-editor={editing || undefined}
        onPointerDown={event => event.stopPropagation()}
        onKeyDown={event => { if (editing && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true) } }}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close() }}>
        {editing ? <>
            <input ref={inputRef} type="number" inputMode="numeric" min={1} max={total} step={1} value={value} disabled={busy}
                placeholder={t("ServerPositionPlaceholder")} aria-label={t("ServerPositionInput", { name: server.name })}
                className="h-9 w-14 min-w-0 rounded-md border bg-background px-1.5 text-center text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                onChange={event => setValue(event.target.value)}
                onKeyDown={event => {
                    if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); apply() }
                }}/>
            <Button type="button" size="sm" variant="outline" className="h-9 px-2" disabled={busy || !value.trim()}
                aria-label={t("ServerPositionApply", { name: server.name })} onClick={apply}>{t("ServerMoveTo")}</Button>
        </> : <Button ref={triggerRef} type="button" size="sm" variant="outline" className="h-9 w-14 px-2" disabled={busy}
            aria-label={t("ServerPositionInput", { name: server.name })} aria-expanded={false}
            onClick={() => setEditing(true)}>{t("ServerPositionPlaceholder")}</Button>}
    </div>
}

const SortRowDetails = memo(function SortRowDetails({
    server, index, total, busy, showLocate, located, onLocate, onMove,
}: {
    server: ModelServer
    index: number
    total: number
    busy: boolean
    showLocate: boolean
    located: boolean
    onLocate: (id: number, showAll: boolean) => void
    onMove: (id: number, position: number) => void
}) {
    const { t } = useTranslation()
    return (
        <>
            <div className="min-w-0 flex-1">
                <span className="break-all font-medium">{server.name}</span>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span>ID {server.id}</span>
                    {showLocate && (
                        <Button type="button" variant="ghost" size="sm"
                            className="-my-1 h-6 gap-1 rounded-md bg-primary/5 px-1.5 text-xs font-medium text-primary hover:bg-primary/15 hover:text-primary max-sm:h-7"
                            disabled={busy}
                            aria-label={t("ServerSortLocateName", { name: server.name, id: server.id })}
                            onClick={() => onLocate(server.id, true)}>
                            <LocateFixed aria-hidden="true" className="h-3.5 w-3.5" />
                            {t("ServerSortLocate")}
                        </Button>
                    )}
                    {located && <LocateFixed aria-hidden="true" className="h-3.5 w-3.5 text-primary" />}
                </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 max-sm:col-span-2 max-sm:col-start-2 max-sm:justify-start max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11">
                <ServerPositionInput server={server} total={total} busy={busy}
                    onMove={position => onMove(server.id, position)}/>
                <Button
                    size="icon"
                    variant="ghost"
                    className="h-9 w-9"
                    draggable={false}
                    disabled={busy || index === 0}
                    aria-label={t("ServerMoveUp", { name: server.name })}
                    title={t("ServerMoveUp", { name: server.name })}
                    onClick={() => onMove(server.id, index)}
                >
                    <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                    size="icon"
                    variant="ghost"
                    className="h-9 w-9"
                    draggable={false}
                    disabled={busy || index === total - 1}
                    aria-label={t("ServerMoveDown", { name: server.name })}
                    title={t("ServerMoveDown", { name: server.name })}
                    onClick={() => onMove(server.id, index + 2)}
                >
                    <ArrowDown className="h-4 w-4" />
                </Button>
            </div>
        </>
    )
})

export const ServerSortDialog = memo(function ServerSortDialog({ servers, mutate }: ServerSortDialogProps) {
    const { t } = useTranslation()
    const [open, setOpen] = useState(false)
    const [ordered, setOrdered] = useState<ModelServer[]>(servers)
    const [baseline, setBaseline] = useState(servers)
    const [listChanged, setListChanged] = useState(false)
    const [renderLimit, setRenderLimit] = useState(16)
    const [search, setSearch] = useState("")
    const [locatedID, setLocatedID] = useState<number | null>(null)
    const scrollTarget = useRef<number | null>(null)
    const searchRef = useRef<HTMLInputElement>(null)
    const filtered = locatedID === null && search.trim() !== ""
    const matches = useMemo(() => {
        if (!filtered) return null
        return new Set(filterSortableServers(ordered, search).map(row => row.server.id))
    }, [ordered, filtered, search])
    const visibleCount = matches?.size ?? ordered.length
    const [saving, setSaving] = useState(false)
    const [reassigning, setReassigning] = useState(false)
    const submitting = useRef(false)
    const busy = saving || reassigning
    const changed = !sameOrder(ordered, baseline)
    const drag = useServerOrderDrag(open && !busy, (id, targetID, after) => {
        setOrdered((current) => reorderServers(current, id, targetID, after))
    })
    const interactionBusy = busy || drag.preview !== null

    // Center only on an explicit jump, never during dragging or list refreshes.
    useLayoutEffect(() => {
        const list = drag.listRef.current
        const id = scrollTarget.current
        if (!list || id === null) return
        scrollTarget.current = null
        const row = list.querySelector<HTMLElement>(`[data-sort-server="${id}"]`)
        if (!row) return
        const rect = row.getBoundingClientRect()
        list.scrollTop += rect.top - list.getBoundingClientRect().top - (list.clientHeight - rect.height) / 2
        row.focus({ preventScroll: true })
    }, [drag.listRef, locatedID, matches])

    const cancelDrag = drag.cancel
    const jumpToServer = useCallback((id: number, showAll: boolean) => {
        cancelDrag()
        scrollTarget.current = id
        setLocatedID(showAll ? id : null)
    }, [cancelDrag])

    // Keep the draft and focus through ordinary metric polls. Merge changes to
    // the roster before the user can confirm a stale order.
    useLayoutEffect(() => {
        if (!open || busy || servers === baseline) return
        if (!sameOrder(servers, baseline)) {
            cancelDrag()
            setListChanged(true)
            const located = baseline.find(server => server.id === locatedID)
            if (located && !servers.some(server => serverKey(server) === serverKey(located))) {
                setLocatedID(null)
                scrollTarget.current = null
            }
        }
        setOrdered(changed ? mergeServerOrder(ordered, servers) : servers)
        setBaseline(servers)
    }, [servers, baseline, ordered, changed, open, busy, cancelDrag, locatedID])

    // Paint the first screen immediately. Grow the list in small batches,
    // never removing already rendered rows while scrolling or dragging.
    const renderAll = useCallback(() => setRenderLimit(Infinity), [])
    useEffect(() => {
        if (!open || renderLimit >= ordered.length) return
        const frame = requestAnimationFrame(() => {
            // Keep the remaining mounts interruptible by search and pointer input.
            startTransition(() => setRenderLimit(limit => limit + 56))
        })
        return () => cancelAnimationFrame(frame)
    }, [open, renderLimit, ordered.length])

    const handleOpenChange = (next: boolean) => {
        if (submitting.current || reassigning) return
        if (next) {
            setOrdered(servers)
            setBaseline(servers)
            setListChanged(false)
            setRenderLimit(servers.length > 60 ? 16 : Infinity)
            setSearch("")
            setLocatedID(null)
            scrollTarget.current = null
            drag.cancel()
        }
        if (!next) drag.cancel()
        setOpen(next)
    }
    const changeSearch = (value: string) => {
        drag.cancel()
        setLocatedID(null)
        scrollTarget.current = null
        renderAll()
        setSearch(value)
        if (drag.listRef.current) drag.listRef.current.scrollTop = 0
    }
    const moveTo = useCallback((id: number, position: number) => {
        renderAll()
        setOrdered(current => moveServerToPosition(current, id, position))
    }, [renderAll])
    const saveOrder = async () => {
        if (submitting.current || !changed) return
        submitting.current = true
        setSaving(true)
        try {
            await updateServerOrder(ordered.map((server) => server.id))
            setOpen(false)
            toast.success(t("ServerOrderSaved"))
            try {
                await mutate()
            } catch {
                toast.warning(t("ServerOrderRefreshFailed"))
            }
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error))
        } finally {
            setSaving(false)
            submitting.current = false
        }
    }
    const assignSystemIDs = async () => {
        if (submitting.current) return
        submitting.current = true
        setReassigning(true)
        try {
            await reassignServerIDs(ordered.map((server) => server.id))
            toast.success(t("Done"), { description: t("ServerIDReassignRestarting") })
            setOpen(false)
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error))
            setReassigning(false)
        } finally {
            submitting.current = false
        }
    }
    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>
                <IconButton icon="menu" title={t("ServerSort")} aria-label={t("ServerSort")} />
            </DialogTrigger>
            <DialogContent className="flex max-h-[92dvh] w-[calc(100%-1rem)] flex-col overflow-hidden rounded-lg p-4 sm:max-w-xl sm:p-6"
                onEscapeKeyDown={event => { if ((event.target as HTMLElement)?.closest('[data-position-editor="true"]')) event.preventDefault() }}>
                <DialogHeader className="shrink-0">
                    <DialogTitle>{t("ServerSort")}</DialogTitle>
                    <DialogDescription>{t("ServerSortHint")}</DialogDescription>
                </DialogHeader>
                <div className="shrink-0 space-y-1.5">
                    <div className="relative">
                        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input ref={searchRef} type="search" value={search} disabled={interactionBusy}
                            aria-label={t("ServerSortSearch")} placeholder={t("ServerSortSearch")}
                            aria-describedby="server-sort-search-hint" className="pl-9 pr-10 [&::-webkit-search-cancel-button]:appearance-none"
                            onChange={event => changeSearch(event.target.value)} />
                        {search && <Button type="button" variant="ghost" size="icon"
                            className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                            disabled={interactionBusy} aria-label={t("ServerSortSearchClear")}
                            onClick={() => { changeSearch(""); searchRef.current?.focus() }}>
                            <X aria-hidden="true" className="h-4 w-4" />
                        </Button>}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                        <p id="server-sort-search-hint" role="status" className="text-xs text-muted-foreground">
                            {locatedID === null
                                ? t("ServerSortSearchHint", { count: visibleCount, total: ordered.length })
                                : t("ServerSortLocated", { id: locatedID, total: ordered.length })}
                        </p>
                        {locatedID !== null && (
                            <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 px-2 text-xs"
                                disabled={interactionBusy} onClick={() => jumpToServer(locatedID, false)}>
                                <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
                                {t("ServerSortBack")}
                            </Button>
                        )}
                    </div>
                </div>
                {listChanged && (
                    <p className="text-xs text-muted-foreground" role="status">
                        {t("ServerSortListUpdated")}
                    </p>
                )}
                <fieldset className="contents" disabled={interactionBusy}>
                <div
                    ref={drag.listRef}
                    className="min-h-0 space-y-2 overflow-y-auto overscroll-contain scroll-auto pr-1"
                    aria-label={t("ServerManualList")}
                    onPointerDownCapture={renderLimit < ordered.length ? renderAll : undefined}
                    onKeyDownCapture={renderLimit < ordered.length ? renderAll : undefined}
                    onPointerMove={drag.onPointerMove}
                    onPointerUp={drag.onPointerUp}
                    onPointerCancel={drag.onPointerCancel}
                    onLostPointerCapture={drag.onLostPointerCapture}
                    onWheel={drag.onWheel}
                    onScroll={drag.onScroll}
                >
                    {visibleCount === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{t("ServerSortSearchEmpty")}</p>}
                    {ordered.slice(0, renderLimit).map((server, index) => {
                        if (matches && !matches.has(server.id)) return null
                        return <div
                            key={serverKey(server)}
                            data-sort-server={server.id}
                            data-located={locatedID === server.id || undefined}
                            tabIndex={-1}
                            draggable={false}
                            onDragStart={(event) => event.preventDefault()}
                            onPointerDown={(event) => drag.onPointerDown(event, server.id)}
                            data-dragging={drag.preview?.id === server.id || undefined}
                            className="relative flex cursor-grab select-none items-center gap-2 rounded-lg border bg-background p-3 active:cursor-grabbing data-[dragging]:border-primary data-[dragging]:opacity-50 data-[located]:border-primary data-[located]:bg-primary/10 data-[located]:ring-1 data-[located]:ring-inset data-[located]:ring-primary max-sm:grid max-sm:grid-cols-[24px_20px_minmax(0,1fr)]"
                        >
                            {drag.preview?.target?.id === server.id &&
                                drag.preview.id !== server.id && (
                                    <span
                                        data-sort-drop={
                                            drag.preview.target.after ? "after" : "before"
                                        }
                                        className={`pointer-events-none absolute -left-px -right-px z-10 h-0.5 rounded bg-emerald-500 ${drag.preview.target.after ? "-bottom-1.5" : "-top-1.5"}`}
                                    />
                                )}
                            <span ref={bindGripTouch} data-sort-handle className="touch-none shrink-0 p-1">
                                <GripVertical className="h-4 w-4 text-muted-foreground" />
                            </span>
                            <span
                                className="min-w-5 shrink-0 text-sm text-muted-foreground"
                                data-sort-position
                            >
                                {index + 1}
                            </span>
                            <SortRowDetails
                                server={server} index={index} total={ordered.length}
                                busy={busy} showLocate={filtered}
                                located={locatedID === server.id} onLocate={jumpToServer} onMove={moveTo}
                            />
                        </div>
                    })}
                </div>
                </fieldset>
                <div className="shrink-0 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                    {t("ServerIDReassignHint")}
                </div>
                <DialogFooter className="shrink-0 gap-2 sm:justify-between">
                    <AlertDialog key={JSON.stringify(baseline.map(serverKey))}>
                        <AlertDialogTrigger asChild>
                            <Button
                                variant="destructive"
                                className="h-auto min-h-10 whitespace-normal text-left"
                                disabled={interactionBusy || !ordered.length}
                            >
                                <ListRestart className="mr-2 h-4 w-4 shrink-0" />
                                {t("ServerIDReassign")}
                            </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent tone="warning">
                            <AlertDialogHeader>
                                <AlertDialogTitle>
                                    {t("ServerIDReassignConfirmTitle")}
                                </AlertDialogTitle>
                                <AlertDialogDescription>
                                    {t("ServerIDReassignConfirm")}
                                </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                                <AlertDialogAction
                                    onClick={assignSystemIDs}
                                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                >
                                    {t("Confirm")}
                                </AlertDialogAction>
                            </AlertDialogFooter>
                        </AlertDialogContent>
                    </AlertDialog>
                    <Button
                        onClick={saveOrder}
                        disabled={interactionBusy || !changed || !ordered.length}
                    >
                        {saving ? t("Loading") : t("Save")}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}, (a, b) => a.mutate === b.mutate && sameOrder(a.servers, b.servers)
    && a.servers.every((server, index) => server.name === b.servers[index].name))
