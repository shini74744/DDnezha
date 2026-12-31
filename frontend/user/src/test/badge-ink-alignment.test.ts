import { describe, it, expect, vi } from "vitest";
import { visibleBody, observeBadgeText } from "@/lib/badge-ink-alignment";
describe("visible text body independent from icon and line metrics", () => {
	it.each([
		[
			[0, 0, 10, 20, 10, 0],
			[2, 5],
		],
		[
			[0, 1, 100, 100, 100, 1, 0],
			[2, 5],
		],
		[
			[0, 100, 100, 10, 0],
			[1, 4],
		],
		[
			[0, 0, 50, 50, 0, 0],
			[2, 4],
		],
		[
			[0, 5, 0],
			[1, 2],
		],
	])("uses one ink rule for every language", (rows, expected) =>
		expect(visibleBody(rows)).toEqual(expected));
	it.each([
		[[]],
		[[0, 0]],
		[[NaN]],
		[[Infinity]],
	])("retains native text when there is no measurable ink", (rows) =>
		expect(visibleBody(rows)).toBeUndefined());
	it("does not change the result when opacity changes", () =>
		expect(visibleBody([0, 2, 200, 200, 2, 0])).toEqual(
			visibleBody([0, 1, 100, 100, 1, 0]),
		));
	it("does not measure every badge while the user scrolls", () => {
		const badge = document.createElement("span");
		const measure = vi.spyOn(badge, "getBoundingClientRect");
		const stop = observeBadgeText(badge);
		try {
			for (let i = 0; i < 8; i++) window.dispatchEvent(new Event("scroll"));
			expect(measure).not.toHaveBeenCalled();
		} finally {
			stop();
		}
	});
	it("shares listeners and releases them after the last badge unmounts", () => {
		const add = vi.spyOn(window, "addEventListener"),
			remove = vi.spyOn(window, "removeEventListener");
		const a = document.createElement("span"),
			b = document.createElement("span");
		const stopA = observeBadgeText(a),
			stopB = observeBadgeText(b);
		expect(add.mock.calls.filter(([type]) => type === "resize")).toHaveLength(
			1,
		);
		stopA();
		expect(
			remove.mock.calls.filter(([type]) => type === "resize"),
		).toHaveLength(0);
		stopB();
		expect(
			remove.mock.calls.filter(([type]) => type === "resize"),
		).toHaveLength(1);
		expect(
			remove.mock.calls.filter(([type]) => type === "scroll"),
		).toHaveLength(1);
		add.mockRestore();
		remove.mockRestore();
	});
});

it.each([false, true])("uses the original frame on touch screens and post-layout reads on desktop (touch %s)", (touch) => {
	const callbacks: ResizeObserverCallback[] = [];
	let release = 0;
	vi.useFakeTimers();
	vi.stubGlobal("IntersectionObserver", undefined);
	const OriginalObserver = window.ResizeObserver;
	const media = vi.spyOn(window, "matchMedia").mockReturnValue({ matches: touch } as MediaQueryList);
	window.ResizeObserver = class {
		constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
		observe() {}
		unobserve() {}
		disconnect() { release++; }
	};
	const box = document.createElement("div");
	const text = document.createElement("span");
	text.innerHTML = '1 Gbps<canvas data-badge-paint></canvas>';
	box.append(text);
	document.body.append(box);
	const read = vi.spyOn(text, "getBoundingClientRect");
	const stop = observeBadgeText(text);
	try {
		vi.advanceTimersToNextFrame();
		if (!touch) {
			expect(read).not.toHaveBeenCalled();
			callbacks[0]([], {} as ResizeObserver);
		}
		expect(read).toHaveBeenCalledTimes(1);
	} finally {
		stop();
		box.remove();
		window.ResizeObserver = OriginalObserver;
		media.mockRestore();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	}
	expect(release).toBeGreaterThanOrEqual(touch ? 1 : 2);
});
