import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { FetcherMethod, fetcher } from "../api/api"

const realFetch = globalThis.fetch

test.each(["null", "undefined", "[]", "{}", '{"success":"false"}', '{"success":false}'])(
    "malformed response %s never confirms a write",
    async (raw) => {
        globalThis.fetch = vi.fn(async () => new Response(raw))
        await expect(fetcher(FetcherMethod.POST, "/api/v1/server")).rejects.toThrow("面板响应格式不正确")
    },
)
test("a blank write response is not success, but omitted success preserves the API error", async () => {
    globalThis.fetch = vi.fn(async () => new Response(""))
    await expect(fetcher(FetcherMethod.PUT, "/api/v1/server")).rejects.toThrow("空响应")
    globalThis.fetch = vi.fn(async () => new Response('{"error":"Agent 未连接"}'))
    await expect(fetcher(FetcherMethod.GET, "/api/v1/server/config/7")).rejects.toThrow("Agent 未连接")
})
test("invalid verification response never opens a challenge or retries a write", async () => {
    globalThis.fetch = vi.fn(async () => new Response("null", { status: 428 }))
    await expect(fetcher(FetcherMethod.POST, "/api/v1/server")).rejects.toThrow("二次验证请求格式不正确")
    expect(fetch).toHaveBeenCalledOnce()
})

beforeEach(() => {
    // Avoid the auto refresh-token branch interfering with assertions.
    Object.defineProperty(document, "cookie", { value: "", configurable: true })
})

afterEach(() => {
    globalThis.fetch = realFetch
    vi.restoreAllMocks()
})

// Regression: fetcher used to collapse GET and DELETE into the same HTTP GET,
// so DELETE callers (e.g. revoke API token) never actually hit the backend
// DELETE route. The wire-level method must match the requested FetcherMethod.
test("fetcher uses HTTP DELETE for FetcherMethod.DELETE", async () => {
    const seen: { url: string; init?: RequestInit }[] = []
    globalThis.fetch = vi.fn(async (input: any, init?: RequestInit) => {
        seen.push({ url: String(input), init })
        return new Response(JSON.stringify({ success: true, data: null }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
        })
    }) as unknown as typeof fetch

    await fetcher(FetcherMethod.DELETE, "/api/v1/api-tokens/42")

    expect(seen).toHaveLength(1)
    expect(seen[0].init?.method).toBe("DELETE")
    expect(seen[0].url).toContain("/api/v1/api-tokens/42")
})
