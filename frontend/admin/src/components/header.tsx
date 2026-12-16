import { ModeToggle } from "@/components/mode-toggle"
import {
    Drawer,
    DrawerClose,
    DrawerContent,
    DrawerDescription,
    DrawerFooter,
    DrawerHeader,
    DrawerTitle,
    DrawerTrigger,
} from "@/components/ui/drawer"
import {
    NavigationMenu,
    NavigationMenuItem,
    NavigationMenuLink,
    navigationMenuTriggerStyle,
} from "@/components/ui/navigation-menu"
import { useAuth } from "@/hooks/useAuth"
import { useMainStore } from "@/hooks/useMainStore"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"
import { useDashboardFeature } from "@appearance/admin/components/dashboard-appearance"
import i18next from "i18next"
import { ScrollText } from "lucide-react"
import { LayoutGrid, LogOut, Settings, User2 } from "lucide-react"
import { DateTime } from "luxon"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Link, useLocation, useNavigate } from "react-router-dom"

import "./header.css"
import { AccountAvatarContent } from "@/components/account-avatar"
import { Avatar } from "./ui/avatar"
import { Button } from "./ui/button"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuShortcut,
    DropdownMenuTrigger,
} from "./ui/dropdown-menu"
import { IconButton } from "./xui/icon-button"
import { NzNavigationMenuLink } from "./xui/navigation-menu"

const pages = [
    { href: "/dashboard", label: i18next.t("Server") },
    { href: "/dashboard/service", label: i18next.t("Service") },
    { href: "/dashboard/cron", label: i18next.t("Task") },
    { href: "/dashboard/notification", label: i18next.t("Notification") },
    { href: "/dashboard/ddns", label: i18next.t("DDNS") },
    { href: "/dashboard/nat", label: i18next.t("NATT") },
    { href: "/dashboard/server-group", label: i18next.t("Group") },
    { href: "/dashboard/transfer", label: i18next.t("Transfer.Title") },
]

export default function Header() {
    const brand = useDashboardFeature("brand"),
        animated = useDashboardFeature("animatedMan")
    const { t } = useTranslation()
    const { logout } = useAuth()
    const profile = useMainStore((store) => store.profile)
    const isAdmin = profile?.role === 0

    const location = useLocation()
    const isDesktop = useMediaQuery("(min-width: 890px)")

    const [open, setOpen] = useState(false)
    const [dropdownOpen, setDropdownOpen] = useState(false)

    const navigate = useNavigate()
    const handleLogout = () => {
        // Async revocation can fail; close the action menu before awaiting it.
        setDropdownOpen(false)
        void logout()
    }

    const disableAnimatedMan = animated.enabled
        ? animated.disabled
        : (window as Window & { DisableAnimatedMan?: boolean }).DisableAnimatedMan

    return isDesktop ? (
        <header
            className="dashboard-header dashboard-header-desktop flex dark:bg-black/40 bg-muted border-b overflow-visible"
            data-authenticated={!!profile}
        >
            <NavigationMenu className="dashboard-shell flex flex-none flex-col items-start relative max-w-none">
                {!disableAnimatedMan && (
                    <img
                        className={cn(
                            "absolute right-0 z-[9999] top-11 w-20 scale-100 pointer-events-none",
                            {
                                hidden: location.pathname === "/dashboard/login",
                            },
                        )}
                        alt={"animated-man"}
                        src={"/dashboard/animated-man.webp"}
                    />
                )}
                <section className="w-full flex items-center  justify-between">
                    <div className="dashboard-header-top flex items-center w-full">
                        <NavigationMenuLink
                            asChild
                            className={
                                navigationMenuTriggerStyle() +
                                " dashboard-header-brand !text-foreground hover:opacity-60 transition-opacity"
                            }
                        >
                            <Link to={profile ? "/dashboard" : "#"}>
                                <img
                                    className="h-7 mr-1"
                                    style={
                                        brand.enabled
                                            ? {
                                                  height: brand.logoHeight,
                                                  width: "auto",
                                                  objectFit: "contain",
                                              }
                                            : undefined
                                    }
                                    src={
                                        brand.enabled && brand.logo
                                            ? brand.logo
                                            : "/dashboard/logo.svg"
                                    }
                                    alt=""
                                />
                                <span className="dashboard-header-title">
                                    {brand.enabled && brand.title ? brand.title : t("nezha")}
                                </span>
                            </Link>
                        </NavigationMenuLink>
                        <Overview />
                        <div className="dashboard-header-actions flex items-center gap-1">
                            <a
                                href={"/"}
                                rel="noopener noreferrer"
                                className="flex items-center text-nowrap gap-1 text-sm font-medium opacity-50 transition-opacity hover:opacity-100"
                            >
                                {t("BackToHome")}
                            </a>
                            <ModeToggle />
                            {profile && (
                                <>
                                    <DropdownMenu
                                        open={dropdownOpen}
                                        onOpenChange={setDropdownOpen}
                                    >
                                        <DropdownMenuTrigger asChild>
                                            <Avatar
                                                role="button"
                                                tabIndex={0}
                                                aria-label="账户菜单"
                                                className="ml-1 h-8 w-8 cursor-pointer border-foreground border-[1px]"
                                            >
                                                <AccountAvatarContent username={profile.username} />
                                            </Avatar>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent className="w-44">
                                            <DropdownMenuLabel className="break-all">
                                                {profile.username}
                                            </DropdownMenuLabel>
                                            <DropdownMenuSeparator />
                                            <DropdownMenuGroup>
                                                <DropdownMenuItem
                                                    onClick={() => {
                                                        setDropdownOpen(false)
                                                        navigate("/dashboard/profile")
                                                    }}
                                                    className="cursor-pointer"
                                                >
                                                    <div className="flex items-center gap-2 w-full">
                                                        <User2 />
                                                        {t("Profile")}
                                                    </div>
                                                </DropdownMenuItem>
                                                {isAdmin && (
                                                    <DropdownMenuItem
                                                        onClick={() => {
                                                            setDropdownOpen(false)
                                                            navigate("/dashboard/settings")
                                                        }}
                                                        className="cursor-pointer"
                                                    >
                                                        <div className="flex items-center gap-2 w-full">
                                                            <Settings />
                                                            {t("Settings")}
                                                        </div>
                                                    </DropdownMenuItem>
                                                )}
                                                {isAdmin && (
                                                    <DropdownMenuItem
                                                        className="cursor-pointer"
                                                        onClick={() => {
                                                            setDropdownOpen(false)
                                                            navigate("/dashboard/settings/cards")
                                                        }}
                                                    >
                                                        <div className="flex items-center gap-2 w-full">
                                                            <LayoutGrid />
                                                            卡片设置
                                                        </div>
                                                    </DropdownMenuItem>
                                                )}
                                                {isAdmin && (
                                                    <DropdownMenuItem
                                                        className="cursor-pointer"
                                                        onClick={() => {
                                                            setDropdownOpen(false)
                                                            navigate("/dashboard/operation-logs")
                                                        }}
                                                    >
                                                        <div className="flex items-center gap-2 w-full">
                                                            <ScrollText />
                                                            管理员操作日志
                                                        </div>
                                                    </DropdownMenuItem>
                                                )}
                                            </DropdownMenuGroup>
                                            <DropdownMenuSeparator />
                                            <DropdownMenuItem
                                                onClick={handleLogout}
                                                className="cursor-pointer"
                                            >
                                                <LogOut />
                                                {t("Logout")}
                                            </DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                </>
                            )}
                        </div>
                    </div>
                </section>
                <div className={cn("flex mt-2 list-none", !profile && "hidden")}>
                    {profile && (
                        <>
                            <NavigationMenuItem>
                                <NzNavigationMenuLink
                                    asChild
                                    active={location.pathname === "/dashboard"}
                                    className={navigationMenuTriggerStyle()}
                                >
                                    <Link to="/dashboard">{t("Server")}</Link>
                                </NzNavigationMenuLink>
                            </NavigationMenuItem>
                            <NavigationMenuItem>
                                <NzNavigationMenuLink
                                    asChild
                                    active={location.pathname === "/dashboard/service"}
                                    className={navigationMenuTriggerStyle()}
                                >
                                    <Link to="/dashboard/service">{t("Service")}</Link>
                                </NzNavigationMenuLink>
                            </NavigationMenuItem>
                            <NavigationMenuItem>
                                <NzNavigationMenuLink
                                    asChild
                                    active={location.pathname === "/dashboard/cron"}
                                    className={navigationMenuTriggerStyle()}
                                >
                                    <Link to="/dashboard/cron">{t("Task")}</Link>
                                </NzNavigationMenuLink>
                            </NavigationMenuItem>
                            <NavigationMenuItem>
                                <NzNavigationMenuLink
                                    asChild
                                    active={
                                        location.pathname === "/dashboard/notification" ||
                                        location.pathname === "/dashboard/alert-rule" ||
                                        location.pathname === "/dashboard/server-expiry" ||
                                        location.pathname === "/dashboard/telegram-bot"
                                    }
                                    className={navigationMenuTriggerStyle()}
                                >
                                    <Link to="/dashboard/notification">{t("Notification")}</Link>
                                </NzNavigationMenuLink>
                            </NavigationMenuItem>
                            <NavigationMenuItem>
                                <NzNavigationMenuLink
                                    asChild
                                    active={location.pathname === "/dashboard/ddns"}
                                    className={navigationMenuTriggerStyle()}
                                >
                                    <Link to="/dashboard/ddns">{t("DDNS")}</Link>
                                </NzNavigationMenuLink>
                            </NavigationMenuItem>
                            <NavigationMenuItem>
                                <NzNavigationMenuLink
                                    asChild
                                    active={location.pathname === "/dashboard/nat"}
                                    className={navigationMenuTriggerStyle()}
                                >
                                    <Link to="/dashboard/nat">{t("NATT")}</Link>
                                </NzNavigationMenuLink>
                            </NavigationMenuItem>
                            <NavigationMenuItem>
                                <NzNavigationMenuLink
                                    asChild
                                    active={
                                        location.pathname === "/dashboard/server-group" ||
                                        location.pathname === "/dashboard/notification-group"
                                    }
                                    className={navigationMenuTriggerStyle()}
                                >
                                    <Link to="/dashboard/server-group">{t("Group")}</Link>
                                </NzNavigationMenuLink>
                            </NavigationMenuItem>
                            <NavigationMenuItem>
                                <NzNavigationMenuLink
                                    asChild
                                    active={location.pathname === "/dashboard/transfer"}
                                    className={navigationMenuTriggerStyle()}
                                >
                                    <Link to="/dashboard/transfer">{t("Transfer.Title")}</Link>
                                </NzNavigationMenuLink>
                            </NavigationMenuItem>
                        </>
                    )}
                </div>
            </NavigationMenu>
        </header>
    ) : (
        <header className="dashboard-header dashboard-header-mobile flex items-center gap-2 dark:bg-black/40 bg-muted border-b">
            <div className={cn("shrink-0", !profile && "hidden")}>
                {profile && (
                    <Drawer open={open} onOpenChange={setOpen}>
                        <DrawerTrigger aria-label="Toggle Menu" asChild>
                            <IconButton icon="menu" variant="ghost" />
                        </DrawerTrigger>
                        <DrawerContent>
                            <DrawerHeader className="text-left">
                                <DrawerTitle>{t("NavigateTo")}</DrawerTitle>
                                <DrawerDescription>
                                    {t("SelectAPageToNavigateTo")}
                                </DrawerDescription>
                            </DrawerHeader>
                            <div className="grid gap-1 px-4">
                                {pages.slice(0).map((item, index) => (
                                    <Link
                                        key={index}
                                        to={item.href ? item.href : "#"}
                                        className="py-1 text-sm"
                                        onClick={() => {
                                            setOpen(false)
                                        }}
                                    >
                                        {item.label}
                                    </Link>
                                ))}
                            </div>
                            <DrawerFooter>
                                <DrawerClose asChild>
                                    <Button variant="outline">{t("Close")}</Button>
                                </DrawerClose>
                            </DrawerFooter>
                        </DrawerContent>
                    </Drawer>
                )}
            </div>
            <Link
                className="dashboard-header-brand inline-flex min-w-0 flex-1 items-center"
                to={profile ? "/dashboard" : "#"}
            >
                <img
                    className="h-7 mr-1"
                    style={
                        brand.enabled
                            ? { height: brand.logoHeight, width: "auto", objectFit: "contain" }
                            : undefined
                    }
                    src={brand.enabled && brand.logo ? brand.logo : "/dashboard/logo.svg"}
                    alt=""
                />{" "}
                <span className="dashboard-header-title">
                    {brand.enabled && brand.title ? brand.title : t("nezha")}
                </span>
            </Link>
            <div className="dashboard-header-actions ml-auto flex items-center gap-1">
                <a
                    href={"/"}
                    rel="noopener noreferrer"
                    className="flex items-center text-nowrap gap-1 text-sm font-medium opacity-50 transition-opacity hover:opacity-100"
                >
                    {t("BackToHome")}
                </a>
                <ModeToggle />
                {profile && (
                    <>
                        <DropdownMenu open={dropdownOpen} onOpenChange={setDropdownOpen}>
                            <DropdownMenuTrigger asChild>
                                <Avatar
                                    role="button"
                                    tabIndex={0}
                                    aria-label="账户菜单"
                                    className="ml-1 h-8 w-8 cursor-pointer border-foreground border-[1px]"
                                >
                                    <AccountAvatarContent username={profile.username} />
                                </Avatar>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent className="w-56">
                                <DropdownMenuLabel>{profile.username}</DropdownMenuLabel>
                                <DropdownMenuSeparator />
                                <DropdownMenuGroup>
                                    <DropdownMenuItem
                                        onClick={() => {
                                            setDropdownOpen(false)
                                            navigate("/dashboard/profile")
                                        }}
                                        className="cursor-pointer"
                                    >
                                        <div className="flex items-center gap-2 w-full">
                                            <User2 />
                                            {t("Profile")}
                                        </div>
                                    </DropdownMenuItem>
                                    {isAdmin && (
                                        <DropdownMenuItem
                                            onClick={() => {
                                                setDropdownOpen(false)
                                                navigate("/dashboard/settings")
                                            }}
                                            className="cursor-pointer"
                                        >
                                            <div className="flex items-center gap-2 w-full">
                                                <Settings />
                                                {t("Settings")}
                                            </div>
                                        </DropdownMenuItem>
                                    )}
                                    {isAdmin && (
                                        <DropdownMenuItem
                                            className="cursor-pointer"
                                            onClick={() => {
                                                setDropdownOpen(false)
                                                navigate("/dashboard/settings/cards")
                                            }}
                                        >
                                            <div className="flex items-center gap-2 w-full">
                                                <LayoutGrid />
                                                卡片设置
                                            </div>
                                        </DropdownMenuItem>
                                    )}
                                    {isAdmin && (
                                        <DropdownMenuItem
                                            className="cursor-pointer"
                                            onClick={() => {
                                                setDropdownOpen(false)
                                                navigate("/dashboard/operation-logs")
                                            }}
                                        >
                                            <div className="flex items-center gap-2 w-full">
                                                <ScrollText />
                                                管理员操作日志
                                            </div>
                                        </DropdownMenuItem>
                                    )}
                                </DropdownMenuGroup>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={handleLogout} className="cursor-pointer">
                                    <LogOut />
                                    {t("Logout")}
                                    <DropdownMenuShortcut>⇧⌘Q</DropdownMenuShortcut>
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </>
                )}
            </div>
        </header>
    )
}

// https://github.com/streamich/react-use/blob/master/src/useInterval.ts
const useInterval = (callback: () => void, delay?: number | null) => {
    const savedCallback = useRef<() => void>(() => {})
    useEffect(() => {
        savedCallback.current = callback
    })
    useEffect(() => {
        if (delay !== null) {
            const interval = setInterval(() => savedCallback.current(), delay || 0)
            return () => clearInterval(interval)
        }
        return undefined
    }, [delay])
}

function Overview() {
    const { t } = useTranslation()
    const profile = useMainStore((store) => store.profile)
    const [timeString, setTimeString] = useState(DateTime.now().toFormat("HH:mm:ss"))
    useInterval(() => {
        setTimeString(DateTime.now().toFormat("HH:mm:ss"))
    }, 1000)
    return (
        <section className="dashboard-header-overview flex min-w-0 flex-1 flex-col gap-0.5">
            {profile && (
                <div className="flex items-center gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
                        <span className="truncate" title={profile.username}>
                            👋 Hi, {profile.username}
                        </span>
                        {profile?.login_ip && (
                            <p
                                className="dashboard-header-ip truncate font-medium text-muted-foreground"
                                title={profile.login_ip}
                            >
                                from {profile.login_ip}
                            </p>
                        )}
                    </div>
                </div>
            )}
            {!profile && <p className="text-sm font-semibold">{t("LoginFirst")}</p>}
            <div className="flex items-center gap-1.5">
                <p className="text-xs font-medium text-muted-foreground">{t("CurrentTime")}</p>
                <p className="text-xs font-medium tabular-nums">{timeString}</p>
            </div>
        </section>
    )
}
