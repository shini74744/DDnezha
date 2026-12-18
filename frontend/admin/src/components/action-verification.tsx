import { FetcherMethod, fetcher } from "@/api/api"
import { Button } from "@/components/ui/button"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ShieldCheck } from "lucide-react"
import { useState } from "react"
import { createRoot } from "react-dom/client"

interface Challenge {
    challenge: string
    label: string
    method: string
    action: string
    validity: string
}
let active = false
export function promptForAction(info: Challenge, signal?: AbortSignal): Promise<string> {
    if (!["password", "totp", "password_totp"].includes(info.method))
        return Promise.reject(new Error("无法识别验证方式，请刷新页面后重试"))
    if (active || signal?.aborted || !info.challenge)
        return Promise.reject(new Error("请先完成当前验证，再重新操作"))
    active = true
    return new Promise((resolve, reject) => {
        const host = document.createElement("div")
        document.body.appendChild(host)
        const root = createRoot(host)
        let closed = false
        const cancel = () => finish()
        function finish(ticket?: string, error?: unknown) {
            if (closed) return
            closed = true
            active = false
            signal?.removeEventListener("abort", cancel)
            window.removeEventListener("popstate", cancel)
            queueMicrotask(() => {
                root.unmount()
                host.remove()
            })
            if (ticket) resolve(ticket)
            else reject(error instanceof Error ? error : new Error("已取消二次验证，操作未执行"))
        }
        signal?.addEventListener("abort", cancel, { once: true })
        window.addEventListener("popstate", cancel)
        function Verify() {
            const [busy, setBusy] = useState(false)
            const totp = info.method === "totp"
            const combined = info.method === "password_totp"
            const settings = info.action === "policy"
            const label = totp
                ? settings
                    ? "动态验证码或恢复码"
                    : "6 位动态验证码"
                : "当前账号密码"
            return (
                <Dialog
                    open
                    onOpenChange={(v) => {
                        if (!v) cancel()
                    }}
                >
                    <DialogContent className="max-h-[90dvh] max-w-[min(92vw,25rem)] overflow-y-auto">
                        <DialogHeader>
                            <DialogTitle className="flex items-center gap-2">
                                <ShieldCheck className="size-5" />
                                危险操作二次验证
                            </DialogTitle>
                            <DialogDescription>
                                {info.label} ·{" "}
                                {settings || info.validity === "once"
                                    ? "仅本次操作"
                                    : info.validity === "10m"
                                      ? "同类操作 10 分钟内有效"
                                      : "同类操作本次登录有效"}
                            </DialogDescription>
                        </DialogHeader>
                        <form
                            className="space-y-4"
                            onSubmit={async (event) => {
                                event.preventDefault()
                                if (busy) return
                                const input = event.currentTarget.elements.namedItem(
                                    "proof",
                                ) as HTMLInputElement
                                const proof = input.value
                                input.value = ""
                                const otp = event.currentTarget.elements.namedItem("code") as HTMLInputElement | null
                                const code = otp?.value
                                if (otp) otp.value = ""
                                setBusy(true)
                                try {
                                    const result = await fetcher<{ ticket: string }>(
                                        FetcherMethod.POST,
                                        "/api/v1/profile/danger/verify",
                                        { challenge: info.challenge, proof, ...(combined && { code }) },
                                        signal,
                                    )
                                    finish(result.ticket)
                                } catch (error) {
                                    finish(undefined, error)
                                }
                            }}
                        >
                            <label className="block space-y-2 text-sm">
                                <span>{label}</span>
                                <Input
                                    autoFocus
                                    required
                                    name="proof"
                                    disabled={busy}
                                    type={totp ? "text" : "password"}
                                    autoComplete={totp ? "one-time-code" : "current-password"}
                                    inputMode={totp && !settings ? "numeric" : "text"}
                                    maxLength={totp ? (settings ? 64 : 6) : 72}
                                />
                            </label>
                            {combined && (
                                <label className="block space-y-2 text-sm">
                                    <span>{settings ? "动态验证码或恢复码" : "6 位动态验证码"}</span>
                                    <Input
                                        required
                                        name="code"
                                        disabled={busy}
                                        autoComplete="one-time-code"
                                        inputMode={settings ? "text" : "numeric"}
                                        maxLength={settings ? 64 : 6}
                                        pattern={settings ? undefined : "[0-9]{6}"}
                                    />
                                </label>
                            )}
                            <div className="flex justify-end gap-2">
                                <Button type="button" variant="outline" onClick={cancel}>
                                    取消
                                </Button>
                                <Button type="submit" disabled={busy}>
                                    {busy ? "验证中…" : "验证并继续"}
                                </Button>
                            </div>
                        </form>
                    </DialogContent>
                </Dialog>
            )
        }
        root.render(<Verify />)
    })
}
