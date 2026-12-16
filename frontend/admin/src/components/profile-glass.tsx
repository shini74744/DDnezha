import { Card } from "@/components/ui/card"
import { useDashboardAppearance } from "@appearance/admin/components/dashboard-appearance"
import {
    type ComponentProps,
    type ReactNode,
    createContext,
    useContext,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from "react"

import "./profile-glass.css"

const Background = createContext<HTMLCanvasElement | null>(null)

// Work at the resolution needed by the blur, with an upper bound even on 4K displays.
// Keep the image inside the painting pipeline. No readback or cross-origin export.
function blurWallpaper(img: HTMLImageElement, blur: number) {
    const w = document.documentElement.clientWidth,
        h = window.innerHeight
    const scale = Math.min(0.5, 800 / w, 540 / h)
    const width = Math.round(w * scale),
        height = Math.round(h * scale)
    const src = document.createElement("canvas"),
        result = document.createElement("canvas")
    src.width = result.width = width
    src.height = result.height = height
    const input = src.getContext("2d"),
        output = result.getContext("2d")
    if (!input || !output || !("filter" in output) || !width || !height) return null
    const cover = Math.max(width / img.naturalWidth, height / img.naturalHeight)
    const dw = img.naturalWidth * cover,
        dh = img.naturalHeight * cover
    input.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh)
    // Keep the edges opaque where the filter samples outside the viewport.
    output.drawImage(src, 0, 0)
    output.filter = "blur(" + blur * scale + "px)"
    output.drawImage(src, 0, 0)
    return result
}

export function ProfileGlass({ children }: { children: ReactNode }) {
    const config = useDashboardAppearance()
    const { background: b, appearance: a } = config.features
    const [wallpaper, setWallpaper] = useState<HTMLCanvasElement | null>(null)
    const image =
        config.enabled &&
        a.enabled &&
        b.enabled &&
        b.attachment === "fixed" &&
        b.size === "cover" &&
        ["center", "center center", "50% 50%"].includes(b.position) &&
        b.repeat === "no-repeat" &&
        /\.(jpe?g)([?#]|$)/i.test(b.image)
            ? b.image
            : ""
    const blur = /^\d+(\.\d+)?px$/.test(a.blur) ? parseFloat(a.blur) : 0

    useEffect(() => {
        setWallpaper(null)
        if (!image || blur < 4 || !CSS.supports("clip-path", "inset(0 round 8px)")) return
        const desktop = matchMedia("(min-width: 769px)")
        let disposed = false,
            timeout = 0
        const img = new Image()
        img.decoding = "async"
        const render = () => {
            if (disposed || !desktop.matches || !img.naturalWidth) return
            try {
                setWallpaper(blurWallpaper(img, blur))
            } catch {
                setWallpaper(null)
            }
        }
        const resize = () => {
            window.clearTimeout(timeout)
            if (!desktop.matches) {
                setWallpaper(null)
                return
            }
            if (!img.src) img.src = image
            else timeout = window.setTimeout(render, 150)
        }
        img.onload = render
        resize()
        window.addEventListener("resize", resize)
        return () => {
            disposed = true
            img.onload = null
            window.clearTimeout(timeout)
            window.removeEventListener("resize", resize)
        }
    }, [image, blur])
    return <Background.Provider value={wallpaper}>{children}</Background.Provider>
}

export function ProfileGlassCard({ children, ...props }: ComponentProps<typeof Card>) {
    const image = useContext(Background)
    const layer = useRef<HTMLCanvasElement>(null)
    useLayoutEffect(() => {
        const canvas = layer.current
        if (!image || !canvas) return
        const surface = canvas.parentElement?.parentElement
        if (!surface) return
        const ctx = canvas.getContext("2d")
        if (!ctx) return
        ctx.drawImage(image, 0, 0)
        surface.setAttribute("data-profile-glass", "")
        return () => surface.removeAttribute("data-profile-glass")
    }, [image])
    return (
        <Card {...props}>
            {children}
            {image && (
                <span aria-hidden="true" className="profile-wallpaper">
                    <canvas ref={layer} width={image.width} height={image.height} />
                </span>
            )}
        </Card>
    )
}
