import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindServerGridWheel } from "@/lib/server-grid-wheel";

let main: HTMLElement, card: HTMLElement, unbind: () => void;
const tick = () => vi.advanceTimersToNextFrame();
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
	expect(wheel(1200 / scale)).toBe(true);
	wheel(900 / scale);
	tick();
	expect(scrollY).toBeGreaterThan(500);
	expect(scrollY).toBeLessThanOrEqual(800);
	vi.advanceTimersByTime(300);
	expect(scrollY).toBeCloseTo(2600);
	wheel(-2100 / scale);
	vi.advanceTimersByTime(300);
	expect(scrollY).toBeCloseTo(500);
});
it("discards queued travel immediately on reversal and stops at the page boundary", () => {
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
it("leaves already handled wheel events alone", () => {
	card.addEventListener("wheel", event => event.preventDefault());
	wheel(400);
	expect(vi.getTimerCount()).toBe(0);
});
it.each(["keydown", "pointerdown", "blur", "visibilitychange"])("cancels pending travel on %s", event => {
	wheel(900);
	(event === "visibilitychange" ? document : window).dispatchEvent(new Event(event));
	tick();
	expect(scrollY).toBe(500);
});
it("does not fight an external scroll or scroll after leaving the list", () => {
	wheel(900);
	vi.stubGlobal("scrollY", 1527);
	tick();
	expect(scrollY).toBe(1527);
	wheel(-460);
	unbind();
	tick();
	expect(scrollY).toBe(1527);
	expect(wheel(150)).toBe(false);
});
