import { cleanup, fireEvent, render } from "@testing-library/react"
import { StrictMode } from "react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { DashboardAppearanceProvider } from "../../../../appearance/admin/components/dashboard-appearance"
import { dashboardDefaults } from "../../../../appearance/admin/settings/dashboard-appearance"

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
})

function fixture(options = {}) {
    const config = dashboardDefaults()
    config.enabled = true
    Object.assign(config.features.effects, options)
    const content = () => (
        <StrictMode>
            <DashboardAppearanceProvider raw={JSON.stringify(config)}>
                <main>
                    <h1>后台美化</h1>
                    <button type="button"><span>保存</span></button>
                    <input />
                    <div role="menuitem">切换</div>
                </main>
            </DashboardAppearanceProvider>
        </StrictMode>
    )
    const view = render(content())
    return {
        config,
        view,
        click: (x = 110) => fireEvent.click(view.getByRole("heading"), {clientX: x, clientY: 85}),
        refresh: () => view.rerender(content()),
        pieces: () => Array.from(view.container.querySelectorAll<HTMLElement>(".nz-dashboard-shatter")),
        words: () => Array.from(view.container.querySelectorAll<HTMLElement>(".nz-dashboard-word")),
    }
}

test("batches clicks once per frame, recycles each kind and preserves the word sequence", () => {
    const ui = fixture()
    ui.click()
    ui.click(220)
    expect(ui.pieces()).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(20)
    const pieces = ui.pieces()
    expect(pieces).toHaveLength(40)
    expect(pieces[0].style.left).toBe("110px")
    expect(pieces[39].style.left).toBe("220px")
    expect(pieces[39].style.top).toBe("85px")
    expect(ui.words().map(x => x.textContent)).toEqual(["❤富强❤", "❤民主❤"])
    expect(vi.getTimerCount()).toBe(1)
    for (const node of [...pieces, ...ui.words()]) fireEvent.animationEnd(node)
    expect(ui.pieces()).toHaveLength(0)
    expect(ui.words()).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
    ui.click(330)
    vi.advanceTimersByTime(20)
    expect(ui.pieces()).toHaveLength(20)
    expect(ui.pieces().every(node => pieces.includes(node) && node.style.left === "330px")).toBe(true)
    expect(ui.words()[0].textContent).toBe("❤文明❤")
})

test("does not decorate input controls and honors the separate text and fragment settings", () => {
    const ui = fixture({clickWord: false, shatterCount: 3})
    for (const el of [ui.view.getByText("保存"), ui.view.getByRole("textbox"), ui.view.getByRole("menuitem")]) {
        fireEvent.click(el)
    }
    vi.advanceTimersByTime(20)
    expect(ui.pieces()).toHaveLength(0)
    expect(ui.words()).toHaveLength(0)
    ui.click()
    vi.advanceTimersByTime(20)
    expect(ui.pieces()).toHaveLength(3)
    expect(ui.words()).toHaveLength(0)
    Object.assign(ui.config.features.effects, {clickWord: true, shatter: false})
    ui.refresh()
    ui.click()
    vi.advanceTimersByTime(20)
    expect(ui.pieces()).toHaveLength(0)
    expect(ui.words()).toHaveLength(1)
    ui.config.features.effects.clickEffect = false
    ui.refresh()
    ui.click()
    vi.advanceTimersByTime(20)
    expect(ui.words()).toHaveLength(0)
    expect(ui.pieces()).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
})

test("keeps the last 400 plus one batch, and expires cancelled animations with one timer", () => {
    const ui = fixture({shatterCount: 100})
    for (let i = 0; i < 10; i++) ui.click(i)
    vi.advanceTimersByTime(20)
    expect(ui.pieces().length + ui.words().length).toBe(501)
    expect(ui.pieces().filter(node => node.style.left === "9px")).toHaveLength(100)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(1580)
    expect(ui.pieces()).toHaveLength(0)
    expect(ui.words()).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
})

test("one expired batch does not remove a newer click and unmount cancels pending work", () => {
    const ui = fixture({shatterCount: 1})
    ui.click()
    vi.advanceTimersByTime(800)
    ui.click(90)
    vi.advanceTimersByTime(800)
    expect(ui.pieces()).toHaveLength(1)
    expect(ui.pieces()[0].style.left).toBe("90px")
    ui.click()
    ui.view.unmount()
    fireEvent.click(document)
    expect(vi.getTimerCount()).toBe(0)
    expect(document.querySelector("[data-nz-dashboard-effects]")).toBeNull()
})
