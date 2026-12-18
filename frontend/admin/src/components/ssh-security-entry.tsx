import { prepareAction } from "@/api/api"
import { Button } from "@/components/ui/button"
import { useVerifiedAction } from "@/hooks/use-verified-action"
import { Shield } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { SWRConfig } from "swr"
import { toast } from "sonner"

const prepare = (signal: AbortSignal) => prepareAction("/api/v1/ssh-login", signal)
// History carries an opaque transition number only. Back/forward and hard
// refresh cannot recover a consumed page grant or a previous page's cache.
let serial = 0
let pending: { key: number; user: number; ticket: string } | undefined

export function SSHSecurityButton({ user }: { user: number }) {
    const { verify, checking } = useVerifiedAction(user)
    const navigate = useNavigate()
    return (
        <Button size="icon" aria-label="SSH 安全" title="SSH 安全" disabled={checking}
            onClick={() => void verify(prepare, ticket => {
                const key = ++serial
                pending = { key, user, ticket }
                window.setTimeout(() => { if (pending?.key === key) pending = undefined }, 5000)
                void navigate("/dashboard/ssh-login", { state: { sshEntry: key } })
            })}>
            <Shield className="h-5 w-5" />
        </Button>
    )
}

export function SSHSecurityEntry({ user, children }: { user: number; children: (ticket: string) => ReactNode }) {
    const navigate = useNavigate()
    const location = useLocation()
    const [ticket, setTicket] = useState<string>()
    useEffect(() => {
        const controller = new AbortController()
        // Defer consumption until the mount has survived StrictMode cleanup.
        void Promise.resolve().then(async () => {
            if (controller.signal.aborted) return
            const entry = pending
            pending = undefined
            if (entry && entry.key === location.state?.sshEntry && entry.user === user) {
                setTicket(entry.ticket)
                return
            }
            try {
                const grant = await prepare(controller.signal)
                if (!controller.signal.aborted) setTicket(grant)
            } catch (e) {
                if (controller.signal.aborted) return
                toast.error(e instanceof Error ? e.message : "验证失败")
                void navigate("/dashboard", { replace: true })
            }
        })
        return () => controller.abort()
    }, [user, location.key, navigate, location.state])
    if (ticket === undefined) return null
    return <SWRConfig value={{ provider: () => new Map() }}>{children(ticket)}</SWRConfig>
}
