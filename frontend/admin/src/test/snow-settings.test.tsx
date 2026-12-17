import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, expect, test } from "vitest"
import { SnowSettings } from "@appearance/admin/components/snow-settings"
import { definitions, normalize, validate } from "@appearance/admin/settings/appearance-config"
import { normalize as normalizeSite } from "@appearance/site/config"

afterEach(cleanup)
test("preserves legacy counts and interval and saves the two snow styles independently", () => {
    const old = { enabled: true, count: 51, mobileCount: 16, interval: 720 }
    const config = normalize(JSON.stringify({ version: 1, enabled: true, features: { snow: old } }))
    const snow = config.features.snow
    expect(snow).toEqual({ ...old, desktopAccumulation: false, mobileAccumulation: true })
    const def = definitions.find(d => d.key === "snow")!
    const view = () => <SnowSettings definition={def} value={config.features.snow}
        onChange={v => { config.features.snow = v }} />
    const { rerender } = render(view())
    const desktop = within(screen.getByRole("group", { name: "电脑端" }))
    const mobile = within(screen.getByRole("group", { name: "手机端" }))
    expect(screen.queryByText("积雪")).toBeNull()
    fireEvent.click(desktop.getByLabelText("飘雪"))
    rerender(view())
    expect(config.features.snow.mobileAccumulation).toBe(true)
    fireEvent.click(mobile.getByLabelText("经典"))
    rerender(view())
    expect(validate(config)).toBe("")
    expect(normalizeSite(JSON.stringify(config)).features.snow).toEqual({
        ...old, desktopAccumulation: true, mobileAccumulation: false,
    })
})
