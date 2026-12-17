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
function trackGridGlass(grid: HTMLElement) {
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
		for (const card of grid.children) {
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
		sizes.unobserve(grid);
		sizes.observe(grid);
	});
	children.observe(grid, {childList: true});
	sizes.observe(grid);
	for (const card of grid.children) observe(card);
	return () => { children.disconnect(); sizes.disconnect(); clear(); };
}

// Measure a card at its own height. In the desktop grid its normal used height
// can include space contributed by a taller neighbour in the same row.
export function useServerGridSizing(enabled: boolean, glass: boolean) {
	const ref = useRef<HTMLElement>(null);
	const compact = useSyncExternalStore(watchWidth, isCompact, () => false);
	const lastMeasuredWidth = useRef(0);
	const active = useHomeListActive();
	useLayoutEffect(() => {
		if (!active || !enabled || !glass || compact || !/Chrom(?:e|ium)\//.test(navigator.userAgent) ||
			!window.matchMedia?.("(any-pointer: fine)").matches) return;
		const main = ref.current?.closest("main");
		if (main) return bindServerGridWheel(main);
	}, [active, enabled, glass, compact]);
	useLayoutEffect(() => {
		if (enabled && glass && ref.current) return trackGridGlass(ref.current);
	}, [enabled, glass]);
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
		const known = new Set<HTMLElement>();
		const pending = new Set<HTMLElement>();
		let disposed = false;
		let idle: number | undefined;
		let lastWidth = grid.clientWidth;
		const resumed = lastMeasuredWidth.current > 0;
		let afterPaint = 0;
		let canMeasure = !resumed;
		const clearSize = (card: HTMLElement) => {
			known.delete(card);
			card.removeAttribute("data-card-sized");
			card.style.removeProperty("--server-card-content-height");
		};
		const cards = () => Array.from(grid.children).filter((el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute("data-server-card"));
		const run = () => {
			idle = undefined;
			if (disposed || !grid.offsetWidth) return;
			const dirty = Array.from(pending).filter(card => card.parentElement === grid);
			pending.clear();
			if (!dirty.length) return;
			for (const card of dirty) card.setAttribute("data-measuring-card", "");
			const sizes = dirty.map(card => {
				const css = getComputedStyle(card);
				const height = parseFloat(css.height);
				return css.boxSizing === "border-box" ? height - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom) - parseFloat(css.borderTopWidth) - parseFloat(css.borderBottomWidth) : height;
			});
			dirty.forEach((card, i) => {
				card.removeAttribute("data-measuring-card");
				if (!(sizes[i] > 0)) return;
				card.style.setProperty("--server-card-content-height", sizes[i] + "px");
				card.setAttribute("data-card-sized", "");
				known.add(card);
			});
		};
		const schedule = () => {
			if (!canMeasure || idle !== undefined || !pending.size || disposed) return;
			idle = window.requestIdleCallback ? window.requestIdleCallback(run, {timeout: 500}) : window.setTimeout(run, 60);
		};
		const invalidate = (card: HTMLElement) => {
			if (card.hasAttribute("data-card-sized")) clearSize(card);
			pending.add(card);
		};
		const all = () => { for (const card of cards()) invalidate(card); schedule(); };
		const widthObserver = new ResizeObserver(() => {
			const width = grid.clientWidth;
			if (width && width !== lastWidth) { lastMeasuredWidth.current = lastWidth = width; all(); }
		});
		widthObserver.observe(grid);
		// A new number only invalidates its cached height if the content actually
		// wraps or resizes. Observe the flex items because the grid stretches
		// the outer card to match its neighbour.
		const heights = new WeakMap<Element, number>();
		const childrenByCard = new Map<HTMLElement, Set<Element>>();
		const contents = new ResizeObserver(entries => {
			for (const entry of entries) {
				const child = entry.target;
				const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
				const previous = heights.get(child);
				heights.set(child, height);
				const card = child.parentElement;
				if (previous !== undefined && previous !== height && card?.parentElement === grid) invalidate(card);
			}
			schedule();
		});
		const trackContents = (card: HTMLElement) => {
			const previous = childrenByCard.get(card);
			const children = new Set(card.children);
			for (const child of previous ?? []) {
				if (!children.has(child)) contents.unobserve(child);
			}
			for (const child of children) {
				if (!previous?.has(child)) contents.observe(child, {box: "border-box"});
			}
			childrenByCard.set(card, children);
			observer.observe(card, {childList: true, attributes: true, attributeFilter: ["class"]});
		};
		const observer = new MutationObserver(changes => {
			for (const change of changes) {
				if (change.target === grid) {
					for (const node of change.removedNodes) {
						if (!(node instanceof HTMLElement) || node.parentElement === grid) continue;
						for (const child of childrenByCard.get(node) ?? []) contents.unobserve(child);
						childrenByCard.delete(node);
						known.delete(node);
						pending.delete(node);
					}
					for (const node of change.addedNodes) {
						if (!(node instanceof HTMLElement) || node.parentElement !== grid || !node.hasAttribute("data-server-card")) continue;
						if (!childrenByCard.has(node)) trackContents(node);
						if (!known.has(node)) pending.add(node);
					}
				} else if (change.target instanceof HTMLElement && change.target.parentElement === grid) {
					if (change.type === "childList") trackContents(change.target);
					invalidate(change.target);
				}
			}
			schedule();
		});
		observer.observe(grid, {childList:true});
		const onLoad = (event: Event) => {
			const card = event.target instanceof Element && event.target.closest<HTMLElement>("[data-server-card]");
			if (card && card.parentElement === grid) { invalidate(card); schedule(); }
		};
		grid.addEventListener("load", onLoad, true);
		document.fonts?.addEventListener("loadingdone", all);
		for (const card of cards()) {
			trackContents(card);
			if (lastMeasuredWidth.current !== lastWidth) clearSize(card);
			else if (card.hasAttribute("data-card-sized")) known.add(card);
			pending.add(card);
		}
		lastMeasuredWidth.current = lastWidth;
		if (resumed) {
			// A retained desktop grid already has normal CSS row heights on return.
			// Let the restored viewport paint before validating cached sort sizes.
			afterPaint = requestAnimationFrame(() => {
				afterPaint = requestAnimationFrame(() => { canMeasure = true; schedule(); });
			});
		} else schedule();
		return () => {
			if (afterPaint) cancelAnimationFrame(afterPaint);
			disposed = true;
			if (idle !== undefined) { if (window.cancelIdleCallback) window.cancelIdleCallback(idle); else clearTimeout(idle); }
			contents.disconnect();
			widthObserver.disconnect();
			observer.disconnect();
			grid.removeEventListener("load", onLoad, true);
			document.fonts?.removeEventListener("loadingdone", all);
			// Keep measured sizes on retained DOM across a detail visit; the
			// first active layout validates them at the new width before paint.
		};
	}, [enabled, compact]);
	return ref;
}
