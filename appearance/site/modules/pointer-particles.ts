import { createParticlePool } from "../../shared/particle-pool";
import type { Feature } from "../config";
import { isTouchDevice } from "../native-hooks";

type Kind = "heart" | "fragment" | "nz-cursor-star";

export function pointerParticles(
	host: HTMLElement,
	heart: Feature,
	fragments: Feature,
	stars: Feature,
) {
	let lastStar = -Infinity;
	const pool = createParticlePool<Kind>(host, 240, (node, kind) => {
		const { style } = node;
		if (kind === "nz-cursor-star") {
			node.textContent = "*";
			style.setProperty("--star-size", `${stars.size}px`);
			style.setProperty("--star-duration", `${stars.duration}ms`);
			style.setProperty("--star-distance", `${stars.distance}px`);
		} else if (kind === "heart") {
			style.setProperty("--heart-size", `${heart.size}px`);
			style.setProperty("--heart-duration", `${heart.duration}ms`);
			style.setProperty("--heart-distance", `${heart.distance}px`);
		}
	});

	function add(kind: Kind, x: number, y: number, expires: number) {
		return pool.add(kind, x, y, expires).style;
	}

	function click(e: MouseEvent) {
		const now = Date.now();
		if (heart.enabled) {
			const style = add(
				"heart",
				e.clientX - heart.size / 2,
				e.clientY - heart.size / 2,
				now + heart.duration + 100,
			);
			style.backgroundColor = heart.randomColor
				? `rgb(${[0, 0, 0].map(() => Math.floor(Math.random() * 255)).join(",")})`
				: heart.fixedColor;
		}
		if (!fragments.enabled) return;
		for (let i = 0; i < fragments.count; i++) {
			const angle = Math.random() * Math.PI * 2,
				distance = Math.random() * 200 + 50;
			const style = add("fragment", e.clientX, e.clientY, now + 1600);
			style.setProperty("--dx", `${Math.cos(angle) * distance}px`);
			style.setProperty("--dy", `${Math.sin(angle) * distance}px`);
			style.setProperty("--angle", `${Math.random() * 720}deg`);
		}
	}

	function move(e: MouseEvent) {
		const now = Date.now();
		if (now - lastStar < stars.interval) return;
		lastStar = now;
		const style = add(
			"nz-cursor-star",
			e.clientX + 10,
			e.clientY + 10,
			now + stars.duration + 100,
		);
		style.color =
			stars.palette[Math.floor(Math.random() * stars.palette.length)];
		style.setProperty(
			"--dx",
			`${(Math.random() < 0.5 ? -1 : 1) * Math.random() * stars.spread}px`,
		);
	}

	if (heart.enabled || fragments.enabled)
		document.addEventListener("click", click);
	if (stars.enabled && !isTouchDevice())
		document.addEventListener("mousemove", move, { passive: true });
	return () => {
		document.removeEventListener("click", click);
		document.removeEventListener("mousemove", move);
		pool.dispose();
	};
}
