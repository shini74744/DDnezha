import { isTelegramTerminal, telegramUIRequest } from "@/lib/terminal-transport"

import { notifySessionExpired, readCookie, renewSessionIfNeeded } from "./session-renewal"

interface CommonResponse<T> {
    success: boolean
    error: string
    data: T
}

function buildUrl(path: string, data?: any): string {
    if (!data) return path
    const url = new URL(window.location.origin + path)
    for (const key in data) {
        url.searchParams.append(key, data[key])
    }
    return url.toString()
}

export enum FetcherMethod {
    GET = "GET",
    POST = "POST",
    PUT = "PUT",
    PATCH = "PATCH",
    DELETE = "DELETE",
}

const csrfCookieName = "nz-csrf"
const csrfHeaderName = "X-CSRF-Token"

function isUnsafeMethod(method: FetcherMethod): boolean {
    return method !== FetcherMethod.GET
}

// Only attach the CSRF token to same-origin requests. Keying on HTTP method
// alone would leak the nz-csrf value to any absolute cross-origin URL a caller
// passes in; the double-submit token is meaningful only to our own backend.
function isSameOrigin(path: string): boolean {
    try {
        return new URL(path, window.location.origin).origin === window.location.origin
    } catch {
        return false
    }
}

// Double-submit CSRF: backend requires X-CSRF-Token == nz-csrf cookie on
// cookie-authenticated unsafe methods.
function csrfHeaders(method: FetcherMethod, path: string): Record<string, string> {
    if (!isUnsafeMethod(method)) return {}
    if (!isSameOrigin(path)) return {}
    const token = readCookie(csrfCookieName)
    return token ? { [csrfHeaderName]: token } : {}
}

export async function fetcher<T>(
    method: FetcherMethod,
    path: string,
    data?: any,
    signal?: AbortSignal,
    prepared?: { ticket: string; view?: boolean },
): Promise<T> {
    if (isTelegramTerminal()) return telegramUIRequest<T>(method, path, data)
    const requestToken = readCookie("nz-jwt")
    const notifyExpired = (backendAccess?: "required" | "blocked") => {
        if (
            isSameOrigin(path) &&
            new URL(path, window.location.origin).pathname !== "/api/v1/login" &&
            readCookie("nz-jwt") === requestToken
        )
            notifySessionExpired({ token: requestToken, backendAccess })
    }
    const query = method === FetcherMethod.GET || method === FetcherMethod.DELETE
    const url = query ? buildUrl(path, data) : path
    const body = query || !data ? null : JSON.stringify(data)
    const send = (proof?: string) =>
        fetch(url, {
            method,
            signal,
            headers: {
                ...(!query && { "Content-Type": "application/json" }),
                ...csrfHeaders(method, path),
                ...(proof && { "X-Nezha-Action-Proof": proof }),
            },
            ...(query ? {} : { body }),
            ...(proof && { redirect: "error" as const }),
        })
    if (prepared && !isSameOrigin(url)) throw new Error("验证凭据只能用于本站")
    const settingsWrite = method === FetcherMethod.PATCH && path === "/api/v1/setting" && !prepared
    const initialCsrf = settingsWrite ? readCookie(csrfCookieName) : undefined
    let response = await send(prepared?.ticket)
    // Only this explicit CSRF rejection occurs before the settings handler runs.
    // Never replay a proof, a changed session, or an ambiguous network failure.
    if (
        settingsWrite &&
        requestToken &&
        response.status === 403 &&
        !response.redirected &&
        !response.headers.has("X-Nezha-Backend-Access")
    ) {
        const reason = await response.json().catch(() => null)
        const currentCsrf = readCookie(csrfCookieName)
        if (
            reason?.error === "ApiErrorForbidden: missing or invalid CSRF token" &&
            currentCsrf &&
            currentCsrf !== initialCsrf &&
            readCookie("nz-jwt") === requestToken &&
            !signal?.aborted
        ) {
            response = await send()
        }
    }

    // Background reads must not repeatedly prompt when the verified view expires.
    if (prepared?.view && response.status === 428) throw new ViewExpiredError()
    if (
        response.status === 428 &&
        isSameOrigin(url) &&
        !response.redirected &&
        path !== "/api/v1/profile/danger/verify"
    ) {
        const challenge = await response.json().catch(() => null)
        if (!challenge || typeof challenge.challenge !== "string" || !challenge.challenge) {
            throw new Error("二次验证请求格式不正确，请刷新页面后重试。")
        }
        const { promptForAction } = await import("@/components/action-verification")
        const proof = await promptForAction(challenge, signal)
        if (signal?.aborted || readCookie("nz-jwt") !== requestToken)
            throw new Error("登录状态已变化，请重新操作")
        response = await send(proof)
        if (response.status === 428) throw new Error("验证已失效，请重新操作")
    }

    if (!response.ok) {
        const access = response.headers.get("X-Nezha-Backend-Access")
        const inDashboard =
            window.location.pathname === "/dashboard" ||
            window.location.pathname.startsWith("/dashboard/")
        if ((access === "required" || access === "blocked") && inDashboard) {
            notifyExpired(access)
            throw new Error(
                access === "blocked"
                    ? "后台访问暂时受限，请重新验证。"
                    : "登录已过期，请重新登录。",
            )
        }
        if (response.status === 401) notifyExpired()
        if (method === FetcherMethod.GET && response.status >= 500 && path === "/api/v1/setting")
            throw new ServiceUnavailableError("无法读取面板设置")
        // HTTP/2 responses may have no statusText. Never display an empty error.
        throw new Error(
            response.status === 401
                ? "ApiErrorUnauthorized"
                : response.status === 403
                  ? "没有访问权限，请检查账号权限。"
                  : response.statusText || "请求失败（HTTP " + response.status + "），请稍后重试。",
        )
    }
    const text = await response.text()
    if (text !== "") {
        let responseData: CommonResponse<T>
        try {
            responseData = JSON.parse(text)
        } catch {
            throw new Error("面板响应格式不正确，请刷新页面后重试。")
        }
        if (responseData?.success !== true) {
            // Go omits success=false on errors. Preserve legitimate API errors.
            if (typeof responseData?.error !== "string" || !responseData.error.trim())
                throw new Error("面板响应格式不正确，请刷新页面后重试。")
            if (response.status === 200 && responseData.error === "ApiErrorUnauthorized")
                notifyExpired()
            throw new Error(responseData.error)
        }
        if (isSameOrigin(path) && path !== "/api/v1/logout") void renewSessionIfNeeded()
        return responseData.data
    }
    if (response.status !== 204 && method !== FetcherMethod.DELETE)
        throw new Error("面板返回了空响应，请先核对操作结果。")
    if (isSameOrigin(path) && path !== "/api/v1/logout") void renewSessionIfNeeded()
    return undefined as T
}

export class ServiceUnavailableError extends Error {}

export class ViewExpiredError extends Error {}

export async function prepareAction(path: string, signal: AbortSignal) {
    const result = await fetcher<{ ticket: string }>(FetcherMethod.POST, path + "/prepare", undefined, signal)
    if (typeof result?.ticket !== "string") throw new Error("无法确认验证状态，请刷新页面后重试")
    return result.ticket
}

export async function swrFetcher<T>(input: string | URL | globalThis.Request, init?: RequestInit) {
    // SWR 默认不带 init，method 为 undefined：必须落到 GET，否则 fetcher 会走
    // 带 body 的分支并对只读请求附加 CSRF 头，把 token 暴露到 GET 请求上。
    const method = (init?.method as FetcherMethod) ?? FetcherMethod.GET
    return fetcher<T>(method, input.toString(), init?.body)
}
