import { mergeServerOrder, rowSignature, sameOrder, serverKey } from "@/lib/server-list"
import type { ModelServer } from "@/types"
import { describe, expect, it } from "vitest"

const node = (id: number, uuid = "u" + id) =>
    ({ id, uuid, name: "server " + id, host: { version: "1" } }) as ModelServer

describe("server list identity and refresh", () => {
    it("never treats a replacement as the previous selection", () => {
        expect(serverKey(node(1))).not.toBe(serverKey(node(1, "replacement")))
        expect(serverKey(node(1))).not.toBe(serverKey(node(2, "u1")))
        expect(sameOrder([node(1)], [node(1, "replacement")])).toBe(false)
        expect(sameOrder([node(1)], [{ ...node(1), name: "renamed" }])).toBe(true)
    })

    it("preserves surviving moves, updates names, and inserts new identities in live slots", () => {
        const draft = [node(3), node(2), node(4), node(1)]
        const incoming = [node(1), node(5), node(2, "replacement"), { ...node(3), name: "new name" }]
        const merged = mergeServerOrder(draft, incoming)
        expect(merged).toEqual([incoming[3], incoming[1], incoming[2], incoming[0]])
        expect(draft[0].name).toBe("server 3")
        expect(mergeServerOrder(draft, [])).toEqual([])
    })

    it("skips counter-only samples but includes display and editor changes", () => {
        const s = node(7)
        const sample = { ...s, last_active: "later", state: { ...s.state, cpu: 55 } }
        expect(rowSignature(sample)).toBe(rowSignature(s))
        for (const change of [
            { name: "renamed" }, { public_note: "updated" }, { note: "private" },
            { uuid: "new" }, { host: { ...s.host, version: "2" } }, { ddns_profiles: [8] },
            { geoip: { ...s.geoip, ip: { ...s.geoip?.ip, ipv6_addr: "2001:db8::1" } } },
        ]) expect(rowSignature({ ...sample, ...change })).not.toBe(rowSignature(s))
    })
})
