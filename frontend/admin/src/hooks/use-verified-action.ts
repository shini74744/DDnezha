import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

// Ignore repeated clicks and never open a stale dialog after a row or route was replaced.
export function useVerifiedAction(target?: number) {
    const running = useRef<AbortController | null>(null)
    const [checking, setChecking] = useState(false)
    useEffect(() => () => running.current?.abort(), [target])

    async function verify<T>(request: (signal: AbortSignal) => Promise<T>, proceed: (value: T) => void) {
        if (running.current) return
        const controller = new AbortController()
        running.current = controller
        setChecking(true)
        try {
            const result = await request(controller.signal)
            if (!controller.signal.aborted) proceed(result)
        } catch (error) {
            if (!controller.signal.aborted) toast.error(error instanceof Error ? error.message : "验证失败，请重试")
        } finally {
            running.current = null
            setChecking(false)
        }
    }
    return { checking, verify }
}
