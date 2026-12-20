import { normalize } from "@appearance/site/config";
import { selectBackground } from "@appearance/site/background-config";
import type { EntryWallpaper } from "@appearance/site/entry-wallpaper";

export function prepareEntry(settings: Awaited<Window["atlasEntrySettings"]>) {
	if (document.readyState === "loading" && !document.querySelector(".af-entry")) {
		document.addEventListener("atlas:entry-mounted", () => prepareEntry(settings), { once: true });
		return;
	}
	const frame = document.querySelector<HTMLElement>("#atlas-firstpaint:not([hidden]) .af-entry");
	const raw = settings?.data?.config?.appearance_config;
	if (!frame || !raw || document.querySelector("#root [data-atlas-frame],#root [data-atlas-ready]")) return;
	const config = normalize(raw);
	if (!config.enabled) return;
	const { branding, background, dark } = config.features;
	const logo = frame.querySelector<HTMLImageElement>(".af-site img");
	if (logo && branding.enabled && branding.logo) logo.src = branding.logo;
	if (dark.enabled && (dark.mode === "light" || dark.mode === "dark")) {
		frame.dataset.entryMode = dark.mode;
	}
	if (!background.enabled) return;
	const mobile = /Android|iPhone|iPad|iPod|Windows Phone|Mobi/i.test(navigator.userAgent) || innerWidth < 768;
	const plan = selectBackground(background, mobile, false);
	const key = plan.key + JSON.stringify(plan.media);
	const start = Math.floor(Math.random() * plan.media.length);
	const preload = (skipped: number, retryVideoUntil?: number) => {
		const index = (start + skipped) % plan.media.length;
		const media = plan.media[index];
		if (!media) return;
		const deadline = retryVideoUntil ?? (media.timeoutSeconds ? performance.now() + media.timeoutSeconds * 1000 : 0);
		const element = media.type === "video" || retryVideoUntil !== undefined ? document.createElement("video") : new Image();
		let timer: number | undefined;
		let stopped = false;
		const stop = () => {
			stopped = true;
			window.clearTimeout(timer);
		};
		const entry: EntryWallpaper = { key, index, element, skipped, deadline, stop };
		const current = () => !stopped && window.atlasEntryWallpaper === entry;
		const advance = (retryVideo = false) => {
			if (!current()) return;
			stop();
			element.remove();
			if (element instanceof HTMLVideoElement) element.pause();
			if (retryVideo && (!deadline || performance.now() < deadline)) {
				preload(skipped, deadline);
			} else if (skipped + 1 < plan.media.length && frame.isConnected) {
				preload(skipped + 1);
			} else {
				// Tell React not to restart an exhausted first-paint list.
				entry.skipped = skipped + 1;
				entry.index = (index + 1) % plan.media.length;
			}
		};
		const loaded = async () => {
			if (element instanceof HTMLImageElement && element.decode) {
				try { await element.decode(); } catch { advance(media.type === "auto"); return; }
			}
			if (!current()) return;
			if (deadline && performance.now() >= deadline) return advance();
			stop();
			element.setAttribute("data-entry-loaded", "");
		};
		if (element instanceof HTMLVideoElement) {
			element.muted = true;
			element.autoplay = true;
			element.playsInline = true;
			element.loop = true;
			element.setAttribute("aria-hidden", "true");
			element.addEventListener("loadeddata", loaded, { once: true });
		} else {
			element.alt = "";
			element.decoding = "async";
			element.fetchPriority = "high";
			element.addEventListener("load", loaded, { once: true });
		}
		element.addEventListener("error", () => advance(media.type === "auto" && element instanceof HTMLImageElement), { once: true });
		window.atlasEntryWallpaper = entry;
		if (deadline) timer = window.setTimeout(() => advance(), Math.ceil(deadline - performance.now()));
		element.src = media.src;
		frame.prepend(element);
	};
	preload(0);
}
