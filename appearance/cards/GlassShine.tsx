import { type PointerEvent, useCallback, useEffect, useRef } from "react";
import "./glass-shine.css";

const query =
	"(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";

export function useGlassShine() {
	const frame = useRef(0);
	const target = useRef<HTMLElement | null>(null);
	const position = useRef({ x: 0, y: 0 });
	const media = useRef<MediaQueryList | null>(null);
	const clear = useCallback(() => {
		cancelAnimationFrame(frame.current);
		frame.current = 0;
		target.current?.removeAttribute("data-glass-hover");
		target.current = null;
	}, []);
	useEffect(() => clear, [clear]);
	const update = (event: PointerEvent<HTMLElement>) => {
        if (import.meta.env.VITE_THEME_VARIANT === "paper") return;
		media.current ??= window.matchMedia(query);
		if (event.pointerType !== "mouse" || !media.current.matches) {
			clear();
			return;
		}
		const node = event.currentTarget;
		target.current = node;
		position.current = { x: event.clientX, y: event.clientY };
		if (frame.current) return;
		frame.current = requestAnimationFrame(() => {
			frame.current = 0;
			if (target.current !== node || !media.current?.matches) return;
			// These coordinates only affect the highlight, never card text or metrics.
			const sheen = node.querySelector<HTMLElement>(":scope > .server-glass-sheen");
			if (!sheen) return;
			const rect = node.getBoundingClientRect();
			sheen.style.setProperty(
				"--glass-x",
				`${Math.max(0, Math.min(rect.width, position.current.x - rect.left))}px`,
			);
			sheen.style.setProperty(
				"--glass-y",
				`${Math.max(0, Math.min(rect.height, position.current.y - rect.top))}px`,
			);
			node.setAttribute("data-glass-hover", "true");
		});
	};
	return {
		onPointerEnter: update,
		onPointerMove: update,
		onPointerLeave: clear,
		onPointerCancel: clear,
	};
}

export function GlassShine() {
	return <span className="server-glass-sheen" aria-hidden="true" />;
}
