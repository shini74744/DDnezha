import type { ModelServer } from "@/types"

// Numeric IDs can be reused between two refreshes, without an empty row in between.
export function serverKey(server: Pick<ModelServer, "id" | "uuid">) {
    return JSON.stringify([server.id, server.uuid ?? ""])
}

// The editor needs configuration fields, but not counter samples. Keep the full
// response in SWR for other consumers, including the network interface picker.
export function rowSignature(server: ModelServer) {
    return JSON.stringify({
        ...server,
        state: undefined,
        last_active: undefined,
        host: server.host?.version,
        geoip: server.geoip?.ip,
    })
}

export function sameOrder(a: ModelServer[], b: ModelServer[]) {
    return a.length === b.length && a.every((server, i) =>
        server.id === b[i].id && server.uuid === b[i].uuid)
}

// Keep pending moves among surviving machines. New identities occupy their
// current positions in the incoming list, never the old machine's draft position.
export function mergeServerOrder(draft: ModelServer[], incoming: ModelServer[]) {
    const latest = new Map(incoming.map(server => [serverKey(server), server]))
    const survivors = draft.flatMap(server => {
        const current = latest.get(serverKey(server))
        return current ? [current] : []
    })
    const retained = new Set(survivors.map(serverKey))
    let next = 0
    return incoming.map(server => retained.has(serverKey(server)) ? survivors[next++] : server)
}
