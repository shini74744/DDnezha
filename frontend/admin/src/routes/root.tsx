import { ServiceUnavailableError } from "@/api/api"
import { AdminConfirmProvider } from "@/components/ui/admin-confirm"
import Header from "@/components/header"
import {DashboardUTCText} from "@/components/dashboard-utilities"
import {DashboardAppearanceProvider} from "@appearance/admin/components/dashboard-appearance"
import {normalizeDashboard} from "@appearance/admin/settings/dashboard-appearance"
import { ThemeProvider } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { Toaster } from "@/components/ui/sonner"
import useSetting from "@/hooks/useSetting"
import i18n from "@/lib/i18n"
import { InjectContext } from "@/lib/inject"
import { Suspense, useEffect } from "react"
import { useTranslation } from "react-i18next"
import { Outlet } from "react-router-dom"
import "./dashboard-layout.css"

export default function Root() {
    const { t } = useTranslation()
    const { data: settingData, error, isValidating, mutate } = useSetting()

    useEffect(() => {
        const c=normalizeDashboard(settingData?.config?.dashboard_appearance_config)
        document.title = c.enabled&&c.features.brand.enabled&&c.features.brand.title ? c.features.brand.title : settingData?.config?.site_name || "哪吒监控 Nezha Monitoring"
    }, [settingData?.config?.site_name,settingData?.config?.dashboard_appearance_config])

    useEffect(() => {
        if (settingData?.config?.custom_code_dashboard) {
            InjectContext(settingData?.config?.custom_code_dashboard)
        }
    }, [settingData?.config?.custom_code_dashboard])

    useEffect(() => {
        if (settingData?.config?.language && !localStorage.getItem("language")) {
            i18n.changeLanguage(settingData?.config?.language)
        }
    }, [settingData?.config?.language])

    if (error) {
        // A failed settings fetch can prevent the install menu itself from mounting.
        // Keep access and authentication errors on their existing path.
        if (!(error instanceof ServiceUnavailableError || error instanceof TypeError)) throw error
        return (
            <ThemeProvider defaultTheme="system">
                <main className="grid min-h-screen place-items-center bg-background p-4 text-foreground">
                    <div className="max-w-sm space-y-4 rounded-xl border bg-card p-6 text-center shadow-sm">
                        <p role="alert" className="text-sm">
                            {t("InstallHint.SettingsFailed")}
                        </p>
                        <Button type="button" disabled={isValidating} onClick={() => void mutate()}>
                            {isValidating ? t("Loading") : t("InstallHint.Retry")}
                        </Button>
                    </div>
                </main>
            </ThemeProvider>
        )
    }

    if (!settingData) {
        return null
    }

    const wallpaper = settingData.config?.login_background
    return (
        <ThemeProvider defaultTheme="system">
            <DashboardAppearanceProvider raw={settingData?.config?.dashboard_appearance_config}>
            <AdminConfirmProvider>
            <DashboardUTCText/>
            <section className="dashboard-page-frame text-sm mx-auto h-full flex flex-col justify-between"
                data-login-wallpaper={wallpaper ? "" : undefined}>
                {wallpaper && <img className="dashboard-login-image" alt="" aria-hidden="true"
                    referrerPolicy="no-referrer" src={wallpaper} fetchPriority="high" />}
                <div className="dashboard-page-surface">
                    <Header />
                    <div className="dashboard-shell dashboard-content">
                        <Suspense fallback={
                            <div className="pointer-events-none fixed top-1/2 left-[50vw] -translate-x-1/2 -translate-y-1/2 whitespace-nowrap text-sm text-muted-foreground" role="status">
                                {t("Loading")}…
                            </div>
                        }>
                            <Outlet />
                        </Suspense>
                    </div>
                </div>
                <footer className="mx-5 py-5 text-foreground/50 font-light text-xs text-center">
                    &copy; 2019-{new Date().getFullYear()} {t("nezha")} {settingData?.version}
                </footer>
            </section>
            <Toaster />
            </AdminConfirmProvider>
            </DashboardAppearanceProvider>
        </ThemeProvider>
    )
}
