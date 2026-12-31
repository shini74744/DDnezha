import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useHomeListActive } from "@/context/home-list-active";
import { bindServerGridWheel } from "@/lib/server-grid-wheel";

const compactQuery = "(max-width: 767px)";
const isCompact = () => window.matchMedia?.(compactQuery)?.matches ?? false;
function watchWidth(notify: () => void) {
	const query = window.matchMedia?.(compactQuery);
	query?.addEventListener?.("change", notify);
	return () => query?.removeEventListener?.("change", notify);
}

// The single-column grid never stretches a card to a neighbour's height.
// Collect natural sizes in the browser's existing layout pass so scrolling,
// sorting and navigation can all reuse the same intrinsic card heights.
function trackCompactCards(grid: HTMLElement) {
	const sizes = new ResizeObserver(entries => {
		for (const {target, contentRect} of entries) {
			const card = target as HTMLElement;
			if (card.parentElement !== grid || contentRect.height <= 0) continue;
			const value = contentRect.height + "px";
			if (card.style.getPropertyValue("--server-card-content-height") !== value) {
				card.style.setProperty("--server-card-content-height", value);
			}
			if (!card.hasAttribute("data-card-sized")) card.setAttribute("data-card-sized", "");
		}
	});
	const observe = (node: Node) => {
		if (node instanceof HTMLElement && node.hasAttribute("data-server-card") && node.parentElement === grid) sizes.observe(node);
	};
	for (const card of grid.children) observe(card);
	const children = new MutationObserver(records => {
		for (const record of records) {
			for (const card of record.addedNodes) observe(card);
			for (const card of record.removedNodes) {
				if (card instanceof HTMLElement && card.parentElement !== grid) sizes.unobserve(card);
			}
		}
	});
	children.observe(grid, {childList:true});
	return () => { sizes.disconnect(); children.disconnect(); };
}

export function supportsGlassTiles() {
	return typeof window !== "undefined" && typeof ResizeObserver !== "undefined" &&
		/Chrom(?:e|ium)\//.test(navigator.userAgent) &&
		window.CSS?.supports?.("backdrop-filter", "blur(1px)");
}

type GlassBox = { x: number; y: number; width: number; height: number; radius: number };

// Chromium is slow when a single backdrop has a list-length path. Keep the
// backdrops separate from the text and progress bars so that the content still
// scrolls in its normal layer. No per-card listeners or scroll measurements.
function updateGlassTiles(layer: HTMLElement, boxes: GlassBox[]) {
	while (layer.childElementCount > boxes.length) layer.lastElementChild?.remove();
	for (const [i, box] of boxes.entries()) {
		const tile = (layer.children[i] as HTMLElement | undefined) ?? document.createElement("div");
		const { x, y, width, height, radius } = box;
		const style = tile.style;
		style.left = x + "px";
		style.top = y + "px";
		style.width = width + "px";
		style.height = height + "px";
		style.borderRadius = radius + "px";
		if (!tile.parentElement) layer.append(tile);
	}
}

// Build the rounded cutouts in grid coordinates, never viewport coordinates.
// Read layout only after a resize or a change in grid membership/order.
function trackGridGlass(grid: HTMLElement, refresh: { current: (() => void) | undefined }) {
	if (typeof ResizeObserver === "undefined") return;
	const layer = grid.querySelector<HTMLElement>(":scope > [data-glass-tiles]");
	if (!layer && !window.CSS?.supports?.("clip-path", 'path("M0 0H1V1Z")')) return;
	const clear = () => {
		layer?.replaceChildren();
		grid.removeAttribute("data-card-glass");
		grid.removeAttribute("data-grid-glass");
		grid.style.removeProperty("--server-glass-outline");
	};
	const sizes = new ResizeObserver(() => {
		const origin = grid.getBoundingClientRect();
		if (!origin.width || !origin.height) return;
		const paths: string[] = [];
		const boxes: GlassBox[] = [];
		const cards = Array.from(grid.children) as HTMLElement[];
		if (cards[0]?.style.order) cards.sort((a, b) => Number(a.style.order) - Number(b.style.order));
		for (const card of cards) {
			if (!card.matches("[data-server-card].bg-card")) continue;
			const box = card.getBoundingClientRect();
			if (!box.width || !box.height) continue;
			const x = box.left - origin.left, y = box.top - origin.top;
			const r = Math.min(parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0,
				box.width / 2, box.height / 2);
			if (layer) {
				boxes.push({ x, y, width: box.width, height: box.height, radius: r });
				continue;
			}
			const w = box.width - 2 * r, h = box.height - 2 * r;
			const arc = `a${r} ${r} 0 0 1`;
			paths.push(`M${x + r} ${y}h${w}${arc} ${r} ${r}v${h}${arc} -${r} ${r}h-${w}${arc} -${r} -${r}v-${h}${arc} ${r} -${r}Z`);
		}
		if (layer) {
			if (!boxes.length) return clear();
			updateGlassTiles(layer, boxes);
			if (!grid.hasAttribute("data-card-glass")) grid.setAttribute("data-card-glass", "");
			return;
		}
		if (!paths.length) return clear();
		const outline = `path("${paths.join("")}")`;
		if (grid.style.getPropertyValue("--server-glass-outline") !== outline) {
			grid.style.setProperty("--server-glass-outline", outline);
			grid.setAttribute("data-grid-glass", "");
		}
	});
	const observed = new Set<Element>();
	const observe = (card: Element) => {
		if (card === layer || observed.has(card)) return;
		observed.add(card);
		sizes.observe(card, {box: "border-box"});
	};
	refresh.current = () => {
		sizes.unobserve(grid);
		sizes.observe(grid);
	};
	const children = new MutationObserver(records => {
		for (const change of records) {
			for (const node of change.removedNodes) {
				if (node instanceof Element && node.parentElement !== grid && observed.delete(node)) sizes.unobserve(node);
			}
			for (const node of change.addedNodes) {
				if (node instanceof Element && node.parentElement === grid) observe(node);
			}
		}
		// Moving existing cards keeps their size observations. Request one
		// outline update even if the total grid height stayed the same.
		refresh.current?.();
	});
	children.observe(grid, {childList: true});
	sizes.observe(grid);
	for (const card of grid.children) observe(card);
	return () => { refresh.current = undefined; children.disconnect(); sizes.disconnect(); clear(); };
}

// Wheel packets may be merged while the main thread is busy. Use input
// timestamps to recognise a burst before the next scroll event. Keep the
// anchor across short pauses on reversal, not throughout a slow scroll.
export function trackGridPaint(grid: HTMLElement, main: HTMLElement = grid) {
	let lastY = window.scrollY;
	let lastTime = performance.now();
	let previousFast = false;
	let release: number | undefined;
	const clear = () => {
		window.clearTimeout(release);
		release = undefined;
		previousFast = false;
		grid.removeAttribute("data-sync-paint");
	};
	const arm = () => {
		if (release === undefined) grid.setAttribute("data-sync-paint", "");
		else window.clearTimeout(release);
		release = window.setTimeout(clear, 1200);
	};
	const onScroll = () => {
		const now = performance.now();
		const y = window.scrollY;
		const distance = Math.abs(y - lastY);
		const elapsed = now - lastTime;
		lastY = y;
		lastTime = now;
		// A slow scroll can still travel a long distance in a single
		// notification. Never arm on distance alone.
		const fast = distance >= Math.max(68, elapsed * 3);
		if (fast && (previousFast || distance >= 640 || release !== undefined)) arm();
		previousFast = fast;
	};
	const unbind = bindServerGridWheel(main, arm);
	window.addEventListener("scroll", onScroll, { passive: true });
	return () => {
		unbind();
		window.removeEventListener("scroll", onScroll);
		clear();
	};
}

export function useServerGridSizing(enabled: boolean, glass: boolean, ranks?: number[]) {
	const ref = useRef<HTMLElement>(null);
	const compact = useSyncExternalStore(watchWidth, isCompact, () => false);
	const refresh = useRef<(() => void) | undefined>(undefined);
	const active = useHomeListActive();
	useLayoutEffect(() => {
		if (!active || !enabled || !glass || compact || !/Chrom(?:e|ium)\//.test(navigator.userAgent) ||
			!window.matchMedia?.("(any-pointer: fine)").matches) return;
		const grid = ref.current;
		const main = grid?.closest("main");
		if (!grid || !main) return;
		return supportsGlassTiles() ? trackGridPaint(grid, main) : bindServerGridWheel(main);
	}, [active, enabled, glass, compact]);
	useLayoutEffect(() => {
		if (enabled && glass && ref.current) return trackGridGlass(ref.current, refresh);
	}, [enabled, glass]);
	useLayoutEffect(() => {
		const grid = ref.current;
		if (!grid) return;
		let changed = false;
		let i = 0;
		for (const card of grid.children) {
			if (!(card instanceof HTMLElement) || !card.hasAttribute("data-server-card")) continue;
			const rank = ranks ? String(ranks[i]) : "";
			if (card.style.order !== rank) {
				card.style.order = rank;
				changed = true;
			}
			i++;
		}
		if (changed) refresh.current?.();
	}, [ranks]);
	// Bars outside the viewport still receive the newest value. Only their
	// half-second SVG width transitions are unnecessary until they approach it.
	useEffect(() => {
		const grid = ref.current;
		if (!enabled || !grid || typeof IntersectionObserver === "undefined") return;
		const visibility = new IntersectionObserver(entries => {
			for (const {target, isIntersecting} of entries) {
				if (target.parentElement === grid) target.toggleAttribute("data-progress-offscreen", !isIntersecting);
			}
		}, {rootMargin: "250px 0px"});
		const observe = (node: Node) => {
			if (node instanceof HTMLElement && node.hasAttribute("data-server-card") && node.parentElement === grid) visibility.observe(node);
		};
		for (const card of grid.children) observe(card);
		const children = new MutationObserver(records => {
			for (const record of records) {
				for (const node of record.addedNodes) observe(node);
				for (const node of record.removedNodes) {
					if (!(node instanceof HTMLElement) || node.parentElement === grid) continue;
					visibility.unobserve(node);
					node.removeAttribute("data-progress-offscreen");
				}
			}
		});
		children.observe(grid, {childList: true});
		return () => {
			children.disconnect();
			visibility.disconnect();
			for (const card of grid.children) card.removeAttribute("data-progress-offscreen");
		};
	}, [enabled]);
	useLayoutEffect(() => {
		const grid = ref.current;
		if (!enabled || !grid || !window.CSS?.supports?.("content-visibility", "auto") ||
			typeof ResizeObserver === "undefined") return;
		if (compact) return trackCompactCards(grid);
	}, [enabled, compact]);
	return ref;
}
