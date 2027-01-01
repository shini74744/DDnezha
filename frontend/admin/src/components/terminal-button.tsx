import { createSessionTerminal } from "@/api/terminal-sessions"
import { useVerifiedAction } from "@/hooks/use-verified-action"
import { launchTerminal } from "@/lib/terminal-launch"
import { Terminal as TerminalIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"

import { IconButton } from "./xui/icon-button"

export const TerminalButton = ({ id, menuItem = false }: { id: number; menuItem?: boolean }) => {
    const { t } = useTranslation()
    const navigate = useNavigate()
    const { checking, verify } = useVerifiedAction(id)
    const handleOpenNewTab = () => void verify(
        signal => createSessionTerminal(id, signal),
        session => launchTerminal(id, session, navigate),
    )

    if (menuItem) {
        return (
            <button
                type="button"
                disabled={checking}
                onClick={handleOpenNewTab}
                className="flex w-full items-center text-sm px-2 py-2 hover:bg-accent hover:text-accent-foreground"
            >
                <TerminalIcon className="h-4 w-4 mr-2" />
                <span>{t("Terminal")}</span>
            </button>
        )
    }

    return <IconButton variant="outline" icon="terminal" aria-label={t("Terminal")} disabled={checking} onClick={handleOpenNewTab} />
}
