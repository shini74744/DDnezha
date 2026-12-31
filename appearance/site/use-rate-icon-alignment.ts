import { useLayoutEffect, useRef } from "react";

let metrics: CanvasRenderingContext2D | null = null;

// Measure the printed digits against the same inline baseline used by the label.
// Dividing by the painted scale keeps the offset in local CSS pixels during zoom
// and the shared stage transition. Units with descenders do not move the arrow.
function alignIcon(label: HTMLSpanElement) {
	const rate = label.parentElement;
	const slot = label.previousElementSibling;
	const baseline = label.querySelector(".nz-rate-baseline");
	const digits = label.textContent?.match(/\d[\d.,]*/)?.[0];
	if (!rate || !slot || !baseline || !digits || !window.CanvasRenderingContext2D) return;
	metrics ??= document.createElement("canvas").getContext("2d");
	if (!metrics) return;
	const font = getComputedStyle(label);
	metrics.font = [font.fontStyle, font.fontWeight, font.fontSize, font.fontFamily].join(" ");
	const ink = metrics.measureText(digits);
	const icon = slot.getBoundingClientRect();
	const scale = icon.height / parseFloat(getComputedStyle(slot).height);
	if (!scale || !Number.isFinite(scale)) return;
	const delta = (baseline.getBoundingClientRect().top - icon.top - icon.height / 2) / scale
		+ (ink.actualBoundingBoxDescent - ink.actualBoundingBoxAscent) / 2;
	if (!Number.isFinite(delta)) return;
	const offset = delta.toFixed(2) + "px";
	if (rate.style.getPropertyValue("--nz-icon-offset") !== offset) {
		rate.style.setProperty("--nz-icon-offset", offset);
	}
}

export function useRateIconAlignment(value: unknown) {
	const ref = useRef<HTMLSpanElement>(null);
	const requestAlignment = useRef<(() => void) | undefined>(undefined);
	useLayoutEffect(() => {
		const label = ref.current;
		if (!label || !window.ResizeObserver || !window.CanvasRenderingContext2D) return;
		// Read geometry after the browser's regular layout, before paint.
		// Equal-width digit changes can still change ink bounds. Re-observe
		// the label to schedule a measurement even when its size is stable.
		const resize = new ResizeObserver(() => alignIcon(label));
		// Touch scrolling is more stable with the original commit-time read.
		const immediate = window.matchMedia?.("(max-width: 767px), (pointer: coarse)")?.matches;
		if (immediate) resize.observe(label);
		const refresh = () => {
			if (immediate) return alignIcon(label);
			resize.unobserve(label);
			resize.observe(label);
		};
		requestAlignment.current = refresh;
		if (label.previousElementSibling) resize.observe(label.previousElementSibling);
		// Cached font switches can have identical advances, so size alone is insufficient.
		const theme = new MutationObserver(refresh);
		for (const root of [document.documentElement, document.body]) {
			theme.observe(root, { attributes: true, attributeFilter: ["class", "style"] });
		}
		theme.observe(document.head, { subtree: true, childList: true, characterData: true,
			attributes: true, attributeFilter: ["href", "media", "disabled"] });
		document.head.addEventListener("load", refresh, true);
		document.fonts?.addEventListener("loadingdone", refresh);
		window.addEventListener("resize", refresh);
		return () => {
			requestAlignment.current = undefined;
			resize.disconnect();
			theme.disconnect();
			document.head.removeEventListener("load", refresh, true);
			document.fonts?.removeEventListener("loadingdone", refresh);
			window.removeEventListener("resize", refresh);
		};
	}, []);
	useLayoutEffect(() => {
		if (requestAlignment.current) requestAlignment.current();
		else if (ref.current) alignIcon(ref.current);
	}, [value]);
	return ref;
}
