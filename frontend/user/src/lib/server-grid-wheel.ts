// A non-passive wheel listener can block even events it doesn't cancel.
// Keep normal scrolling on the compositor. Only guard subsequent jumps in a
// burst once the browser has already handled an unusually large first delta.
export function bindServerGridWheel(main: HTMLElement) {
	let frame = 0;
	let remaining = 0;
	let position = 0;
	let releaseTimer: number | undefined;
	const maxStep = () => Math.min(280, Math.max(140, window.innerHeight / 3));
	const largeJump = (delta: number) => Math.abs(delta) > Math.max(320, window.innerHeight / 2);
	const stopTravel = () => {
		if (frame) cancelAnimationFrame(frame);
		frame = 0;
		remaining = 0;
	};
	const release = () => {
		if (releaseTimer === undefined) return;
		window.clearTimeout(releaseTimer);
		releaseTimer = undefined;
		main.removeEventListener("wheel", guard);
	};
	const cancel = () => {
		stopTravel();
		release();
	};
	const advance = () => {
		frame = 0;
		// Respect another scroll source (scrollbar, restored position or a
		// page boundary). Allow for fractional device-pixel rounding.
		if (Math.abs(window.scrollY - position) > 2) return cancel();
		const step = Math.sign(remaining) * Math.min(Math.abs(remaining), maxStep());
		position += step;
		remaining -= step;
		window.scrollTo({ top: position, behavior: "instant" });
		if (remaining) frame = requestAnimationFrame(advance);
	};
	const eligible = (event: WheelEvent) => {
		if (event.defaultPrevented || event.deltaMode !== 0 ||
			event.deltaX || !event.deltaY || event.ctrlKey || event.metaKey ||
			event.shiftKey || event.altKey || event.buttons) return false;
		const target = event.target;
		if (!(target instanceof Element) || target.closest(
			"input, textarea, select, [contenteditable], [role=dialog], [role=menu], [role=listbox]",
		)) return false;
		for (let node: Element | null = target; node && node !== main; node = node.parentElement) {
			if (node.scrollHeight > node.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(node).overflowY)) {
				return false;
			}
		}
		return true;
	};
	const guard = (event: WheelEvent) => {
		const delta = event.deltaY * window.devicePixelRatio;
		if (!event.cancelable || !eligible(event)) return cancel();
		if (remaining * delta < 0) stopTravel();
		if (!frame && !largeJump(delta)) return release();
		event.preventDefault();
		remaining += delta;
		if (!frame) {
			position = window.scrollY;
			frame = requestAnimationFrame(advance);
		}
	};
	const onWheel = (event: WheelEvent) => {
		if (!largeJump(event.deltaY * window.devicePixelRatio)) return;
		if (releaseTimer === undefined) {
			if (!eligible(event)) return;
			main.addEventListener("wheel", guard, { passive: false });
		}
		window.clearTimeout(releaseTimer);
		releaseTimer = window.setTimeout(release, 160);
	};
	main.addEventListener("wheel", onWheel, { passive: true });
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
