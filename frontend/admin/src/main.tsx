// NOTE: Do not modify the import order unless absolutely necessary.
import { lazyPage } from "./components/lazy-page"
import { createRoot } from "react-dom/client"
import { RouterProvider, createBrowserRouter } from "react-router-dom"

import "./index.css"
import "./lib/i18n"

import { AuthProvider } from "./hooks/useAuth"
import { NotificationProvider } from "./hooks/useNotfication"
import { ServerProvider } from "./hooks/useServer"

import Root from "./routes/root"
import ErrorPage from "./error-page"

import ProtectedRoute from "./routes/protect"
import LoginPage from "./routes/login"

const BackupPage = lazyPage(() => import("@/routes/backup"))
const CronPage = lazyPage(() => import("./routes/cron"))
const ServerPage = lazyPage(() => import("./routes/server"))
const ServicePage = lazyPage(() => import("./routes/service"))
const DDNSPage = lazyPage(() => import("./routes/ddns"))
const NATPage = lazyPage(() => import("./routes/nat"))
const NotificationGroupPage = lazyPage(() => import("./routes/notification-group"))
const ServerGroupPage = lazyPage(() => import("./routes/server-group"))
const AlertRulePage = lazyPage(() => import("./routes/alert-rule"))
const TelegramBotPage = lazyPage(() => import("./routes/telegram-bot"))
const NotificationPage = lazyPage(() => import("./routes/notification"))
const ServerExpiryPage = lazyPage(() => import("./routes/server-expiry"))
const SSHLoginPage = lazyPage(() => import("./routes/ssh-login"))
const OnlineUserPage = lazyPage(() => import("./routes/online-user"))
const AdminOperationLogs = lazyPage(() => import("./routes/operation-logs"))
const ProfilePage = lazyPage(() => import("./routes/profile"))
const SettingsPage = lazyPage(() => import("./routes/settings"))
const CardSettings = lazyPage(() => import("../../../appearance/admin/pages/card-settings"))
const SettingsLayout = lazyPage(() => import("./routes/settings-layout"))
const IconSettings = lazyPage(() => import("../../../appearance/admin/pages/icon-settings"))
const AppearancePage = lazyPage(() => import("../../../appearance/admin/pages/appearance"))
const DashboardAppearancePage = lazyPage(() => import("../../../appearance/admin/pages/dashboard-appearance"))
const TransferPage = lazyPage(() => import("./routes/transfer"))
const UserPage = lazyPage(() => import("./routes/user"))
const WAFPage = lazyPage(() => import("./routes/waf"))
const ApiTokensPage = lazyPage(() => import("./routes/api-tokens"))
const TerminalPage = lazyPage(() => import("./components/terminal").then(module => ({ default: module.TerminalPage })))

const router = createBrowserRouter([
    {
        path: "/dashboard",
        element: (
            <AuthProvider>
                <ProtectedRoute>
                    <Root />
                </ProtectedRoute>
            </AuthProvider>
        ),
        errorElement: <ErrorPage />,
        children: [
            {
                path: "/dashboard/login",
                element: <LoginPage />,
            },
            {
                path: "/dashboard",
                element: (
                    <ServerProvider withServerGroup>
                        <ServerPage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/service",
                element: (
                    <ServerProvider withServer>
                        <NotificationProvider withNotifierGroup>
                            <ServicePage />
                        </NotificationProvider>
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/cron",
                element: (
                    <ServerProvider withServer>
                        <NotificationProvider withNotifierGroup>
                            <CronPage />
                        </NotificationProvider>
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/telegram-bot",
                element: <NotificationProvider withNotifierGroup><TelegramBotPage /></NotificationProvider>,
            },
            {
                path: "/dashboard/ssh-login",
                element: <NotificationProvider withNotifierGroup><SSHLoginPage /></NotificationProvider>,
            },
            {
                path: "/dashboard/server-expiry",
                element: <NotificationProvider withNotifierGroup><ServerExpiryPage /></NotificationProvider>,
            },
            {
                path: "/dashboard/alert-rule",
                element: (
                    <NotificationProvider withNotifierGroup>
                        <AlertRulePage />
                    </NotificationProvider>
                ),
            },
            {
                path: "/dashboard/ddns",
                element: <DDNSPage />,
            },
            {
                path: "/dashboard/nat",
                element: <NATPage />,
            },
            {
                path: "/dashboard/server-group",
                element: (
                    <ServerProvider withServer>
                        <ServerGroupPage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/notification-group",
                element: (
                    <NotificationProvider withNotifier>
                        <NotificationGroupPage />
                    </NotificationProvider>
                ),
            },
            {
                path: "/dashboard/terminal/:id",
                element: <TerminalPage />,
            },
            {
                path: "/dashboard/notification",
                element: (
                    <NotificationProvider withNotifierGroup>
                        <NotificationPage />
                    </NotificationProvider>
                ),
            },
            {
                path: "/dashboard/operation-logs",
 element: <AdminOperationLogs/>,
 },
 {
 path: "/dashboard/profile",
                element: (
                    <ServerProvider withServer withServerGroup>
                        <ProfilePage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/settings",
                element: <SettingsLayout />,
                children: [
                    {
                        index: true,
                        element: (
                            <NotificationProvider withNotifierGroup>
                                <SettingsPage />
                            </NotificationProvider>
                        ),
                    },
                    { path: "icons", element: <IconSettings /> },
                    { path: "cards", element: <CardSettings /> },
                    { path: "dashboard-appearance", element: <DashboardAppearancePage /> },
                    { path: "appearance", element: <AppearancePage /> },
                    { path: "user", element: <UserPage /> },
                    { path: "waf", element: <WAFPage /> },
                    { path: "online-user", element: <OnlineUserPage /> },
                    { path: "api-tokens", element: <ApiTokensPage /> },
                    { path: "backup", element: <BackupPage /> },
                ],
            },
            {
                path: "/dashboard/transfer",
                element: <TransferPage />,
            },
        ],
    },
])

createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />)
