import { getHomeNetwork, setHomeNetwork } from "@/api/server"
import {
    type NICSelection,
    type NetworkInventory,
    interfaceSelected,
} from "@/lib/network-interfaces"
import { useEffect, useState } from "react"

type Draft = { sid: number; saved: string[]; selected: string[] }

function sameNames(a: string[], b: string[]) {
    return a.length === b.length && a.every((name) => b.includes(name))
}

// Keep the persisted scope separate from the live Agent inventory. In particular,
// an empty scope means "all", whereas a missing interface must keep its name.
export function useHomeNetworkDraft(
    sid: number | undefined,
    inventory: NetworkInventory | undefined,
    monitoring: NICSelection,
    editingMonitoring: boolean,
) {
    const [draft, setDraft] = useState<Draft>()
    const [error, setError] = useState(false)
    const [disabledByEdit, setDisabledByEdit] = useState<Set<string>>()
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        setDisabledByEdit(undefined)
    }, [sid])
    useEffect(() => {
        setDraft(undefined)
        setError(false)
        if (sid === undefined) return
        let active = true
        getHomeNetwork(sid)
            .then(({ interfaces }) => {
                if (
                    !Array.isArray(interfaces) ||
                    !interfaces.every((name) => typeof name === "string")
                ) {
                    throw new Error("Invalid home network selection")
                }
                if (active) setDraft({ sid, saved: interfaces, selected: interfaces })
            })
            .catch(() => {
                if (active) setError(true)
            })
        return () => {
            active = false
        }
    }, [sid, attempt])

    const current = draft?.sid === sid ? draft : undefined
    const saved = current?.saved ?? []
    const requested = current?.selected ?? []
    const rows = (inventory?.interfaces ?? []).map((row) => ({
        ...row,
        monitored: editingMonitoring ? interfaceSelected(row, monitoring) : row.monitored,
    }))
    // Only an explicit action in the upper picker can remove a display choice.
    // Polls, unplugged devices and the Agent acknowledging a partial save cannot.
    const link = (next: NICSelection) => {
        const disabled = new Set(disabledByEdit)
        for (const row of rows) {
            if (interfaceSelected(row, next)) disabled.delete(row.name)
            else if (row.monitored) disabled.add(row.name)
        }
        setDisabledByEdit(disabled)
    }
    const selected = requested.filter((name) => !disabledByEdit?.has(name))
    // Never silently broaden a specific selection to all remaining interfaces.
    const needsChoice = requested.length > 0 && selected.length === 0
    const changed = !needsChoice && !sameNames(selected, saved)
    const save = async () => {
        if (!current || !changed) return
        const result = await setHomeNetwork(current.sid, selected)
        if (!Array.isArray(result?.interfaces) || !sameNames(result.interfaces, selected)) {
            throw new Error("Unconfirmed home network selection")
        }
    }
    return {
        rows,
        selected,
        saved,
        needsChoice,
        changed,
        save,
        error,
        link,
        ready: !!current,
        retry: () => setAttempt((n) => n + 1),
        select: (names: string[]) => {
            if (current) setDraft({ ...current, selected: names })
        },
    }
}
