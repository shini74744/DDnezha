import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { supportsGlassTiles, trackGridPaint, useServerGridSizing } from "@/hooks/use-server-grid-sizing";

function List({ glass, ids }: { glass: boolean; ids: number[] }) {
	const ref = useServerGridSizing(true, glass, ids);
	return (
		<section ref={ref}>
			{ids.map(id => <div key={id} data-server-card="" className="bg-card" />)}
			{glass && supportsGlassTiles() && <div data-glass-tiles aria-hidden="true" />}
		</section>
	);
}

const originalResizeObserver = window.ResizeObserver;

afterEach(() => {
	window.ResizeObserver = originalResizeObserver;
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function install(ua: string) {
	let resize: () => void = () => {};
	vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(ua);
	vi.stubGlobal("CSS", { supports: () => true });
	window.ResizeObserver = class {
		constructor(cb: ResizeObserverCallback) { resize = () => cb([], this); }
		observe() {}
		unobserve() {}
		disconnect() {}
	};
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
		const card = this.hasAttribute("data-server-card");
		return new DOMRect(12, card ? 20 + Number(this.style.order) * 98 : 20, 320, card ? 90 : 600);
	});
	return () => resize();
}

it("positions independent glass behind content, updates ranks and clears tiles", () => {
	const measure = install("Chrome/153.0.0.0");
	const view = render(<List ids={[1, 0, 2]} glass />);
	const grid = view.container.querySelector("section")!;
	const layer = grid.querySelector("[data-glass-tiles]")!;
	measure();
	expect(grid.hasAttribute("data-card-glass")).toBe(true);
	expect(grid.hasAttribute("data-grid-glass")).toBe(false);
	expect(layer.children).toHaveLength(3);
	const tile = layer.firstElementChild as HTMLElement;
	expect(tile.style.top).toBe("0px");
	expect(tile.style.width).toBe("320px");
	expect(tile.style.height).toBe("90px");
	view.rerender(<List ids={[2, 1]} glass />);
	measure();
	expect(layer.children).toHaveLength(2);
	expect(layer.firstElementChild).toBe(tile);
	expect(tile.style.top).toBe("98px");
	view.rerender(<List ids={[2, 1]} glass={false} />);
	expect(layer.children).toHaveLength(0);
	expect(grid.hasAttribute("data-card-glass")).toBe(false);
});

it("preserves the shared path on other engines and clears it when disabled", () => {
	const measure = install("AppleWebKit/605.1.15 Version/18.6 Mobile Safari/604.1");
	const view = render(<List ids={[0, 1]} glass />);
	measure();
	const grid = view.container.querySelector("section")!;
	expect(grid.hasAttribute("data-grid-glass")).toBe(true);
	expect(grid.style.getPropertyValue("--server-glass-outline")).toContain("path(");
	expect(grid.querySelector("[data-glass-tiles]")).toBeNull();
	view.rerender(<List ids={[0, 1]} glass={false} />);
	expect(grid.style.getPropertyValue("--server-glass-outline")).toBe("");
});

it("only syncs rapid jumps and keeps paint stable through reversals until idle", () => {
	vi.useFakeTimers();
	const grid = document.createElement("section");
	vi.stubGlobal("scrollY", 0);
	const stop = trackGridPaint(grid);
	const scroll = (elapsed: number, y: number) => {
		vi.advanceTimersByTime(elapsed);
		vi.stubGlobal("scrollY", y);
		window.dispatchEvent(new Event("scroll"));
	};
	const armed = () => grid.hasAttribute("data-sync-paint");
	try {
		expect(armed()).toBe(false);
		scroll(100, 100);
		scroll(250, 530);
		expect(armed()).toBe(false);
		scroll(40, 695);
		expect(armed()).toBe(false);
		scroll(40, 855);
		expect(armed()).toBe(true);
		scroll(250, 465);
		scroll(300, 110);
		scroll(400, 10);
		expect(armed()).toBe(true);
		vi.advanceTimersByTime(100);
		expect(armed()).toBe(true);
		vi.advanceTimersByTime(500);
		expect(armed()).toBe(false);
		scroll(900, 810);
		expect(armed()).toBe(false);
		scroll(80, 70);
		expect(armed()).toBe(true);
		stop();
		scroll(25, 0);
		expect(armed()).toBe(false);
	} finally {
		stop();
		vi.useRealTimers();
	}
});

it("arms on fast wheel input before scroll, ignoring zoom, menus and coalesced slow ticks", () => {
	vi.useFakeTimers();
	const grid = document.createElement("section");
	const card = document.createElement("article");
	grid.append(card);
	vi.stubGlobal("devicePixelRatio", 1);
	const stop = trackGridPaint(grid);
	const wheel = (timeStamp: number, deltaY: number, options: WheelEventInit = {}) => {
		const event = new WheelEvent("wheel", { bubbles: true, deltaY, ...options });
		Object.defineProperty(event, "timeStamp", { value: timeStamp });
		card.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	};
	const armed = () => grid.hasAttribute("data-sync-paint");
	try {
		wheel(1, 60);
		wheel(145, 190);
		wheel(180, 600, { ctrlKey: true });
		card.setAttribute("role", "listbox");
		wheel(300, 750);
		card.removeAttribute("role");
		expect(armed()).toBe(false);
		wheel(520, -76);
		wheel(541, -183);
		expect(armed()).toBe(true);
		vi.advanceTimersByTime(850);
		wheel(1391, 780);
		vi.advanceTimersByTime(600);
		expect(armed()).toBe(true);
		vi.advanceTimersByTime(601);
		expect(armed()).toBe(false);
		stop();
		wheel(3000, -1000);
		expect(armed()).toBe(false);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		stop();
		vi.useRealTimers();
	}
});
