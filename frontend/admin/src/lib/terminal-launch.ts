import type { SessionTerminal } from "@/api/terminal-sessions"

const attach = "#attach-verified"
const hello = "nezha-terminal-ready"
let local: SessionTerminal | undefined

function checkSession(id: number, session?: SessionTerminal): SessionTerminal {
    if (session?.server_id !== id || typeof session.session_id !== "string" || !session.session_id) {
        throw new Error("终端会话无效，请重新连接")
    }
    return session
}

// The server already authorized this connection. Hand the response directly
// to the one new tab, never to storage, history, a broadcast channel or a URL.
export function launchTerminal(id: number, session: SessionTerminal, navigate: (path: string) => void) {
    checkSession(id, session)
    const path = "/dashboard/terminal/" + id + attach
    const child = window.open(path, "_blank")
    if (!child) {
        local = session
        window.setTimeout(() => { if (local === session) local = undefined }, 15000)
        navigate(path + "-local")
        return
    }
    const dispose = () => {
        window.removeEventListener("message", receive)
        window.clearTimeout(timer)
    }
    function receive(event: MessageEvent) {
        if (event.source !== child || event.origin !== location.origin ||
            event.data?.type !== hello || event.data?.id !== id || event.ports.length !== 1) return
        dispose()
        event.ports[0].postMessage(session)
        event.ports[0].close()
    }
    const timer = window.setTimeout(dispose, 30000)
    window.addEventListener("message", receive)
}

export async function initialTerminal(
    id: number,
    signal: AbortSignal,
    create: (id: number, signal: AbortSignal) => Promise<SessionTerminal>,
): Promise<SessionTerminal> {
    const marker = location.hash
    if (marker !== attach && marker !== attach + "-local") return create(id, signal)
    await Promise.resolve()
    signal.throwIfAborted()
    history.replaceState(history.state, "", location.pathname + location.search)
    if (marker === attach + "-local") {
        const session = local
        local = undefined
        return checkSession(id, session)
    }
    const opener = window.opener
    if (!opener || opener.closed) throw new Error("原窗口已关闭，请重新连接")
    return new Promise((resolve, reject) => {
        const { port1, port2 } = new MessageChannel()
        const stop = () => {
            window.clearTimeout(timeout)
            signal.removeEventListener("abort", cancel)
            port1.close()
        }
        const cancel = () => {
            stop()
            reject(new Error("终端会话已失效，请重新连接"))
        }
        const timeout = window.setTimeout(cancel, 5000)
        signal.addEventListener("abort", cancel, { once: true })
        port1.onmessage = event => {
            stop()
            try { resolve(checkSession(id, event.data)) } catch (e) { reject(e) }
        }
        opener.postMessage({ type: hello, id }, location.origin, [port2])
        window.opener = null
    })
}
