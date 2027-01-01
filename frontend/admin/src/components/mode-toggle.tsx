import { Theme, useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Moon, Sun } from "lucide-react"
import { useRef } from "react"
import { useTranslation } from "react-i18next"

export function ModeToggle() {
    const { t } = useTranslation()
    const { setTheme } = useTheme()
    const trigger = useRef<HTMLButtonElement>(null)
    const menuOpen = useRef(false)

    const toggleTheme = (theme: Theme) => {
        setTheme(theme)
    }

    return (
        <DropdownMenu onOpenChange={open => { menuOpen.current = open }}>
            <DropdownMenuTrigger asChild>
                <Button ref={trigger} variant="ghost" className="focus-visible:ring-0" size="icon">
                    <Sun className="h-[1.2rem] w-[1.2rem] rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
                    <Moon className="absolute h-[1.2rem] w-[1.2rem] rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
                    <span className="sr-only">Toggle theme</span>
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
                align="end"
                onPointerDownOutside={event => {
                    // The trigger already toggles the menu. A closing layer must
                    // not dismiss it again when the next click reopens it.
                    if (trigger.current?.contains(event.target as Node)) event.preventDefault()
                }}
                onCloseAutoFocus={event => {
                    if (menuOpen.current) event.preventDefault()
                }}
            >
                <DropdownMenuItem onClick={() => toggleTheme("light")}>
                    {t("theme.light")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => toggleTheme("dark")}>
                    {t("theme.dark")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => toggleTheme("system")}>
                    {t("theme.system")}
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
