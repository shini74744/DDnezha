import { AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useDashboardFeature } from "@appearance/admin/components/dashboard-appearance"

// A blank profile override follows the header in both layouts.
export function AccountAvatarContent({
    username,
    large = false,
}: {
    username: string
    large?: boolean
}) {
    const brand = useDashboardFeature("brand")
    const configured = brand.enabled && ((large && brand.profileAvatar) || brand.avatar)
    const src =
        configured ||
        "https://api.dicebear.com/7.x/notionists/svg?seed=" + encodeURIComponent(username)
    return (
        <>
            <AvatarImage src={src} alt={username} />
            <AvatarFallback role="img" aria-label={username} title={username}>
                {Array.from(username.trim())[0]?.toUpperCase() || "?"}
            </AvatarFallback>
        </>
    )
}
