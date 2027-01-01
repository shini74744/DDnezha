import { SSHSecurityButton } from "@/components/ssh-security-entry"
import { swrFetcher } from "@/api/api"
import { forceUpdateServer } from "@/api/server"
import { AgentCredentialSettings } from "@/components/agent-credential-settings"
import { BatchMoveServerIcon } from "@/components/batch-move-server-icon"
import { InstallCommandsMenu } from "@/components/install-commands"
import { NICReminderProvider } from "@/components/nic-change-reminder"
import { NoteMenu } from "@/components/note-menu"
import { ServerCard } from "@/components/server"
import { ServerConfigCard } from "@/components/server-config"
import { ServerConfigCardBatch } from "@/components/server-config-batch"
import { ServerDeleteButton } from "@/components/server-delete"
import { ServerOperationHistory } from "@/components/server-operation-history"
import { ServerSortDialog } from "@/components/server-sort-dialog"
import { ServerVisibilityBatch } from "@/components/server-visibility-batch"
import { TerminalButton } from "@/components/terminal-button"
import { Checkbox } from "@/components/ui/checkbox"
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table"
import { IconButton } from "@/components/xui/icon-button"
import { useAuth } from "@/hooks/useAuth"
import { useServer } from "@/hooks/useServer"
import { updateFeedback } from "@/lib/agent-task-result"
import { rowSignature, serverKey } from "@/lib/server-list"
import { selectableTableFeatures } from "@/lib/table"
import { cn, copyToClipboard } from "@/lib/utils"
import { ModelServerTaskResponse, ModelServer as Server } from "@/types"
import { ColumnDef, flexRender, useTable, type Row } from "@tanstack/react-table"
import { memo, useEffect, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import useSWR from "swr"

import "./server-layout.css"

function CopyableIP({ address }: { address: string }) {
    const { t } = useTranslation()
    const copy = async () => {
        try {
            if ((await copyToClipboard(address)) === false) throw new Error("Clipboard unavailable")
            toast.success(t("Copied"))
        } catch {
            toast.error(t("ClipboardCopyFailed"))
        }
    }

    return (
        <span
            role="button"
            tabIndex={0}
            aria-label={`${t("Copy")} ${address}`}
            className="cursor-pointer hover:text-blue-600 dark:hover:text-blue-400"
            onClick={copy}
            onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault()
                    if (!event.repeat) void copy()
                }
            }}
        >
            {address}
        </span>
    )
}

type ServerRowProps = {
    row: Row<typeof selectableTableFeatures, Server>
    selected: boolean
    signature: string
    columns: ColumnDef<typeof selectableTableFeatures, Server>[]
}

// TanStack can replace every row object on a single server update. Compare
// the actual display/editor inputs and selection, including group/role changes.
const ServerRow = memo(function ServerRow({ row, selected }: ServerRowProps) {
    return (
        <TableRow data-state={selected && "selected"}>
            {row.getVisibleCells().map((cell) => (
                <TableCell
                    key={cell.id}
                    data-column={cell.column.id}
                    className={cn(
                        "px-2 text-xsm whitespace-normal break-words",
                        cell.column.id === "select" && "w-12",
                        cell.column.id === "id" && "w-12",
                        cell.column.id === "groups" && "w-16",
                        cell.column.id === "enableDDNS" && "w-20",
                        cell.column.id === "hideForGuest" && "w-20",
                        cell.column.id === "note" && "w-16",
                        cell.column.id === "uuid" && "w-16",
                        cell.column.id === "actions" && "w-[336px]",
                    )}
                >
                    {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext(),
                    )}
                </TableCell>
            ))}
        </TableRow>
    )
}, (a, b) => a.row.id === b.row.id && a.selected === b.selected &&
    a.columns === b.columns && a.signature === b.signature)

export default function ServerPage() {
    const { t } = useTranslation()
    const { profile } = useAuth()
    const { data, mutate, error, isLoading } = useSWR<Server[]>("/api/v1/server", swrFetcher, {
        refreshInterval: 5000,
        revalidateOnFocus: true,
        revalidateOnReconnect: true,
    })
    const { serverGroups } = useServer()

    useEffect(() => {
        if (error)
            toast.error(t("Error"), {
                description: t("Results.ErrorFetchingResource", { error: error.message }),
            })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [error])

    // Stable cell components keep open editors mounted while the list refreshes.
    const columns = useMemo<ColumnDef<typeof selectableTableFeatures, Server>[]>(() => [
        {
            id: "select",
            header: ({ table }) => (
                <Checkbox
                    checked={
                        table.getIsAllPageRowsSelected() ||
                        (table.getIsSomePageRowsSelected() && "indeterminate")
                    }
                    onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
                    aria-label="Select all"
                />
            ),
            cell: ({ row }) => (
                <Checkbox
                    checked={row.getIsSelected()}
                    onCheckedChange={(value) => row.toggleSelected(!!value)}
                    aria-label="Select row"
                />
            ),
            enableHiding: false,
        },
        {
            header: "ID",
            accessorKey: "id",
            accessorFn: (row) => row.id,
        },
        {
            header: t("Name"),
            accessorKey: "name",
            accessorFn: (row) => row.name,
            cell: ({ row }) => {
                const s = row.original
                return <div className="server-text whitespace-normal break-words">{s.name}</div>
            },
        },
        {
            header: t("Group"),
            accessorKey: "groups",
            accessorFn: (row) => {
                return (
                    serverGroups
                        ?.filter((sg) => sg.servers?.includes(row.id))
                        .map((sg) => sg.group.id) || []
                )
            },
        },
        {
            id: "owner",
            header: t("Owner"),
            // Backend Server.MarshalJSON always emits owner.id; username is
            // omitted for uid=0 (legacy global agent secret) and for users
            // that no longer exist. Render uid=0 as "Global Agent" and a
            // missing username as "Unknown user (#id)" so deleted-user rows
            // stay debuggable instead of silently appearing ownerless.
            accessorFn: (row) => {
                if (!row.owner) return ""
                if (row.owner.id === 0) return t("GlobalAgent")
                return row.owner.username || t("UnknownUser", { id: row.owner.id })
            },
            cell: ({ row }) => {
                const owner = row.original.owner
                if (!owner) {
                    return <span className="text-muted-foreground">-</span>
                }
                if (owner.id === 0) {
                    return <span>{t("GlobalAgent")}</span>
                }
                const label = owner.username || t("UnknownUser", { id: owner.id })
                return (
                    <div
                        className="max-w-32 whitespace-normal break-words"
                        title={`uid=${owner.id}`}
                    >
                        {label}
                    </div>
                )
            },
        },
        {
            id: "ip",
            header: "IP",
            cell: ({ row }) => {
                const ip = row.original.geoip?.ip
                return (
                    <div className="server-text whitespace-normal break-words">
                        {ip?.ipv4_addr && <CopyableIP address={ip.ipv4_addr} />}
                        {ip?.ipv4_addr && ip.ipv6_addr && "/"}
                        {ip?.ipv6_addr && <CopyableIP address={ip.ipv6_addr} />}
                    </div>
                )
            },
        },
        {
            header: t("Version"),
            accessorKey: "host.version",
            accessorFn: (row) => row.host?.version || t("Unknown"),
        },
        {
            header: t("EnableDDNS"),
            accessorKey: "enableDDNS",
            accessorFn: (row) => row.enable_ddns ?? false,
        },
        {
            header: t("HideForGuest"),
            accessorKey: "hideForGuest",
            accessorFn: (row) => row.hide_for_guest ?? false,
        },
        {
            id: "note",
            header: t("Note"),
            cell: ({ row }) => {
                const s = row.original
                return <NoteMenu note={{ private: s.note, public: s.public_note }} />
            },
        },
        {
            id: "uuid",
            header: "密钥",
            cell: ({ row }) => {
                const s = row.original
                return <InstallCommandsMenu uuid={s.uuid} serverName={s.name} uuidActions />
            },
        },
        {
            id: "actions",
            header: t("Actions"),
            cell: ({ row }) => {
                const s = row.original
                return (
                    <div className="flex min-w-[320px] flex-nowrap gap-2">
                        <ServerCard mutate={mutate} data={s} />
                        <TerminalButton id={s.id} />
                        <ServerConfigCard sid={s.id} variant="outline" />
                        <InstallCommandsMenu uuid={s.uuid} iconOnly variant="outline" />
                        <ServerDeleteButton ids={[s.id]} onUpdated={() => mutate()} />
                        {profile?.role === 0 && (
                            <ServerOperationHistory
                                server={{
                                    server_uuid: s.uuid || "",
                                    server_id: s.id,
                                    server_name: s.name,
                                }}
                            />
                        )}
                    </div>
                )
            },
        },
    ], [mutate, profile?.role, serverGroups, t])

    const dataCache = useMemo(() => {
        return data ?? []
    }, [data])

    const table = useTable({
        features: selectableTableFeatures,
        data: dataCache,
        columns,
        getRowId: serverKey,
    })

    // New rows may be inserted anywhere. Keep selections tied to machine IDs,
    // and discard deleted IDs so a later replacement is never selected for a batch action.
    useEffect(() => {
        const currentIDs = new Set(dataCache.map(serverKey))
        table.setRowSelection(previous => {
            const entries = Object.entries(previous).filter(([id]) => currentIDs.has(id))
            return entries.length === Object.keys(previous).length ? previous : Object.fromEntries(entries)
        })
    }, [dataCache, table])

    const selectedRows = table.getSelectedRowModel().rows
    // Invalidate any outstanding batch confirmation if the actual targets change.
    const selectionKey = JSON.stringify(selectedRows.map(row => row.id).sort())
    const signatures = useMemo(() => dataCache.map(rowSignature), [dataCache])

    return (
        <NICReminderProvider>
            <div className="server-page w-full min-w-0 px-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between w-full gap-3 mt-6 mb-4">
                    <div className="flex items-center gap-3">
                        <h1 className="text-3xl font-bold tracking-tight">{t("Server")}</h1>
                        {profile?.role === 0 && <ServerOperationHistory />}
                    </div>
                    <div className="flex gap-2 flex-wrap shrink-0">
                        <ServerDeleteButton selectionKey={selectionKey}
                            ids={selectedRows.map((r) => r.original.id)}
                            onUpdated={() => mutate()}
                        />
                        <ServerVisibilityBatch key={"visibility:" + selectionKey}
                            servers={selectedRows.map((r) => r.original)}
                            onUpdated={() => mutate()}
                        />
                        {profile?.role === 0 && (
                            <ServerSortDialog servers={dataCache} mutate={mutate} />
                        )}
                        {profile?.role === 0 && <SSHSecurityButton user={profile.id} />}
                        <IconButton
                            icon="update"
                            onClick={async () => {
                                const id = selectedRows.map((r) => r.original.id)
                                if (id.length < 1) {
                                    toast.error(t("Error"), {
                                        description: t("Results.SelectAtLeastOneServer"),
                                    })
                                    return
                                }

                                let resp: ModelServerTaskResponse
                                try {
                                    resp = await forceUpdateServer(id)
                                } catch (e) {
                                    toast.error("未能确认更新指令是否下发", {
                                        description: e instanceof Error && e.message && !(e instanceof TypeError)
                                            ? e.message
                                            : "请检查网络及节点状态后再试。",
                                    })
                                    return
                                }
                                const feedback = updateFeedback(resp, id)
                                toast[feedback.level](feedback.title, { description: feedback.description })
                            }}
                        />
                        <BatchMoveServerIcon key={"move:" + selectionKey} serverIds={selectedRows.map((r) => r.original.id)} />
                        <ServerConfigCardBatch key={"config:" + selectionKey}
                            sid={selectedRows.map((r) => r.original.id)}
                            className="shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] bg-yellow-600 text-white hover:bg-yellow-500 dark:hover:bg-yellow-700 rounded-lg"
                        />
                        {profile?.role === 0 && <AgentCredentialSettings />}
                        <InstallCommandsMenu className="shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] bg-blue-700 text-white hover:bg-blue-600 dark:hover:bg-blue-800 rounded-lg" />
                    </div>
                </div>
                <p className="mb-2 text-xs text-muted-foreground xl:hidden">
                    表格可左右滑动，查看完整信息和操作按钮
                </p>
                <div
                    className="server-list-scroll rounded-md border"
                    role="region"
                    aria-label="服务器列表，可左右滑动"
                    tabIndex={0}
                >
                    <Table className="server-list-table w-full table-fixed">
                        <TableHeader className="sticky top-0 bg-background z-10">
                            {table.getHeaderGroups().map((headerGroup) => (
                                <TableRow key={headerGroup.id}>
                                    {headerGroup.headers.map((header) => {
                                        return (
                                            <TableHead
                                                key={header.id}
                                                data-column={header.column.id}
                                                className={cn(
                                                    "px-2 text-sm leading-tight whitespace-normal break-words",
                                                    header.column.id === "select" && "w-12",
                                                    header.column.id === "id" && "w-12",
                                                    header.column.id === "groups" && "w-16",
                                                    header.column.id === "enableDDNS" && "w-20",
                                                    header.column.id === "hideForGuest" && "w-20",
                                                    header.column.id === "note" && "w-16",
                                                    header.column.id === "uuid" && "w-16",
                                                    header.column.id === "actions" && "w-[336px]",
                                                )}
                                            >
                                                {header.isPlaceholder
                                                    ? null
                                                    : flexRender(
                                                          header.column.columnDef.header,
                                                          header.getContext(),
                                                      )}
                                            </TableHead>
                                        )
                                    })}
                                </TableRow>
                            ))}
                        </TableHeader>
                        <TableBody>
                            {isLoading ? (
                                <TableRow>
                                    <TableCell
                                        colSpan={columns.length}
                                        className="h-24 text-center"
                                    >
                                        {t("Loading")}...
                                    </TableCell>
                                </TableRow>
                            ) : table.getRowModel().rows?.length ? (
                                table.getRowModel().rows.map((row) => (
                                    <ServerRow
                                        key={row.id}
                                        row={row}
                                        columns={columns}
                                        selected={row.getIsSelected()}
                                        signature={signatures[row.index]}
                                    />
                                ))
                            ) : (
                                <TableRow>
                                    <TableCell
                                        colSpan={columns.length}
                                        className="h-24 text-center"
                                    >
                                        {t("NoResults")}
                                    </TableCell>
                                </TableRow>
                            )}
                        </TableBody>
                    </Table>
                </div>
            </div>
        </NICReminderProvider>
    )
}
