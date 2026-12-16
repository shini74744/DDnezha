// A burst of wheel events can arrive as one very large delta after a live
// update. Move the long list in paint-sized steps, without dropping distance.
export function bindServerGridWheel(main: HTMLElement) {
	let frame = 0;
	let remaining = 0;
	let position = 0;
	const cancel = () => {
		if (frame) cancelAnimationFrame(frame);
		frame = 0;
		remaining = 0;
	};
	const advance = () => {
		frame = 0;
		// Respect another scroll source (scrollbar, restored position or a
		// page boundary). Allow for fractional device-pixel rounding.
		if (Math.abs(window.scrollY - position) > 2) return cancel();
		const limit = Math.min(280, Math.max(140, window.innerHeight / 3));
		const step = Math.sign(remaining) * Math.min(Math.abs(remaining), limit);
		position += step;
		remaining -= step;
		window.scrollTo({ top: position, behavior: "instant" });
		if (remaining) frame = requestAnimationFrame(advance);
	};
	const onWheel = (event: WheelEvent) => {
		if (event.defaultPrevented || !event.cancelable || event.deltaMode !== 0 ||
			event.deltaX || !event.deltaY || event.ctrlKey || event.metaKey ||
			event.shiftKey || event.altKey || event.buttons) return cancel();

		// Chromium reports wheel deltas in units scaled by the display density.
		const delta = event.deltaY * window.devicePixelRatio;
		if (!frame && Math.abs(delta) < 48) return;
		const target = event.target;
		if (!(target instanceof Element) || target.closest(
			"input, textarea, select, [contenteditable], [role=dialog], [role=menu], [role=listbox]",
		)) return cancel();
		for (let node: Element | null = target; node && node !== main; node = node.parentElement) {
			if (node.scrollHeight > node.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(node).overflowY)) {
				return cancel();
			}
		}

		event.preventDefault();
		if (remaining * delta < 0) cancel();
		remaining += delta;
		if (!frame) {
			position = window.scrollY;
			frame = requestAnimationFrame(advance);
		}
	};
	main.addEventListener("wheel", onWheel, { passive: false });
	window.addEventListener("pointerdown", cancel, true);
	window.addEventListener("keydown", cancel, true);
	window.addEventListener("blur", cancel);
	document.addEventListener("visibilitychange", cancel);
	return () => {
		cancel();
		main.removeEventListener("wheel", onWheel);
		window.removeEventListener("pointerdown", cancel, true);
		window.removeEventListener("keydown", cancel, true);
		window.removeEventListener("blur", cancel);
		document.removeEventListener("visibilitychange", cancel);
	};
}
