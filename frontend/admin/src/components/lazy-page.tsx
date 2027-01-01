import { Button } from "@/components/ui/button"
import { lazy, useEffect, useRef, useState, type ComponentType } from "react"
import { useTranslation } from "react-i18next"

// A failed module fetch can stay in the browser's module map even after
// reconnecting. An in-document retry of the same import may never hit the wire.
export function lazyPage(load: () => Promise<{ default: ComponentType }>) {
    let displayed = false

    function Unavailable() {
        const { t } = useTranslation()
        const [revisit] = useState(() => displayed)
        const requested = useRef(false)
        useEffect(() => {
            displayed = true
            // Never reload on the first failure or on a provider re-render.
            // Only a later visit to this failed route can trigger a fresh GET.
            // A new document starts with displayed=false, even on another failure.
            if (revisit && navigator.onLine && !requested.current) {
                requested.current = true
                window.location.reload()
            }
        }, [revisit])

        return (
            <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-4 rounded-xl border bg-card p-6 text-center text-card-foreground">
                <p className="text-sm">{t("PageLoadFailed")}</p>
                <Button type="button" onClick={() => window.location.reload()}>
                    {t("Refresh")}
                </Button>
            </div>
        )
    }

    // Only handle import failures. Render and API errors keep their normal handlers.
    return lazy(() => load().catch(() => ({ default: Unavailable })))
}
