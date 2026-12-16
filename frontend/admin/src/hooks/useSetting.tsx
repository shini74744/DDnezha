import { swrFetcher } from "@/api/api"
import { useAuth } from "@/hooks/useAuth"
import { ModelSettingResponse } from "@/types"
import useSWR from "swr"

export default function useSetting() {
    const { profile, loading } = useAuth()
    // Guest settings omit admin-only fields. Never reuse that cache after login,
    // or expose a previous user's settings after logout/account changes.
    const url = profile ? "/api/v1/setting" : "/api/v1/login-options"
    const key = loading ? null : [url, profile?.id ?? "guest", profile?.role ?? "guest"] as const
    return useSWR<ModelSettingResponse>(key, ([url]) => swrFetcher<ModelSettingResponse>(url))
}
