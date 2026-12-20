import type { FeatureScope } from "../scope";

export type Pose = { r: number; y: number };
export const SPRING_STEP = 1000 / 60;
export type Spring = { samples: Pose[]; duration: number };
const rest: Pose = { r: 0, y: 0 };
// Sample the original Sakana spring at a fixed 60 Hz. Sampling happens once
// per release; playback stays on the compositor regardless of page frame rate.
export function createSpring(start: Pose, damping = 0.99): Spring {
	const samples = [{ ...start }];
	let { r, y } = start,
		w = 0,
		t = 0;
	for (let frame = 1; frame <= 1800; frame++) {
		w -= r * 2;
		r += w * 0.08 * 1.2;
		w *= damping;
		t -= y * 2;
		y += t * 0.08 * 2;
		t *= damping;
		if (Math.max(Math.abs(r), Math.abs(y), Math.abs(w), Math.abs(t)) < 0.1) {
			samples.push({ ...rest });
			break;
		}
		samples.push({ r, y });
	}
	samples[samples.length - 1] = { ...rest };
	return { samples, duration: (samples.length - 1) * SPRING_STEP };
}
export function springPose(spring: Spring, elapsed: number): Pose {
	if (elapsed >= spring.duration) return { ...rest };
	const position =
		(Math.max(0, elapsed) / spring.duration) * (spring.samples.length - 1);
	const index = Math.floor(position),
		fraction = position - index;
	const from = spring.samples[index],
		to = spring.samples[index + 1] || from;
	return {
		r: from.r + (to.r - from.r) * fraction,
		y: from.y + (to.y - from.y) * fraction,
	};
}
export const artworkTransform = ({ r, y }: Pose) =>
	"rotate(" + r + "deg) translate3d(" + r + "px, " + y + "px, 0)";
export function rodTransform({ r, y }: Pose, size: number, controls: boolean) {
	const angle = (r * Math.PI) / 180,
		radius = size * 0.6;
	const x =
		Math.sin(angle) * radius + Math.cos(angle) * r - Math.sin(angle) * y;
	const endY =
		-Math.cos(angle) * radius + Math.cos(angle) * y + Math.sin(angle) * r;
	const startY = controls ? -10 : 10;
	const dy = endY - startY;
	return (
		"translateX(-50%) rotate(" +
		Math.atan2(x, -dy) +
		"rad) scaleY(" +
		Math.hypot(x, dy) / size +
		")"
	);
}

function mountRod(host: HTMLElement) {
	const rod = document.createElement("span");
	rod.className = "nz-sakana-rod";
	rod.setAttribute("aria-hidden", "true");
	Object.assign(rod.style, {
		position: "absolute",
		left: "50%",
		width: "10px",
		borderRadius: "999px",
		backgroundColor: "#b4b4b4",
		transformOrigin: "50% 100%",
		pointerEvents: "none",
		willChange: "transform",
	});
	host.querySelector(".sakana-widget-app")!.append(rod);
	return rod;
}

// Keep Sakana's artwork and controls, but own motion through public DOM/events.
// Dragging reads geometry once and batches writes; the spring runs on the
// compositor instead of competing with live monitoring renders on every frame.
export function bindSakanaMotion(
	scope: FeatureScope,
	host: HTMLElement,
	{ controls = false, showRod = false }: { controls?: boolean; showRod?: boolean } = {},
) {
	const image = host.querySelector<HTMLElement>(".sakana-widget-img")!;
	const main = host.querySelector<HTMLElement>(".sakana-widget-main")!;
	// The widget mounts a dedicated rod canvas even with rod: false.
	host.querySelector(".sakana-widget-canvas")?.remove();
	const rod = showRod ? mountRod(host) : undefined;
	Object.assign(image.style, {
		willChange: "transform",
		transition: "none",
		touchAction: "none",
		userSelect: "none",
	});
	const reduce = matchMedia("(prefers-reduced-motion: reduce)");
	let size = main.offsetWidth || 200,
		pose = { ...rest },
		origin = { ...rest };
	let pointer: number | null = null,
		downX = 0,
		downY = 0,
		frame = 0;
	let pending: Pose | null = null,
		auto = false,
		timer = 0,
		disposed = false;
	let damping = 0.99;
	let spring: { curve: Spring; image: Animation; rod?: Animation } | undefined;

	const paint = (next: Pose) => {
		pose = next;
		image.style.transform = artworkTransform(next);
		if (rod) rod.style.transform = rodTransform(next, size, controls);
	};
	const stopSpring = () => {
		if (!spring) return;
		const next = springPose(
			spring.curve,
			Number(spring.image.currentTime) || 0,
		);
		spring.image.onfinish = null;
		spring.image.cancel();
		spring.rod?.cancel();
		spring = undefined;
		paint(next);
	};
	const stopFrame = () => {
		scope.cancelAnimationFrame(frame);
		frame = 0;
		pending = null;
	};
	const flush = () => {
		frame = 0;
		if (pending && !disposed) {
			paint(pending);
			pending = null;
		}
	};
	const scheduleAuto = () => {
		scope.clearTimeout(timer);
		timer = 0;
		if (!auto || disposed || document.hidden || reduce.matches) return;
		timer = scope.setTimeout(
			() => {
				timer = 0;
				if (pointer === null)
					rebound({
						r: (Math.random() - 0.5) * 45,
						y: (Math.random() - 0.5) * 55,
					});
				scheduleAuto();
			},
			2000 + Math.random() * 3000,
		);
	};
	const rebound = (start = pose) => {
		stopSpring();
		stopFrame();
		paint(start);
		if (
			reduce.matches ||
			document.hidden ||
			Math.max(Math.abs(start.r), Math.abs(start.y)) < 0.05
		) {
			paint({ ...rest });
			return;
		}
		if (!image.animate) {
			paint({ ...rest });
			return;
		}
		const curve = createSpring(start, damping);
		const samples = curve.samples;
		const options: KeyframeAnimationOptions = {
			duration: curve.duration,
			easing: "linear",
			fill: "none",
		};
		const imageAnimation = image.animate(
			samples.map((p) => ({ transform: artworkTransform(p) })),
			options,
		);
		const rodAnimation = rod?.animate(
			samples.map((p) => ({ transform: rodTransform(p, size, controls) })),
			options,
		);
		spring = { curve, image: imageAnimation, rod: rodAnimation };
		// The resting inline pose also covers throttled finish events in background tabs.
		paint({ ...rest });
		imageAnimation.onfinish = () => {
			if (spring?.image === imageAnimation) {
				imageAnimation.onfinish = null;
				imageAnimation.cancel();
				rodAnimation?.cancel();
				spring = undefined;
			}
		};
	};
	const clearPointer = () => {
		const id = pointer;
		pointer = null;
		if (id !== null && image.hasPointerCapture(id))
			image.releasePointerCapture(id);
	};
	const down = (event: PointerEvent) => {
		if (event.button !== 0 || !event.isPrimary || pointer !== null || disposed)
			return;
		event.preventDefault();
		stopSpring();
		stopFrame();
		// No geometry reads while pointermove events are arriving.
		size = main.offsetWidth || size;
		origin = { ...pose };
		downX = event.clientX;
		downY = event.clientY;
		pointer = event.pointerId;
		image.setPointerCapture(event.pointerId);
		scope.clearTimeout(timer);
		timer = 0;
	};
	const move = (event: PointerEvent) => {
		if (event.pointerId !== pointer || disposed) return;
		const maxR = Math.min(60, Math.max(30, size / 5));
		pending = {
			r: Math.max(
				-maxR,
				Math.min(maxR, origin.r + (event.clientX - downX) * 0.1),
			),
			y: Math.max(
				-size / 4,
				Math.min(size / 4, origin.y + (event.clientY - downY) * 0.2),
			),
		};
		if (!frame) frame = scope.requestAnimationFrame(flush);
	};
	const up = (event: PointerEvent) => {
		if (event.pointerId !== pointer) return;
		move(event);
		scope.cancelAnimationFrame(frame);
		flush();
		stopFrame();
		clearPointer();
		rebound();
		scheduleAuto();
	};
	const cancel = () => {
		clearPointer();
		stopFrame();
		stopSpring();
		paint({ ...rest });
		scheduleAuto();
	};
	const resize = () => {
		const next = main.offsetWidth || size;
		if (next !== size) {
			cancel();
			size = next;
		}
		if (rod) {
			rod.style.height = size + "px";
			rod.style.top = (controls ? -10 : 10) + "px";
		}
		if (!spring) paint(pose);
	};
	const observer = new ResizeObserver(resize);
	observer.observe(main);
	resize();
	scope.listen(image, "pointerdown", down as EventListener);
	scope.listen(image, "pointermove", move as EventListener);
	scope.listen(image, "pointerup", up as EventListener);
	scope.listen(image, "pointercancel", cancel);
	scope.listen(image, "lostpointercapture", () => {
		if (pointer !== null) cancel();
	});
	scope.listen(window, "blur", cancel);
	scope.listen(window, "resize", cancel);
	scope.listen(document, "visibilitychange", () => {
		cancel();
		scheduleAuto();
	});
	scope.listen(reduce, "change", () => {
		cancel();
		scheduleAuto();
	});

	const setAuto = (enabled: boolean) => {
		auto = enabled;
		const button = host.querySelector<HTMLElement>('[title="Auto Mode"]');
		button?.setAttribute("aria-pressed", String(auto));
		host
			.querySelector(".sakana-widget-ctrl-item:nth-child(2) svg")
			?.classList.toggle("sakana-widget-icon--rotate", auto && !reduce.matches);
		scheduleAuto();
	};
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		auto = false;
		clearPointer();
		stopFrame();
		stopSpring();
		scope.clearTimeout(timer);
		observer.disconnect();
		rod?.remove();
	};
	scope.own(dispose);
	return {
		rebound,
		setDamping: (value: number) => {
			damping = value;
		},
		cancel,
		setAuto,
		toggleAuto: () => setAuto(!auto),
		dispose,
	};
}
