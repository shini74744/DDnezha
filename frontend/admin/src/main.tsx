import BackupPage from "@/routes/backup"
// NOTE: Do not modify the import order unless absolutely necessary.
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
import CronPage from "./routes/cron"
import LoginPage from "./routes/login"
import ServerPage from "./routes/server"
import ServicePage from "./routes/service"
import { TerminalPage } from "./components/terminal"
import DDNSPage from "./routes/ddns"
import NATPage from "./routes/nat"
import NotificationGroupPage from "./routes/notification-group"
import ServerGroupPage from "./routes/server-group"
import AlertRulePage from "./routes/alert-rule"
import TelegramBotPage from "./routes/telegram-bot"
import NotificationPage from "./routes/notification"
import ServerExpiryPage from "./routes/server-expiry"
import SSHLoginPage from "./routes/ssh-login"
import OnlineUserPage from "./routes/online-user"
import AdminOperationLogs from "./routes/operation-logs"
import ProfilePage from "./routes/profile"
import SettingsPage from "./routes/settings"
import CardSettings from "../../../appearance/admin/pages/card-settings"
import SettingsLayout from "./routes/settings-layout"
import IconSettings from "../../../appearance/admin/pages/icon-settings"
import AppearancePage from "../../../appearance/admin/pages/appearance"
import DashboardAppearancePage from "../../../appearance/admin/pages/dashboard-appearance"
import TransferPage from "./routes/transfer"
import UserPage from "./routes/user"
import WAFPage from "./routes/waf"
import ApiTokensPage from "./routes/api-tokens"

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
