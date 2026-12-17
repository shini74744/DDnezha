import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindServerGridWheel } from "@/lib/server-grid-wheel";

let main: HTMLElement, card: HTMLElement, unbind: () => void;
const tick = () => vi.advanceTimersToNextFrame();
function beginBurst(direction = 1) {
	// The browser applies the first tick. Tests below measure additional
	// distance relative to the browser's resulting scroll position.
	expect(wheel(direction * 560 / devicePixelRatio)).toBe(false);
}
function wheel(deltaY: number, options: WheelEventInit = {}) {
	const event = new WheelEvent("wheel", { deltaY, cancelable: true, bubbles: true, ...options });
	card.dispatchEvent(event);
	return event.defaultPrevented;
}
beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("innerHeight", 900);
	vi.stubGlobal("devicePixelRatio", 1);
	vi.stubGlobal("scrollY", 500);
	vi.stubGlobal("scrollTo", ({ top }: ScrollToOptions) => {
		vi.stubGlobal("scrollY", Math.min(6000, Math.max(0, top!)));
	});
	main = document.createElement("main");
	card = document.createElement("article");
	main.append(card);
	document.body.append(main);
	unbind = bindServerGridWheel(main);
});
afterEach(() => {
	unbind();
	main.remove();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it.each([0.75, 1, 1.25, 2])("keeps the full distance in both directions at %s density", scale => {
	vi.stubGlobal("devicePixelRatio", scale);
	beginBurst();
	expect(wheel(1200 / scale)).toBe(true);
	wheel(900 / scale);
	tick();
	expect(scrollY).toBeGreaterThan(500);
	expect(scrollY).toBeLessThanOrEqual(800);
	vi.advanceTimersByTime(300);
	expect(scrollY).toBeCloseTo(2600);
	beginBurst(-1);
	wheel(-2100 / scale);
	vi.advanceTimersByTime(300);
	expect(scrollY).toBeCloseTo(500);
});
it("discards queued travel immediately on reversal and stops at the page boundary", () => {
	beginBurst();
	wheel(2400);
	tick();
	const y = scrollY;
	wheel(-3000);
	tick();
	expect(scrollY).toBeLessThan(y);
	vi.advanceTimersByTime(300);
	expect(scrollY).toBe(0);
	expect(vi.getTimerCount()).toBe(0);
});
it("leaves small deltas, zoom, modified input, horizontal motion and nested scrolling native", () => {
	expect(wheel(9)).toBe(false);
	for (const options of [{ctrlKey:true}, {shiftKey:true}, {metaKey:true}, {altKey:true},
		{deltaMode:1}, {deltaMode:2}, {deltaX:15}, {cancelable:false}, {buttons:1}]) {
		expect(wheel(300, options)).toBe(false);
	}
	card.setAttribute("role", "dialog");
	expect(wheel(300)).toBe(false);
	card.removeAttribute("role");
	Object.defineProperty(card, "scrollHeight", {value:800});
	card.style.overflowY = "auto";
	expect(wheel(300)).toBe(false);
	expect(vi.getTimerCount()).toBe(0);
});
it.each([0.75, 1, 1.25, 2])("leaves ordinary wheel ticks native at %s density", scale => {
	vi.stubGlobal("devicePixelRatio", scale);
	for (const delta of [48, 100, 120, 240, 280]) {
		expect(wheel(delta / scale)).toBe(false);
		expect(wheel(-delta / scale)).toBe(false);
	}
	expect(vi.getTimerCount()).toBe(0);
	expect(scrollY).toBe(500);
});
it("stops a burst and returns a small reversing tick to the browser immediately", () => {
	beginBurst();
	expect(wheel(1300)).toBe(true);
	tick();
	const before = scrollY;
	expect(wheel(-100)).toBe(false);
	vi.advanceTimersByTime(300);
	expect(scrollY).toBe(before);
	expect(vi.getTimerCount()).toBe(0);
});
it("leaves already handled wheel events alone", () => {
	card.addEventListener("wheel", event => event.preventDefault());
	wheel(400);
	expect(vi.getTimerCount()).toBe(0);
});
it.each(["keydown", "pointerdown", "blur", "visibilitychange"])("cancels pending travel on %s", event => {
	beginBurst();
	wheel(900);
	(event === "visibilitychange" ? document : window).dispatchEvent(new Event(event));
	tick();
	expect(scrollY).toBe(500);
});
it("does not fight an external scroll or scroll after leaving the list", () => {
	beginBurst();
	wheel(900);
	vi.stubGlobal("scrollY", 1527);
	tick();
	expect(scrollY).toBe(1527);
	beginBurst(-1);
	expect(wheel(-460)).toBe(true);
	unbind();
	tick();
	expect(scrollY).toBe(1527);
	expect(wheel(150)).toBe(false);
});

it("has no blocking listener at rest or during ordinary wheel input", () => {
	unbind();
	const add = vi.spyOn(main, "addEventListener");
	const remove = vi.spyOn(main, "removeEventListener");
	unbind = bindServerGridWheel(main);
	for (let i = 0; i < 15; i++) expect(wheel(112)).toBe(false);
	expect(add.mock.calls).toEqual([["wheel", expect.any(Function), { passive: true }]]);
	beginBurst();
	expect(wheel(620)).toBe(true);
	expect(add).toHaveBeenCalledTimes(2);
	vi.advanceTimersByTime(220);
	expect(remove).toHaveBeenCalledWith("wheel", add.mock.calls[1][1]);
	beginBurst();
	expect(wheel(520, {ctrlKey:true})).toBe(false);
	expect(vi.getTimerCount()).toBe(0);
});
it("can arm a burst from a non-cancelable passive event", () => {
	expect(wheel(500, { cancelable: false })).toBe(false);
	expect(wheel(820)).toBe(true);
	vi.advanceTimersByTime(300);
	expect(scrollY).toBe(1320);
});
