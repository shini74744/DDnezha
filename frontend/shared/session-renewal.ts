// Shared by the admin and both public themes; the server still enforces authentication.
export const SESSION_EXPIRED_EVENT = "nezha:session-expired"
export type SessionExpiry = { token: string; backendAccess?: "required" | "blocked" }
export function notifySessionExpired(detail?: SessionExpiry) {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT, { detail }))
}
const RENEW_INTERVAL = 5 * 60_000
const RETRY_INTERVAL = 30_000
const REQUEST_TIMEOUT = 10_000

export function readCookie(name: string): string {
    const prefix = name + "="
    for (const part of document.cookie.split(";")) {
        const cookie = part.trim()
        if (cookie.startsWith(prefix)) return cookie.slice(prefix.length)
    }
    return ""
}

// Used only to share the cooldown across cookie rotations, never to authorize a request.
export function sessionIdentity(token: string): string {
    try {
        const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")
        const claims = JSON.parse(atob(payload))
        if (typeof claims.keyId === "string" && typeof claims.uid === "string") {
            return JSON.stringify([claims.uid, claims.keyId])
        }
    } catch { /* Opaque or legacy cookie: use its full value as the identity. */ }
    return token
}

let session = ""
let lastSuccess: number | undefined
let lastAttempt: number | undefined
let rejectedSession = ""
let pending: { controller: AbortController; promise: Promise<void> } | undefined

export function cancelSessionRenewal() {
    pending?.controller.abort()
    pending = undefined
    session = ""
    lastSuccess = undefined
    lastAttempt = undefined
    rejectedSession = ""
}

export function renewSessionIfNeeded(authenticatedUserId = 0): Promise<void> {
    const token = readCookie("nz-jwt")
    // A successful profile response also supports HttpOnly browser sessions.
    const verifiedProfile = Number.isSafeInteger(authenticatedUserId) && authenticatedUserId > 0
    const identity = token ? sessionIdentity(token) : verifiedProfile ? "profile:" + authenticatedUserId : ""
    if (identity !== session) {
        cancelSessionRenewal()
        session = identity
    }
    const csrf = readCookie("nz-csrf")
    if ((!token && !verifiedProfile) || !csrf || document.visibilityState === "hidden" || navigator.onLine === false) {
        return Promise.resolve()
    }
    // A fresh successful profile can identify a new HttpOnly login for the same user.
    if (verifiedProfile && !token && rejectedSession === identity) rejectedSession = ""
    if (rejectedSession === identity) return Promise.resolve()
    if (pending) return pending.promise

    const now = Date.now()
    const sinceSuccess = lastSuccess === undefined ? Infinity : now - lastSuccess
    const sinceAttempt = lastAttempt === undefined ? Infinity : now - lastAttempt
    // A backwards clock correction must not postpone renewal indefinitely.
    if (sinceSuccess >= 0 && sinceSuccess < RENEW_INTERVAL) return Promise.resolve()
    if (sinceAttempt >= 0 && sinceAttempt < RETRY_INTERVAL) return Promise.resolve()

    lastAttempt = now
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT)
    const flight = { controller, promise: Promise.resolve() }
    pending = flight
    flight.promise = (async () => {
        try {
            const response = await fetch("/api/v1/refresh-token", {
                method: "POST",
                credentials: "same-origin",
                headers: { "X-CSRF-Token": csrf },
                signal: controller.signal,
            })
            const body = await response.json().catch(() => null)
            if (controller.signal.aborted || pending !== flight) return
            const currentToken = readCookie("nz-jwt")
            // A login/logout in another tab must win over an old response.
            // A successful refresh can itself rotate this cookie.
            if (!currentToken && !verifiedProfile) return
            if (currentToken && currentToken !== token && currentToken !== body?.data?.token) return
            const gate = response.headers?.get?.("X-Nezha-Backend-Access")
            if (gate === "required" || gate === "blocked") {
                rejectedSession = identity
                notifySessionExpired({ token: currentToken, backendAccess: gate })
            } else if (response.ok && body?.success === true) {
                session = identity
                lastSuccess = Date.now()
            } else if (response.status === 401 || (response.status === 200 && body?.error === "ApiErrorUnauthorized")) {
                rejectedSession = identity
                notifySessionExpired({ token: currentToken })
            }
        } catch {
            // Network/timeout errors retain the session and retry after the short cooldown.
        } finally {
            window.clearTimeout(timeout)
            if (pending === flight) pending = undefined
        }
    })()
    return flight.promise
}

// A public page can lose its cookie while no admin tab is open. This watcher
// does not poll the server or renew credentials. Re-read after each rotation.
export function watchBrowserSession(onEnd: (token: string) => void) {
    let timer: number | undefined
    let seen = false
    const check = () => {
        window.clearTimeout(timer)
        const token = readCookie("nz-jwt")
        if (!token) {
            if (seen) onEnd("")
            return
        }
        seen = true
        try {
            const exp = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp
            if (typeof exp !== "number" || !Number.isFinite(exp)) return
            const left = exp * 1000 - Date.now()
            if (left <= 0) { onEnd(token); return }
            timer = window.setTimeout(check, Math.min(left + 1, 2_147_483_647))
        } catch { /* Older opaque sessions rely on server events. */ }
    }
    const store = (window as Window & { cookieStore?: EventTarget }).cookieStore
    store?.addEventListener("change", check)
    window.addEventListener("pageshow", check)
    window.addEventListener("focus", check)
    document.addEventListener("visibilitychange", check)
    check()
    return () => {
        window.clearTimeout(timer)
        store?.removeEventListener("change", check)
        window.removeEventListener("pageshow", check)
        window.removeEventListener("focus", check)
        document.removeEventListener("visibilitychange", check)
    }
}

// Owned by the authenticated admin provider; no background timer on the login page.
export function startSessionRenewal(): () => void {
    let readableCookieSeen = !!readCookie("nz-jwt")
    let expiryTimer: number | undefined
    const check = () => {
        if (document.visibilityState === "hidden") return
        // Browsers can remove an expired cookie while an authenticated page is asleep.
        // Ask the provider to verify instead of leaving its cached identity displayed.
        const token = readCookie("nz-jwt")
        window.clearTimeout(expiryTimer)
        if (!token) {
            notifySessionExpired(readableCookieSeen ? { token: "" } : undefined)
            return
        }
        readableCookieSeen = true
        try {
            const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")))
            if (typeof payload.exp === "number" && Number.isFinite(payload.exp)) {
                const remaining = payload.exp * 1000 - Date.now()
                if (remaining <= 0) { notifySessionExpired({ token }); return }
                expiryTimer = window.setTimeout(check, Math.min(remaining + 1, 2_147_483_647))
            }
        } catch { /* Opaque legacy cookies are checked by the server. */ }
        void renewSessionIfNeeded()
    }
    const timer = window.setInterval(check, RETRY_INTERVAL)
    document.addEventListener("visibilitychange", check)
    window.addEventListener("focus", check)
    window.addEventListener("online", check)
    window.addEventListener("pageshow", check)
    check()
    return () => {
        window.clearInterval(timer)
        window.clearTimeout(expiryTimer)
        document.removeEventListener("visibilitychange", check)
        window.removeEventListener("focus", check)
        window.removeEventListener("online", check)
        window.removeEventListener("pageshow", check)
        cancelSessionRenewal()
    }
}
