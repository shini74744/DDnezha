import {
	type CSSProperties,
	memo,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { handleRocketContextMenu } from "../shared/rocket-scroll";
import type { Feature } from "./config";
import { useAppearance } from "./context";
import {
	isTouchDevice,
	useMedia,
	usePastScrollThreshold,
} from "./native-hooks";
import { pointerParticles } from "./modules/pointer-particles";
import { FeatureScope } from "./scope";

export function NativeCanvas({
	kind,
	config,
}: {
	kind: "network" | "sakura";
	config: Feature;
}) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const networkHost = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const node = kind === "network" ? networkHost.current : canvas.current;
		if (!node) return;
		const scope = new FeatureScope(kind);
		void (async () => {
			if (kind === "network") {
				const { network } = await import("./modules/network");
				if (scope.active) network(scope, config, node);
			} else {
				const { sakura } = await import("./modules/sakura");
				if (scope.active) sakura(scope, config, node as HTMLCanvasElement);
			}
		})().catch((error) => {
			console.error("Appearance canvas failed", kind, error);
			scope.dispose();
		});
		return () => scope.dispose();
	}, [kind, config]);
	if (kind === "network")
		return (
			<div
				ref={networkHost}
				data-native-network
				aria-hidden
				style={{ display: "contents" }}
			/>
		);
	return (
		<canvas
			ref={canvas}
			id="canvas_sakura"
			data-native-canvas={kind}
			aria-hidden
			className="nz-native-canvas"
			style={{
				zIndex: 0,
				opacity: config.opacity ?? 1,
			}}
		/>
	);
}
function PointerParticles({
	heart,
	fragments,
	stars,
}: {
	heart: Feature;
	fragments: Feature;
	stars: Feature;
}) {
	const host = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (host.current)
			return pointerParticles(host.current, heart, fragments, stars);
	}, [heart, fragments, stars]);
	return (
		<div
			ref={host}
			className="nz-native-particles js-cursor-container"
			data-native-particles
			aria-hidden
		/>
	);
}

function ClassicSnow({
	count,
	interval,
	paused,
}: {
	count: number;
	interval: number;
	paused: boolean;
}) {
	const [visible, setVisible] = useState(0);
	useEffect(() => {
		if (count <= 0) return;
		let number = 0;
		const timer = setInterval(() => {
			setVisible(++number);
			if (number >= count) clearInterval(timer);
		}, interval);
		return () => clearInterval(timer);
	}, [count, interval]);
	return (
		<div
			className="nz-native-particles"
			data-native-snow="classic"
			data-paused={paused || undefined}
			aria-hidden
		>
			{Array.from({ length: visible }, (_, i) => (
				<Snowflake key={i} classicIndex={i} delay={0} paused={paused} />
			))}
		</div>
	);
}

function makeClassicFlake(index: number) {
	// Spread even the first few flakes across the middle, near and far planes.
	const depth = (((index + 1) % 3) + Math.random()) / 3;
	return {
		text: ["✼", "✽", "❄"][Math.floor(Math.random() * 3)],
		style: {
			...snowMotion(depth),
			"--snow-scale": (10 + 20 * depth ** 1.5) / 30,
			"--snow-alpha": 0.34 + depth * 0.6,
		},
	};
}

function snowMotion(depth: number) {
	const direction = Math.random() < 0.5 ? -1 : 1;
	return {
		left: `${Math.random() * 100}%`,
		"--snow-time": `${10.5 - depth * 7.9 + Math.random() * 1.45}s`,
		"--snow-wind": `${18 + depth * 43 + Math.random() * 24}px`,
		"--snow-sway": `${direction * (4 + depth * 17 + Math.random() * 6)}px`,
		"--snow-period": `${1.45 + Math.random() * 2.4}s`,
		"--snow-spin": `${direction * (30 + Math.random() * 64)}deg`,
		"--snow-tilt": `${direction * (28 + Math.random() * 38)}deg`,
		"--snow-roll": `${1.6 + Math.random() * 2.9}s`,
	};
}

// The middle distance is in focus. Large flakes close to the viewer
// use the last two, progressively softer cells of the sprite sheet.
function makeFlake() {
	const depth = Math.random();
	const size = 5 + 20 * depth ** 2;
	const cell =
		depth > 0.93 ? 5 : depth > 0.8 ? 4 : Math.floor(Math.random() * 4);
	return {
		...snowMotion(depth),
		"--snow-cell": `${cell * 20}%`,
		"--snow-scale": size / 48,
		"--snow-alpha": cell === 5 ? 0.54 : 0.54 + depth * 0.42,
	};
}

// Resolve the same three CSS tracks once per flake. Keep vh in the end
// position so resizing the viewport doesn't restart the motion.
function animateSnow(
	node: HTMLElement,
	style: ReturnType<typeof makeClassicFlake>["style"],
	delay: number,
) {
	const tracks: Animation[] = [];
	if (
		!node.animate ||
		!window.CSS?.supports?.("translate", "0 1px") ||
		!CSS.supports("rotate", "x 1deg")
	)
		return tracks;
	const wind = parseFloat(style["--snow-wind"]),
		sway = parseFloat(style["--snow-sway"]),
		tilt = parseFloat(style["--snow-tilt"]),
		scale = style["--snow-scale"],
		opacity = style["--snow-alpha"];
	const base = { delay, iterations: Infinity };
	const alternate = {
		...base,
		direction: "alternate",
		easing: "ease-in-out",
	} as const;
	node.style.animationName = "none";
	try {
		tracks.push(
			node.animate(
				[
					{ translate: `${-wind}px 0`, opacity: 0 },
					{ offset: 0.06, opacity },
					{ offset: 0.93, opacity },
					{ translate: `${wind}px calc(100vh + 96px)`, opacity: 0 },
				],
				{ ...base, duration: parseFloat(style["--snow-time"]) * 1000 },
			),
		);
		tracks.push(
			node.animate(
				[
					{
						transform: `translate3d(${-sway}px, 3px, 0) rotate(-25deg) scale(${scale})`,
					},
					{
						transform: `translate3d(${sway}px, -4px, 0) rotate(${style["--snow-spin"]}) scale(${scale})`,
					},
				],
				{ ...alternate, duration: parseFloat(style["--snow-period"]) * 1000 },
			),
		);
		tracks.push(
			node.animate(
				[{ rotate: `x ${tilt}deg` }, { rotate: `x ${-0.84 * tilt}deg` }],
				{ ...alternate, duration: parseFloat(style["--snow-roll"]) * 1000 },
			),
		);
	} catch {
		// A partial implementation must not run half a track over the CSS fallback.
		for (const track of tracks) track.cancel();
		tracks.length = 0;
		node.style.removeProperty("animation-name");
	}
	return tracks;
}

const Snowflake = memo(function Snowflake({
	classicIndex,
	delay,
	paused,
}: {
	classicIndex?: number;
	delay: number;
	paused: boolean;
}) {
	const [{ style, text }] = useState(() =>
		classicIndex === undefined
			? { style: makeFlake(), text: undefined }
			: makeClassicFlake(classicIndex),
	);
	const ref = useRef<HTMLSpanElement>(null);
	const tracks = useRef<Animation[]>([]);
	useLayoutEffect(() => {
		const node = ref.current;
		// Touch scrolling was smoother with CSS tracks. This only selects the
		// animation engine, never the configured snow style or count.
		if (!node || isTouchDevice()) return;
		const running = animateSnow(node, style, delay);
		tracks.current = running;
		return () => {
			for (const track of running) track.cancel();
			node.style.removeProperty("animation-name");
		};
	}, [style, delay]);
	useLayoutEffect(() => {
		for (const track of tracks.current) {
			if (paused) track.pause();
			else if (track.playState === "paused") track.play();
		}
	}, [paused, delay]);
	return (
		<span
			ref={ref}
			className="snowflake"
			style={{ ...style, animationDelay: `${delay}ms` }}
		>
			{text}
		</span>
	);
});

function Snow({ config }: { config: Feature }) {
	const mobile = useMedia("(max-width:768px)");
	const count = mobile ? config.mobileCount : config.count;
	// Keep the saved per-device keys. They now select the falling sprite style only.
	const natural = mobile
		? (config.mobileAccumulation ?? true)
		: config.desktopAccumulation;
	const [paused, setPaused] = useState(() => document.hidden);
	useEffect(() => {
		const update = () => setPaused(document.hidden);
		document.addEventListener("visibilitychange", update);
		return () => document.removeEventListener("visibilitychange", update);
	}, []);
	if (!natural)
		return (
			<ClassicSnow
				key={`${count}-${config.interval}`}
				count={count}
				interval={config.interval}
				paused={paused}
			/>
		);
	return (
		<div
			className="nz-native-particles"
			data-native-snow="weather"
			style={
				{
					"--snow-veil": Math.min(0.92, (count - 1) / (mobile ? 26 : 52)),
					"--snow-delay": `${config.interval}ms`,
				} as CSSProperties
			}
			data-paused={paused || undefined}
			aria-hidden
		>
			{Array.from({ length: count }, (_, i) => (
				<Snowflake key={i} delay={(i + 1) * config.interval} paused={paused} />
			))}
		</div>
	);
}
function BackToTop({ atlas }: { atlas: boolean }) {
	const visible = usePastScrollThreshold(300);
	return (
		<button
			type="button"
			id="backToTop"
			className="nz-native-back-top"
			aria-label="返回顶部"
			hidden={!visible}
			onContextMenu={handleRocketContextMenu}
			onClick={(event) => {
				// Hiding a focused button can interrupt touch and mouse scrolling.
				// Keep keyboard focus for non-pointer activation.
				if (event.detail > 0) event.currentTarget.blur();
				window.scrollTo({
					top: 0,
					behavior:
						atlas || matchMedia("(prefers-reduced-motion: reduce)").matches
							? "instant"
							: "smooth",
				});
			}}
		>
			🚀
		</button>
	);
}
export function NativeParticleEffects({
	atlas = false,
}: {
	atlas?: boolean;
} = {}) {
	const { features: f } = useAppearance();
	const reduced = useMedia("(prefers-reduced-motion: reduce)");
	return (
		<>
			{!reduced && f.network.enabled && !isTouchDevice() && (
				<NativeCanvas kind="network" config={f.network} />
			)}
			{!reduced && f.sakura.enabled && (
				<NativeCanvas kind="sakura" config={f.sakura} />
			)}
			{!reduced && f.snow.enabled && <Snow config={f.snow} />}
			{!reduced &&
				(f.heart.enabled || f.fragments.enabled || f.stars.enabled) && (
					<PointerParticles
						key={[f.heart.enabled, f.fragments.enabled, f.stars.enabled].join()}
						heart={f.heart}
						fragments={f.fragments}
						stars={f.stars}
					/>
				)}
			{f.fragments.enabled && <BackToTop atlas={atlas} />}
		</>
	);
}
