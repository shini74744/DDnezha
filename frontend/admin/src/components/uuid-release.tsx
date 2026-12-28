import { FetcherMethod, fetcher } from "@/api/api"
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useReportDialog } from "@/components/agent-report-filters"
import { Button } from "@/components/ui/button"
import { Loader2, ShieldCheck } from "lucide-react"
import { useRef, useState } from "react"
import { useSWRConfig } from "swr"

type ReleaseTarget = {
    uuid: string
    name: string
    block_version: number
    released_at: number
}

export function useUUIDRelease() {
    const { mutate } = useSWRConfig()
    const { selected, open, show, close, restoreFocus } = useReportDialog<ReleaseTarget>()
    const [pending, setPending] = useState(false)
    const [done, setDone] = useState(false)
    const [error, setError] = useState("")
    const sending = useRef(false)
    const release = async () => {
        if (!open || !selected || sending.current || done) return
        sending.current = true
        setPending(true)
        setError("")
        try {
            await fetcher(FetcherMethod.POST, "/api/v1/waf/release-uuid", {
                uuid: selected.uuid,
                block_version: selected.block_version,
            })
            setDone(true)
            void mutate(
                (key) =>
                    typeof key === "string" &&
                    [
                        "/api/v1/waf/unknown-reports",
                        "/api/v1/waf/credentials",
                        "/api/v1/waf/deleted-servers",
                        "/api/v1/waf/uuid-blacklist",
                        "/api/v1/server/operations",
                    ].some((prefix) => key.startsWith(prefix)),
            ).catch(() => undefined)
        } catch (e) {
            setError(e instanceof Error ? e.message : "放行失败，请刷新后重试")
        } finally {
            sending.current = false
            setPending(false)
        }
    }
    const releaseButton = (row: ReleaseTarget) => {
        if (
            row.released_at ||
            (done && selected?.uuid === row.uuid && selected.block_version === row.block_version)
        )
            return null
        return (
            <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 gap-1 px-2 text-xs"
                disabled={!row.block_version}
                aria-haspopup="dialog"
                onClick={(e) => {
                    setError("")
                    setDone(false)
                    show(row, e.currentTarget)
                }}
            >
                <ShieldCheck className="size-3.5" />
                解除 UUID 封禁
            </Button>
        )
    }
    const releaseDialog = (
        <AlertDialog open={open} onOpenChange={(next) => !next && !sending.current && close()}>
            <AlertDialogContent
                tone={done ? "success" : "confirm"}
                onCloseAutoFocus={restoreFocus}
                className="max-h-[85dvh] w-[calc(100vw_-_2rem)] max-w-md overflow-y-auto rounded-lg p-4 sm:p-6"
            >
                <AlertDialogHeader>
                    <AlertDialogTitle>
                        {done ? "UUID 封禁已解除" : "确认解除 UUID 封禁？"}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                        {done
                            ? "黑名单已解除，删除记录和历史上报仍然保留。"
                            : "仅解除此 UUID 的封禁，不会更换密钥或解除 IP 封禁。只接受配对一致的认证信息。"}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="min-w-0 rounded-md border p-3 text-sm">
                    <p className="break-words font-medium">
                        {selected?.name || "已删除节点"}
                    </p>
                    <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                        {selected?.uuid}
                    </p>
                </div>
                <p className="text-sm leading-6 text-muted-foreground">
                    节点下次携带有效密钥连接时可重新注册；不会恢复原 ID、配置或监控历史。已卸载的
                    Agent 需要重新安装。
                </p>
                {error && (
                    <p role="alert" className="break-words text-sm text-destructive">
                        {error}
                    </p>
                )}
                <AlertDialogFooter className="gap-2">
                    <Button variant="outline" onClick={close} disabled={pending}>
                        {done ? "关闭" : "取消"}
                    </Button>
                    {!done && (
                        <Button onClick={() => void release()} disabled={pending}>
                            {pending && <Loader2 className="mr-1 size-4 animate-spin" />}
                            {pending ? "正在放行…" : "确认放行"}
                        </Button>
                    )}
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
    return { releaseButton, releaseDialog }
}
