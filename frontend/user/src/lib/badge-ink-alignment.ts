// Paint text at the actual display density and centre its visible body.
// The original DOM text owns layout, wrapping, selection and accessibility.
const elements = new Set<HTMLElement>();
const pending = new Set<HTMLElement>();
const visible = new Set<HTMLElement>();
let frame = 0;
let afterLayout: ResizeObserver | undefined;
let scrollTimer = 0;
let visibilityObserver: IntersectionObserver | undefined;
let resizeObserver: ResizeObserver | undefined;
let mutationObserver: MutationObserver | undefined;
type Raster = {
	canvas: HTMLCanvasElement;
	top: number;
	bottom: number;
	body: number;
};
const cache = new Map<string, Raster>();
const painted = new WeakMap<HTMLElement, { image: Raster; key: string }>();

// Uniform ink quantiles reject sparse antialiasing/ornamental tails without
// language-specific character lists, label overrides, or font-specific offsets.
export function visibleBody(
	rows: readonly number[],
): [number, number] | undefined {
	const total = rows.reduce((a, b) => a + b, 0);
	if (!Number.isFinite(total) || total <= 0) return;
	const threshold = total * 0.04;
	let top = 0,
		bottom = rows.length - 1,
		sum = 0;
	while (top < bottom && sum + rows[top] <= threshold) sum += rows[top++];
	sum = 0;
	while (bottom > top && sum + rows[bottom] <= threshold) sum += rows[bottom--];
	return [top, bottom + 1];
}

function textLines(node: Text): string[] {
	const range = document.createRange(),
		lines: { top: number; text: string }[] = [];
	let offset = 0;
	for (const character of node.data) {
		range.setStart(node, offset);
		offset += character.length;
		range.setEnd(node, offset);
		const rect = range.getBoundingClientRect();
		if (!rect.height) continue;
		const line = lines.find(
			(item) => Math.abs(item.top - rect.top) < rect.height / 2,
		);
		if (line) line.text += character;
		else lines.push({ top: rect.top, text: character });
	}
	range.detach();
	return lines.sort((a, b) => a.top - b.top).map((line) => line.text);
}

function raster(
	lines: string[],
	style: CSSStyleDeclaration,
	density: number,
	width: number,
): Raster | undefined {
	const size = parseFloat(style.fontSize) * density;
	const lineHeight = parseFloat(style.lineHeight) * density;
	const font =
		style.fontStyle +
		" " +
		style.fontWeight +
		" " +
		size +
		"px " +
		style.fontFamily;
	const key = JSON.stringify([
		lines,
		font,
		lineHeight,
		width,
		style.color,
		style.letterSpacing,
		style.wordSpacing,
		style.direction,
		style.fontKerning,
	]);
	const existing = cache.get(key);
	if (existing) return existing;
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = Math.ceil(size * 4 + lineHeight * (lines.length - 1) + 8);
	if (width < 1 || width > 8192 || canvas.height > 4096) return;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) return;
	ctx.font = font;
	ctx.textBaseline = "alphabetic";
	ctx.textAlign = "center";
	ctx.direction = style.direction === "rtl" ? "rtl" : "ltr";
	ctx.fontKerning = style.fontKerning as CanvasFontKerning;
	ctx.letterSpacing = (parseFloat(style.letterSpacing) || 0) * density + "px";
	if ("wordSpacing" in ctx)
		ctx.wordSpacing = (parseFloat(style.wordSpacing) || 0) * density + "px";
	ctx.fillStyle = style.color;
	const baseline = Math.ceil(size * 2) + 4;
	for (let i = 0; i < lines.length; i++)
		ctx.fillText(lines[i], width / 2, baseline + i * lineHeight, width);
	let pixels: Uint8ClampedArray;
	try {
		pixels = ctx.getImageData(0, 0, width, canvas.height).data;
	} catch {
		return;
	} // Privacy modes retain ordinary readable DOM text.
	const rows = new Array<number>(canvas.height).fill(0);
	let top = canvas.height,
		bottom = 0;
	for (let y = 0; y < canvas.height; y++)
		for (let x = 0; x < width; x++) {
			const alpha = pixels[(y * width + x) * 4 + 3];
			rows[y] += alpha;
			if (alpha > 0) {
				top = Math.min(top, y);
				bottom = Math.max(bottom, y + 1);
			}
		}
	const band = visibleBody(rows);
	if (!band) return;
	const result = { canvas, top, bottom, body: (band[0] + band[1]) / 2 };
	if (cache.size >= 256) cache.delete(cache.keys().next().value!);
	cache.set(key, result);
	return result;
}

function paintElement(element: HTMLElement) {
	const badge = element.parentElement;
	const canvas = element.querySelector<HTMLCanvasElement>(
		":scope > canvas[data-badge-paint]",
	);
	const node = Array.from(element.childNodes).find(
		(n) => n.nodeType === Node.TEXT_NODE,
	) as Text | undefined;
	if (!element.isConnected || !badge || !canvas || !node?.data.trim()) return;
	const rect = element.getBoundingClientRect(),
		box = badge.getBoundingClientRect();
	if (!rect.width || !rect.height) return;
	const style = getComputedStyle(element);
	const scale = rect.height / parseFloat(style.height),
		dpr = window.devicePixelRatio || 1;
	if (!Number.isFinite(scale) || scale <= 0) return;
	const density = scale * dpr,
		width = Math.max(1, Math.round(rect.width * dpr));
	// Use whole CSS and device-pixel extents to avoid the browser's two-stage
	// bitmap rounding at fractional zoom. Transparent padding is clipped by the badge.
	const quantum =
		Array.from({ length: 64 }, (_, i) => i + 1).find(
			(n) => Math.abs(n * dpr - Math.round(n * dpr)) < 0.00001,
		) || 1;
	const left = Math.floor(rect.left / quantum) * quantum,
		top = Math.floor(box.top / quantum) * quantum;
	const displayWidth = Math.ceil((rect.right - left) / quantum) * quantum;
	const displayHeight = Math.ceil((box.bottom - top) / quantum) * quantum;
	const outputWidth = Math.round(displayWidth * dpr),
		height = Math.round(displayHeight * dpr);
	const lines =
		rect.height <= parseFloat(style.lineHeight) * scale + 0.1
			? [node.data]
			: textLines(node);
	if (!lines.length) return;
	const image = raster(lines, style, density, width);
	if (!image) return;
	// These tiny, static labels need no independent GPU surfaces. Keeping
	// their backing stores in software avoids hundreds of layers on long lists.
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) return;
	// Align the canvas origin and dimensions to display pixels, independently
	// of the icon and of the text line box. No fractional bitmap resampling.
	const originX = left * dpr,
		originY = top * dpr;
	const center = (box.top + box.height / 2) * dpr - originY;
	let y = Math.round(center - image.body);
	y = Math.max(-image.top, Math.min(height - image.bottom, y));
	const key = JSON.stringify([
		outputWidth,
		height,
		displayWidth / scale,
		displayHeight / scale,
		(originX / dpr - box.left) / scale,
		(originY / dpr - box.top) / scale,
		Math.round(rect.left * dpr - originX),
		y,
	]);
	const previous = painted.get(element);
	if (
		element.dataset.badgePainted &&
		previous?.image === image &&
		previous.key === key
	)
		return () => {};
	return () => {
		canvas.width = outputWidth;
		canvas.height = height;
		canvas.style.width = displayWidth / scale + "px";
		canvas.style.height = displayHeight / scale + "px";
		canvas.style.left = (originX / dpr - box.left) / scale + "px";
		canvas.style.top = (originY / dpr - box.top) / scale + "px";
		ctx.drawImage(image.canvas, Math.round(rect.left * dpr - originX), y);
		element.dataset.badgePainted = "true";
		painted.set(element, { image, key });
	};
}
// An animation frame starts before layout. Reading badge bounds there
// can force a whole-grid layout on the same frame as a metrics update.
// Request one post-layout callback for the queue, not one per badge.
function paintFrame() {
	if (afterLayout && pending.size) afterLayout.observe(document.documentElement);
	else flush();
}
function flush() {
	frame = 0;
	// Badges have selectable DOM text (or their previous canvas) while queued.
	// Share a frame with navigation and scrolling, even at high display density.
	const deadline = performance.now() + 4;
	const writes: Array<[HTMLElement, (() => void) | undefined]> = [];
	for (const element of pending) {
		pending.delete(element);
		let paint: (() => void) | undefined;
		try {
			paint = paintElement(element);
		} catch {
			// Leave native text visible if canvas or font measurement is unavailable.
		}
		writes.push([element, paint]);
		if (performance.now() >= deadline) break;
	}
	for (const [element, paint] of writes) {
		if (paint) {
			try { paint(); continue; } catch { /* Native text fallback. */ }
		}
		delete element.dataset.badgePainted;
	}
	if (pending.size && !frame) frame = requestAnimationFrame(paintFrame);
}
function schedule(element?: HTMLElement) {
	const targets = visibilityObserver ? visible : elements;
	if (element) {
		if (!targets.has(element)) return;
		pending.add(element);
	} else for (const item of targets) pending.add(item);
	if (!frame && pending.size) frame = requestAnimationFrame(paintFrame);
}
export const refreshBadgeText = (element: HTMLElement) => schedule(element);
const refresh = () => {
	cache.clear();
	schedule();
};
const onScroll = () => {
	// The canvas travels with its badge. Snap it to pixels once scrolling settles.
	window.clearTimeout(scrollTimer);
	scrollTimer = window.setTimeout(() => schedule(), 120);
};
const onScrollEnd = () => schedule();
function connect() {
	if (typeof IntersectionObserver !== "undefined")
		visibilityObserver = new IntersectionObserver((entries) => {
			for (const entry of entries) {
				const element = entry.target as HTMLElement;
				if (!elements.has(element)) continue;
				if (entry.isIntersecting) {
					visible.add(element);
					schedule(element);
				} else {
					visible.delete(element);
					pending.delete(element);
				}
			}
		});
	if (typeof ResizeObserver !== "undefined") {
		// Retain the original frame scheduling on compact and touch screens.
		if (!window.matchMedia?.("(max-width: 767px), (pointer: coarse)")?.matches) {
			afterLayout = new ResizeObserver(() => {
				afterLayout?.disconnect();
				flush();
			});
		}
		resizeObserver = new ResizeObserver((entries) => {
			for (const entry of entries) {
				const target = entry.target as HTMLElement;
				const element = elements.has(target)
					? target
					: target.querySelector<HTMLElement>("[data-plan-badge-text]");
				if (element && elements.has(element)) schedule(element);
			}
		});
	}
	mutationObserver = new MutationObserver(refresh);
	mutationObserver.observe(document.head, {
		childList: true,
		subtree: true,
		characterData: true,
	});
	mutationObserver.observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["class", "style"],
	});
	if (document.body)
		mutationObserver.observe(document.body, {
			attributes: true,
			attributeFilter: ["class", "style"],
		});
	window.addEventListener("resize", refresh);
	if (afterLayout && "onscrollend" in document) window.addEventListener("scrollend", onScrollEnd, true);
	else window.addEventListener("scroll", onScroll, { passive: true, capture: true });
	document.fonts?.addEventListener("loadingdone", refresh);
	document.fonts?.addEventListener("loadingerror", refresh);
	if (document.fonts?.status === "loading") void document.fonts.ready.then(refresh);
}
export function observeBadgeText(element: HTMLElement): () => void {
	if (!elements.size) connect();
	elements.add(element);
	visibilityObserver?.observe(element);
	resizeObserver?.observe(element);
	if (element.parentElement) resizeObserver?.observe(element.parentElement);
	schedule(element);
	return () => {
		elements.delete(element);
		pending.delete(element);
		visible.delete(element);
		visibilityObserver?.unobserve(element);
		resizeObserver?.unobserve(element);
		if (element.parentElement) resizeObserver?.unobserve(element.parentElement);
		if (!elements.size) {
			visibilityObserver?.disconnect();
			visibilityObserver = undefined;
			window.clearTimeout(scrollTimer);
			afterLayout?.disconnect();
			afterLayout = undefined;
			resizeObserver?.disconnect();
			mutationObserver?.disconnect();
			window.removeEventListener("resize", refresh);
			window.removeEventListener("scroll", onScroll, true);
			window.removeEventListener("scrollend", onScrollEnd, true);
			document.fonts?.removeEventListener("loadingdone", refresh);
			document.fonts?.removeEventListener("loadingerror", refresh);
			cancelAnimationFrame(frame);
			frame = 0;
			cache.clear();
		}
	};
}
