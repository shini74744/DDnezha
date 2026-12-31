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

// Build the rounded cutouts in grid coordinates, never viewport coordinates.
// Read layout only after a resize or a change in grid membership/order.
function trackGridGlass(grid: HTMLElement, refresh: { current: (() => void) | undefined }) {
	if (!window.CSS?.supports?.("clip-path", 'path("M0 0H1V1Z")') ||
		typeof ResizeObserver === "undefined") return;
	const clear = () => {
		grid.removeAttribute("data-grid-glass");
		grid.style.removeProperty("--server-glass-outline");
	};
	const sizes = new ResizeObserver(() => {
		const origin = grid.getBoundingClientRect();
		if (!origin.width || !origin.height) return;
		const paths: string[] = [];
		const cards = Array.from(grid.children) as HTMLElement[];
		if (cards[0]?.style.order) cards.sort((a, b) => Number(a.style.order) - Number(b.style.order));
		for (const card of cards) {
			if (!card.matches("[data-server-card].bg-card")) continue;
			const box = card.getBoundingClientRect();
			if (!box.width || !box.height) continue;
			const x = box.left - origin.left, y = box.top - origin.top;
			const r = Math.min(parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0,
				box.width / 2, box.height / 2);
			const w = box.width - 2 * r, h = box.height - 2 * r;
			const arc = `a${r} ${r} 0 0 1`;
			paths.push(`M${x + r} ${y}h${w}${arc} ${r} ${r}v${h}${arc} -${r} ${r}h-${w}${arc} -${r} -${r}v-${h}${arc} ${r} -${r}Z`);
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
		if (observed.has(card)) return;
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

export function useServerGridSizing(enabled: boolean, glass: boolean, ranks?: number[]) {
	const ref = useRef<HTMLElement>(null);
	const compact = useSyncExternalStore(watchWidth, isCompact, () => false);
	const refresh = useRef<(() => void) | undefined>(undefined);
	const active = useHomeListActive();
	useLayoutEffect(() => {
		if (!active || !enabled || !glass || compact || !/Chrom(?:e|ium)\//.test(navigator.userAgent) ||
			!window.matchMedia?.("(any-pointer: fine)").matches) return;
		const main = ref.current?.closest("main");
		if (main) return bindServerGridWheel(main);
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
