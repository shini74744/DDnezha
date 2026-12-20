import { batchMoveServer } from "@/api/server"
import { Button, ButtonProps } from "@/components/ui/button"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import { IconButton } from "@/components/xui/icon-button"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Textarea } from "./ui/textarea"

interface BatchMoveServerIconProps extends ButtonProps {
    serverIds: number[]
}

export const BatchMoveServerIcon: React.FC<BatchMoveServerIconProps> = ({
    serverIds,
    ...props
}) => {
    const { t } = useTranslation()
    const [open, setOpen] = useState(false)
    const [target, setTarget] = useState("")
    const [sending, setSending] = useState(false)
    const toUserId = Number(target)
    const valid = /^\d+$/.test(target) && Number.isSafeInteger(toUserId) && toUserId > 0

    const onSubmit = async () => {
        if (sending || !valid) return
        setSending(true)
        let results
        try {
            results = await batchMoveServer({
                ids: serverIds,
                to_user: toUserId,
            })
        } catch (e) {
            toast.error(t("Error"), {
                description: e instanceof Error && e.message ? e.message : t("Results.UnExpectedError"),
            })
            return
        } finally {
            setSending(false)
        }
        const missingIds = new Set(serverIds)
        if (!Array.isArray(results) ||
            !results.every((r) => r && missingIds.delete(r.server_id)) || missingIds.size) {
            toast.error("服务器转移结果不完整，请先到「服务器转移」核对进度。")
            return
        }

        // The backend now responds per-server; render a structured summary
        // instead of "Done" so the operator can see which ids hit a snag
        // (DisableCommandExecute / already_transferring / etc). Pending ids
        // remain async — watching /ws/transfer or the Transfers page will
        // surface their terminal state.
        const pending = results.filter((r) => r.status === "pending").length
        const denied = results.filter((r) => r.status === "permission_denied").length
        const dup = results.filter((r) => r.status === "already_transferring").length
        const missing = results.filter((r) => r.status === "server_not_found").length
        const same = results.filter((r) => r.status === "same_owner").length
        const tooOld = results.filter((r) => r.status === "agent_too_old").length
        const unknown = results.length - pending - denied - dup - missing - same - tooOld

        const parts: string[] = []
        if (pending) parts.push(t("Transfer.PendingCount", { count: pending }))
        if (denied) parts.push(t("Transfer.PermissionDeniedCount", { count: denied }))
        if (dup) parts.push(t("Transfer.AlreadyTransferringCount", { count: dup }))
        if (missing) parts.push(t("Transfer.ServerNotFoundCount", { count: missing }))
        if (same) parts.push(t("Transfer.SameOwnerCount", { count: same }))
        if (tooOld) parts.push(t("Transfer.AgentTooOldCount", { count: tooOld }))
        if (unknown) parts.push(`状态未知 ${unknown} 台，请核对转移进度`)

        const notify = pending === results.length && pending > 0 ? toast.success : pending > 0 ? toast.warning : toast.error
        notify(t("Transfer.BatchSubmitted"), {
            description: parts.join(" · "),
        })
        setOpen(false)
    }

    return serverIds.length < 1 ? (
        <IconButton
            {...props}
            icon="user-pen"
            onClick={() => {
                toast.error(t("Error"), {
                    description: t("Results.NoRowsAreSelected"),
                })
            }}
        />
    ) : (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                <IconButton {...props} icon="user-pen" />
            </DialogTrigger>
            <DialogContent className="sm:max-w-xl">
                <ScrollArea className="max-h-[calc(100dvh-5rem)] p-3">
                    <div className="items-center mx-1">
                        <DialogHeader>
                            <DialogTitle>{t("BatchMoveServer")}</DialogTitle>
                            <DialogDescription />
                        </DialogHeader>
                        <div className="flex flex-col gap-3 mt-4">
                            <Label>{t("Servers")}</Label>
                            <Textarea disabled value={serverIds.join(", ")} />
                            <Label>{t("ToUser")}</Label>
                            <Input
                                inputMode="numeric"
                                placeholder="User ID"
                                disabled={sending}
                                value={target}
                                onChange={(e) => setTarget(e.target.value)}
                                aria-invalid={!!target && !valid}
                            />
                            {target && !valid && <p role="alert">请输入有效的正整数用户 ID。</p>}
                            <DialogFooter className="justify-end">
                                <DialogClose asChild>
                                    <Button type="button" className="my-2" variant="secondary">
                                        {t("Cancel")}
                                    </Button>
                                </DialogClose>
                                <Button
                                    disabled={!valid || sending}
                                    type="submit"
                                    className="my-2"
                                    onClick={onSubmit}
                                >
                                    {t("Move")}
                                </Button>
                            </DialogFooter>
                        </div>
                    </div>
                </ScrollArea>
            </DialogContent>
        </Dialog>
    )
}
