import { entryWallpaper } from "./entry-wallpaper";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {defaultBackgroundLoad,type BackgroundLoad} from "./background-load";
import type { Media } from "./background-config";
import { useFeature } from "./context";
import { publishBackgroundSound } from "./background-sound";
type Layer = {
	id: number;
	media: Media;
	source: string;
	load: BackgroundLoad;
	phase: "loading" | "revealing" | "visible";
};
type Props = { media?: Media; source: string; attempt?: number; load?: BackgroundLoad; onFailure: () => void };

// Reuse the decoded media node; never request a random endpoint twice.
export function BackgroundMedia({ media, source, attempt = 0, load = defaultBackgroundLoad, onFailure }: Props) {
	const latestLoad = useRef(load);
	latestLoad.current = load;
	const [layers, setLayers] = useState<Layer[]>([]);
	const sequence = useRef(0),
		requested = useRef(0),
		visible = useRef(0);
	const failure = useRef(onFailure);
	failure.current = onFailure;
	const src = media?.src,
		timeoutSeconds = media?.timeoutSeconds,
		type = media?.type;
	useEffect(() => {
		const id = ++sequence.current;
		requested.current = id;
		setLayers((previous) => [
			...previous.filter((layer) => layer.id === visible.current),
			...(src && type
				? [{ id, media: { src, type, timeoutSeconds }, source, load: latestLoad.current, phase: "loading" as const }]
				: []),
		]);
	}, [src, type, source, timeoutSeconds, attempt]);
	const ready = useCallback((id: number, alreadyVisible = false) => {
		if (requested.current !== id || visible.current === id) return;
		visible.current = id;
		const load = {...latestLoad.current};
		const immediate = document.hidden || alreadyVisible || load.effect === "none" || load.duration === 0;
		setLayers((previous) => previous
			.filter(layer => !immediate || layer.id === id)
			.map(layer => layer.id === id
				? {...layer, load, phase: immediate ? "visible" : "revealing"} : layer));

	}, []);
	const settle = useCallback((id: number) => {
		if (visible.current !== id) return;
		setLayers((previous) =>
			previous
				.filter((layer) => layer.id === id || layer.id === requested.current)
				.map((layer) =>
					layer.id === id ? { ...layer, phase: "visible" } : layer,
				),
		);
	}, []);
	const fail = useCallback((id: number) => {
		if (requested.current !== id) return;
		requested.current = 0;
		failure.current();
	}, []);
	return (
		<>
			{layers.map((layer) => (
				<MediaLayer
					key={layer.id}
					layer={layer}
					active={layer.id === visible.current}
					onReady={ready}
					onSettled={settle}
					onFailure={fail}
				/>
			))}
		</>
	);
}

// A document-wide :has(.nz-media) made card and particle mutations
// invalidate unrelated labels. Keep the marker across overlapping layers.
let mountedMedia = 0;

function MediaLayer({
	layer,
	active,
	onReady,
	onSettled,
	onFailure,
}: {
	layer: Layer;
	active: boolean;
	onReady: (id: number, alreadyVisible?: boolean) => void;
	onSettled: (id: number) => void;
	onFailure: (id: number) => void;
}) {
	const sound = useFeature("video");
	const [muted, setMuted] = useState(true);
	const image = useRef<HTMLImageElement>(null),
		video = useRef<HTMLVideoElement>(null);
	const host = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (++mountedMedia === 1) document.documentElement.setAttribute("data-nz-media", "");
		return () => {
			if (--mountedMedia === 0) document.documentElement.removeAttribute("data-nz-media");
		};
	}, []);
	const [request] = useState(() => {
		const entry = entryWallpaper(layer.source);
		const match = entry?.element.getAttribute("src") === layer.media.src ? entry : undefined;
		const continued = !!match?.element.hasAttribute("data-entry-loaded");
		const seconds = layer.media.timeoutSeconds;
		return {
			element: match?.element, continued,
			deadline: !continued && seconds ? match?.deadline ?? performance.now() + seconds * 1000 : 0,
		};
	});
	const {element: entryElement, continued, deadline} = request;
	const [asVideo, setAsVideo] = useState(layer.media.type === "video" || entryElement instanceof HTMLVideoElement);
	const adopted = entryElement && (entryElement instanceof HTMLVideoElement) === asVideo ? entryElement : undefined;
	// One budget covers both probes of an auto URL and the atlas preload.
	// Check the clock on completion too, since a busy or hidden tab can delay timers.
	const timeout = useRef<number | undefined>(undefined);
	const accepted = useRef(false);
	const accept = useCallback(() => {
		if (!accepted.current && deadline && performance.now() >= deadline) {
			onFailure(layer.id);
			return false;
		}
		accepted.current = true;
		window.clearTimeout(timeout.current);
		return true;
	}, [deadline, layer.id, onFailure]);
	useLayoutEffect(() => {
		if (!deadline || accepted.current) return;
		const expire = () => {
			if (accepted.current) return;
			const remaining = deadline - performance.now();
			if (remaining <= 0) onFailure(layer.id);
			else timeout.current = window.setTimeout(expire, Math.ceil(remaining));
		};
		expire();
		return () => window.clearTimeout(timeout.current);
	}, [deadline, layer.id, onFailure]);
	useLayoutEffect(() => {
		if (!adopted || !host.current) return;
		host.current.append(adopted);
		if (adopted instanceof HTMLVideoElement) video.current = adopted;
		else image.current = adopted;
		if (window.atlasEntryWallpaper?.element === adopted) delete window.atlasEntryWallpaper;
		return () => { image.current = null; video.current = null; adopted.remove(); };
	}, [adopted]);
	useLayoutEffect(() => {
		if (adopted instanceof HTMLVideoElement) adopted.id = active ? "myVideo" : "";
	}, [adopted, active]);
	useEffect(() => {
		if (asVideo) return;
		const target = image.current;
		if (!target) return;
		let cancelled = false,
			decoding = false;
		const failed = () => {
			if (cancelled) return;
			if (layer.media.type === "auto") setAsVideo(true);
			else onFailure(layer.id);
		};
		const loaded = async () => {
			if (cancelled || decoding || !target.naturalWidth) return;
			decoding = true;
			try {
				if (typeof target.decode === "function") await target.decode();
				if (!cancelled && accept()) onReady(layer.id, continued);
			} catch {
				failed();
			}
		};
		target.addEventListener("load", loaded);
		target.addEventListener("error", failed);
		if (target.complete) {
			if (target.naturalWidth) void loaded();
			else failed();
		}
		return () => {
			cancelled = true;
			target.removeEventListener("load", loaded);
			target.removeEventListener("error", failed);
		};
	}, [asVideo, layer.id, layer.media.type, onReady, onFailure, continued, accept]);
	useEffect(() => {
		if (!asVideo) return;
		const target = video.current;
		if (!target) return;
		let cancelled = false,
			frame: number | undefined,
			timer: number | undefined;
		const show = () => {
			if (!cancelled && target.readyState >= 2) onReady(layer.id, continued);
		};
		const ready = () => {
			if (cancelled || target.readyState < 2 || !accept()) return;
			if (
				typeof target.requestVideoFrameCallback === "function" &&
				!target.paused
			) {
				if (frame === undefined) {
					frame = target.requestVideoFrameCallback(show);
					// Low-power / background tabs may suspend frame callbacks; loadeddata already provides a frame.
					timer = window.setTimeout(show, 250);
				}
			} else show();
		};
		const failed = () => {
			if (!cancelled) onFailure(layer.id);
		};
		target.addEventListener("loadeddata", ready);
		target.addEventListener("canplay", ready);
		target.addEventListener("playing", ready);
		target.addEventListener("error", failed);
		// Resume after React StrictMode effect replay; muted autoplay may still be denied by low-power mode.
		void target.play()?.catch(() => {});
		ready();
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
			if (frame !== undefined) target.cancelVideoFrameCallback?.(frame);
			target.removeEventListener("loadeddata", ready);
			target.removeEventListener("canplay", ready);
			target.removeEventListener("playing", ready);
			target.removeEventListener("error", failed);
			target.pause();
		};
	}, [asVideo, layer.id, onReady, onFailure, continued, accept]);
	useEffect(() => {
		if (layer.phase !== "revealing") return;
		// Finish an interrupted reveal before its mask can replay on resume.
		const finish = () => onSettled(layer.id);
		const onVisibility = () => { if (document.hidden) finish(); };
		const timer = window.setTimeout(finish, layer.load.duration * 1000 + 300);
		document.addEventListener("visibilitychange", onVisibility);
		window.addEventListener("pagehide", finish);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("visibilitychange", onVisibility);
			window.removeEventListener("pagehide", finish);
		};
	}, [layer.id, layer.phase, layer.load.duration, onSettled]);
	const toggleSound = useCallback(async () => {
		const target = video.current;
		if (!target) return;
		const nextMuted = !target.muted;
		target.muted = nextMuted;
		setMuted(nextMuted);
		try {
			await target.play();
		} catch {
			target.muted = true;
			if (video.current === target) setMuted(true);
		}
	}, []);
	useEffect(() => {
		if (!active || !sound.enabled) {
			if (video.current) video.current.muted = true;
			setMuted(true);
		}
		if (
			!active ||
			!asVideo ||
			!sound.enabled ||
			!sound.showControl ||
			!sound.toggleMuteOnControlClick
		)
			return;
		return publishBackgroundSound({ muted, toggle: toggleSound });
	}, [
		active,
		asVideo,
		muted,
		sound.enabled,
		sound.showControl,
		sound.toggleMuteOnControlClick,
		toggleSound,
	]);
	return (
		<div
			ref={host}
			className={(asVideo ? "video-box" : "image-box") + " nz-media"}
			data-background-source={layer.source.split("[")[0]}
			data-background-phase={layer.phase}
			data-background-effect={layer.load.effect}
			style={{"--nz-background-duration": layer.load.duration + "s", opacity: continued && layer.phase === "loading" ? 1 : undefined} as CSSProperties}
			aria-hidden="true"
			onClick={asVideo ? () => {
				if (active && sound.enabled && sound.unmuteOnVideoClick && muted) void toggleSound();
			} : undefined}
			onAnimationEnd={(event) => {
				if (event.target === event.currentTarget) onSettled(layer.id);
			}}
		>
			{adopted ? null : asVideo ? (
				<video
					ref={video}
					id={active ? "myVideo" : undefined}
					src={layer.media.src}
					muted={muted}
					autoPlay
					loop
					playsInline
					preload="auto"

				/>
			) : (
				<img
					ref={image}
					src={layer.media.src}
					alt=""
					decoding="async"
					fetchPriority="high"
				/>
			)}
		</div>
	);
}
