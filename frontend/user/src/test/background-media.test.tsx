import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { prepareEntry } from "../lib/atlas-entry-appearance";
import { BackgroundMedia } from "@appearance/site/background-media";
import { WallpaperHost, useHostedWallpaper } from "@appearance/site/background";
import { AppearanceProvider } from "@appearance/site/context";
import { defaults } from "@appearance/site/config";
import type { Media } from "@appearance/site/background-config";
const img = (name: string): Media => ({
	type: "image",
	src: "https://example.test/" + name + ".png",
});
const movie: Media = { type: "video", src: "https://example.test/movie.mp4" };
const phase = (element: Element) =>
	element.parentElement!.getAttribute("data-background-phase");
function ui(media?: Media, fail = vi.fn(), settings?: import("@appearance/site/background-load").BackgroundLoad) {
	const config = defaults();
	config.enabled = true;
	return (
		<AppearanceProvider raw={JSON.stringify(config)}>
			<BackgroundMedia media={media} source="desktop" load={settings} onFailure={fail} />
		</AppearanceProvider>
	);
}
async function load(element: HTMLImageElement) {
	Object.defineProperty(element, "naturalWidth", {
		value: 100,
		configurable: true,
	});
	await act(async () => {
		fireEvent.load(element);
	});
}
beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
	vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});
it("allows unlimited loading by default and stops timing when decoding finishes", async () => {
	const fail = vi.fn();
	const view = render(ui(img("legacy"), fail));
	act(() => vi.advanceTimersByTime(60000));
	expect(fail).not.toHaveBeenCalled();
	view.rerender(ui({ ...img("fast"), timeoutSeconds: 1 }, fail, {effect:"fade",duration:10}));
	act(() => vi.advanceTimersByTime(900));
	await load(view.container.querySelector("img")!);
	act(() => vi.advanceTimersByTime(12000));
	expect(fail).not.toHaveBeenCalled();
	expect(phase(view.container.querySelector("img")!)).toBe("visible");
});

it("shares a single deadline across automatic image and video probes", () => {
	const fail = vi.fn();
	const view = render(ui({ ...movie, type:"auto", timeoutSeconds:5 }, fail));
	act(() => vi.advanceTimersByTime(4200));
	fireEvent.error(view.container.querySelector("img")!);
	const video = view.container.querySelector("video")!;
	act(() => vi.advanceTimersByTime(799));
	expect(fail).not.toHaveBeenCalled();
	act(() => vi.advanceTimersByTime(1));
	expect(fail).toHaveBeenCalledTimes(1);
	Object.defineProperty(video,"readyState",{value:3});
	fireEvent.loadedData(video);
	fireEvent.error(video);
	expect(fail).toHaveBeenCalledTimes(1);
	expect(phase(video)).toBe("loading");
});

it("rejects a late decode even if the timer has not run yet", async () => {
	const clock = vi.spyOn(performance,"now").mockReturnValue(500);
	const fail = vi.fn();
	const view = render(ui({ ...img("late"), timeoutSeconds:5 }, fail));
	const image = view.container.querySelector("img")!;
	clock.mockReturnValue(5501);
	await load(image);
	expect(fail).toHaveBeenCalledTimes(1);
	expect(phase(image)).toBe("loading");
});

it("cleans up a replaced timer and accepts the first playable video frame", () => {
	const fail = vi.fn();
	const view = render(ui({ ...img("slow"), timeoutSeconds:1 }, fail));
	act(() => vi.advanceTimersByTime(800));
	view.rerender(ui({ ...movie, timeoutSeconds:2 },fail));
	act(() => vi.advanceTimersByTime(1500));
	const video = view.container.querySelector("video")!;
	Object.defineProperty(video,"readyState",{value:2});
	fireEvent.loadedData(video);
	act(() => vi.advanceTimersByTime(9000));
	expect(phase(video)).toBe("visible");
	expect(fail).not.toHaveBeenCalled();
});

it("adopts the remaining deadline from the atlas preload", () => {
	const fail = vi.fn(), media = {...img("early"),timeoutSeconds:5};
	const element = new Image();
	element.src = media.src;
	window.atlasEntryWallpaper = {key:"desktop",index:0,element,deadline:performance.now()+400};
	const view = render(ui(media,fail));
	act(() => vi.advanceTimersByTime(400));
	expect(fail).toHaveBeenCalledTimes(1);
	view.unmount();
	expect(vi.getTimerCount()).toBe(0);
});

it("skips expired atlas preloads before handoff and never retries them", async () => {
	const c=defaults();
	c.enabled=true;
	const first={...img("preload"),timeoutSeconds:2};
	const last={...movie,timeoutSeconds:3};
	Object.assign(c.features.background,{
		enabled:true,regionEnabled:false,scheduleEnabled:false,desktopMedia:[first,last],mobileMedia:[],
	});
	const frame=document.createElement("div");
	frame.id="atlas-firstpaint";
	frame.innerHTML='<div class="af-entry"></div>';
	document.body.append(frame);
	vi.spyOn(Math,"random").mockReturnValue(0);
	try {
		prepareEntry({data:{config:{appearance_config:JSON.stringify(c)}}} as Parameters<typeof prepareEntry>[0]);
		const stale=frame.querySelector("img")!;
		expect(stale.src).toBe(first.src);
		act(()=>vi.advanceTimersByTime(2000));
		const video=frame.querySelector("video")!;
		expect(video.src).toBe(last.src);
		await load(stale);
		expect(stale.hasAttribute("data-entry-loaded")).toBe(false);
		act(()=>vi.advanceTimersByTime(2500));
		const view=render(<WallpaperHost><AppearanceProvider raw={JSON.stringify(c)}><Skin pending={false}/></AppearanceProvider></WallpaperHost>);
		expect(view.container.querySelector("video")).toBe(video);
		act(()=>vi.advanceTimersByTime(500));
		expect(view.container.querySelector(".nz-media")).toBeNull();
		act(()=>vi.advanceTimersByTime(5000));
		expect(view.container.querySelector(".nz-media")).toBeNull();
	} finally {
		frame.remove();
		delete window.atlasEntryWallpaper;
	}
});

function Skin({pending}: {pending: boolean}) {
	useHostedWallpaper(pending, false);
	return null;
}

it("keeps only the decoded wallpaper during a viewer change and respects disabling it", async () => {
	const config = defaults();
	config.enabled = true;
	const bg = config.features.background;
	Object.assign(bg, {enabled: true, regionEnabled: false, scheduleEnabled: false,
		desktopMedia: [img("stable")], mobileMedia: [img("stable")], desktopLoadEffect: "none"});
	const tree = (id: number, pending: boolean) => <WallpaperHost>
		<AppearanceProvider key={id} raw={pending ? undefined : JSON.stringify(config)}>
			<Skin pending={pending} />
		</AppearanceProvider>
	</WallpaperHost>;
	const view = render(tree(1, false));
	const image = view.container.querySelector("img")!;
	await load(image);
	expect(phase(image)).toBe("visible");
	view.rerender(tree(0, true));
	expect(view.container.querySelector("img")).toBe(image);
	view.rerender(tree(0, false));
	expect(view.container.querySelector("img")).toBe(image);
	expect(phase(image)).toBe("visible");
	bg.enabled = false;
	view.rerender(tree(0, false));
	expect(view.container.querySelector(".nz-media")).toBeNull();
});

it("keeps readable card colors until the last wallpaper unmounts", () => {
	const root = document.documentElement;
	const first = render(ui(img("one")));
	const second = render(ui(movie));
	expect(root).toHaveAttribute("data-nz-media");
	first.unmount();
	expect(root).toHaveAttribute("data-nz-media");
	second.unmount();
	expect(root).not.toHaveAttribute("data-nz-media");
});

it("settles a partially revealed background across pagehide and pageshow", async () => {
	const view = render(ui(img("page")));
	const image = view.container.querySelector("img")!;
	await load(image);
	expect(phase(image)).toBe("revealing");
	fireEvent(window, new Event("pagehide"));
	fireEvent(window, new Event("pageshow"));
	expect(view.container.querySelector("img")).toBe(image);
	expect(phase(image)).toBe("visible");
});

it("does not reveal until image decoding completes, then reuses the loaded node", async () => {
	const view = render(ui(img("first")));
	const image = view.container.querySelector("img")!;
	let decoded!: () => void;
	Object.defineProperty(image, "decode", {
		value: vi.fn(
			() =>
				new Promise<void>((resolve) => {
					decoded = resolve;
				}),
		),
	});
	await load(image);
	expect(phase(image)).toBe("loading");
	await act(async () => {
		decoded();
	});
	expect(phase(image)).toBe("revealing");
	expect(view.container.querySelector("img")).toBe(image);
	act(() => vi.advanceTimersByTime(1000));
	expect(phase(image)).toBe("revealing");
	act(() => vi.advanceTimersByTime(500));
	expect(phase(image)).toBe("visible");
});
it("adopts the atlas first-paint image without fetching a random wallpaper a second time", async () => {
	const media = img("early");
	const element = document.createElement("img");
	element.src = media.src;
	document.body.append(element);
	window.atlasEntryWallpaper = { key: "desktop", index: 0, element };
	const view = render(ui(media));
	expect(view.container.querySelector("img")).toBe(element);
	expect(window.atlasEntryWallpaper).toBeUndefined();
	await load(element);
	expect(phase(element)).toBe("revealing");
	view.unmount();
	expect(element.isConnected).toBe(false);
});

it("keeps a visible first-paint video and its sound control through handoff", async () => {
	const element = document.createElement("video");
	element.src = movie.src;
	element.muted = true;
	element.setAttribute("data-entry-loaded", "");
	Object.defineProperty(element, "readyState", { value: 3 });
	document.body.append(element);
	window.atlasEntryWallpaper = { key: "desktop", index: 0, element };
	const view = render(ui(movie));
	await act(async () => { fireEvent.loadedData(element); });
	expect(view.container.querySelector("video")).toBe(element);
	expect(phase(element)).toBe("visible");
	expect(element.id).toBe("myVideo");
	view.unmount();
	expect(element.isConnected).toBe(false);
});

it("keeps the previous image until the replacement is ready and finishes revealing", async () => {
	const view = render(ui(img("first")));
	const first = view.container.querySelector("img")!;
	await load(first);
	act(() => vi.advanceTimersByTime(1500));
	view.rerender(ui(img("second")));
	const second = view.container.querySelectorAll("img")[1];
	expect(first.isConnected).toBe(true);
	expect(phase(second)).toBe("loading");
	await load(second);
	expect(first.isConnected).toBe(true);
	expect(phase(second)).toBe("revealing");
	act(() => vi.advanceTimersByTime(1500));
	expect(first.isConnected).toBe(false);
	expect(phase(second)).toBe("visible");
});
it("ignores a stale decode after replacement", async () => {
	const view = render(ui(img("first")));
	const first = view.container.querySelector("img")!;
	let decoded!: () => void;
	Object.defineProperty(first, "decode", {
		value: () =>
			new Promise<void>((resolve) => {
				decoded = resolve;
			}),
	});
	await load(first);
	view.rerender(ui(img("second")));
	await act(async () => {
		decoded();
	});
	expect(view.container.querySelectorAll("img")).toHaveLength(1);
	expect(phase(view.container.querySelector("img")!)).toBe("loading");
});
it("does not replay on an unchanged source or unrelated render", async () => {
	const view = render(ui(img("first")));
	const first = view.container.querySelector("img")!;
	await load(first);
	act(() => vi.advanceTimersByTime(1500));
	view.rerender(ui(img("first")));
	expect(view.container.querySelector("img")).toBe(first);
	expect(phase(first)).toBe("visible");
});
it("advances on image decode failure without exposing the failed image", async () => {
	const fail = vi.fn(),
		view = render(ui(img("bad"), fail)),
		image = view.container.querySelector("img")!;
	Object.defineProperty(image, "decode", {
		value: () => Promise.reject(new Error("bad decode")),
	});
	await load(image);
	expect(fail).toHaveBeenCalledOnce();
	expect(phase(image)).toBe("loading");
});
it("falls back from an extensionless image to video without revealing a broken frame", () => {
	const fail = vi.fn(),
		view = render(
			ui({ type: "auto", src: "https://example.test/random" }, fail),
		);
	fireEvent.error(view.container.querySelector("img")!);
	const video = view.container.querySelector("video")!;
	expect(video).not.toBeNull();
	expect(phase(video)).toBe("loading");
	fireEvent.error(video);
	expect(fail).toHaveBeenCalledOnce();
});
it("waits for video frame data, not just metadata, and does not replay on looping", () => {
	const view = render(ui(movie)),
		video = view.container.querySelector("video")!;
	Object.defineProperty(video, "readyState", { value: 1, configurable: true });
	fireEvent.loadedMetadata(video);
	fireEvent.canPlay(video);
	expect(phase(video)).toBe("loading");
	Object.defineProperty(video, "readyState", { value: 2, configurable: true });
	fireEvent.loadedData(video);
	expect(phase(video)).toBe("revealing");
	act(() => vi.advanceTimersByTime(1500));
	fireEvent.playing(video);
	expect(phase(video)).toBe("visible");
});
it("waits for a presented video frame when the browser supports it", () => {
	let callback!: () => void;
	const request = vi.fn((cb) => {
		callback = cb;
		return 9;
	});
	Object.defineProperty(
		HTMLVideoElement.prototype,
		"requestVideoFrameCallback",
		{ value: request, configurable: true },
	);
	const view = render(ui(movie)),
		video = view.container.querySelector("video")!;
	Object.defineProperty(video, "readyState", { value: 2 });
	Object.defineProperty(video, "paused", { value: false });
	fireEvent.loadedData(video);
	expect(phase(video)).toBe("loading");
	act(() => callback());
	expect(phase(video)).toBe("revealing");
	delete (HTMLVideoElement.prototype as any).requestVideoFrameCallback;
});
it("retains the last good background when all replacement sources fail", async () => {
	const view = render(ui(img("first"))),
		first = view.container.querySelector("img")!;
	await load(first);
	act(() => vi.advanceTimersByTime(1500));
	view.rerender(ui(img("bad")));
	view.rerender(ui(undefined));
	expect(view.container.querySelectorAll("img")).toHaveLength(1);
	expect(view.container.querySelector("img")).toBe(first);
});
it("cleans up callbacks, sound and timers when disabled/unmounted", async () => {
	const view = render(ui(img("first")));
	await load(view.container.querySelector("img")!);
	view.unmount();
	expect(vi.getTimerCount()).toBe(0);
});

it("honors long duration, captures settings when ready and never restarts on config-only edits",async()=>{
 const view=render(ui(img("long"),vi.fn(),{effect:"left",duration:4}));
 const image=view.container.querySelector("img")!;
 view.rerender(ui(img("long"),vi.fn(),{effect:"right",duration:10}));
 expect(view.container.querySelector("img")).toBe(image);
 await load(image);expect(image.parentElement!.dataset.backgroundEffect).toBe("right");
 expect(image.parentElement!.style.getPropertyValue("--nz-background-duration")).toBe("10s");
 act(()=>vi.advanceTimersByTime(1500));expect(phase(image)).toBe("revealing");
 view.rerender(ui(img("long"),vi.fn(),{effect:"none",duration:0}));
 expect(phase(image)).toBe("revealing");
 act(()=>vi.advanceTimersByTime(8800));expect(phase(image)).toBe("visible");
 expect(view.container.querySelector("img")).toBe(image);
});
it.each([{effect:"none" as const,duration:5},{effect:"fade" as const,duration:0}])("waits for readiness even without animation: %s",async settings=>{
 const view=render(ui(img("old")));const old=view.container.querySelector("img")!;await load(old);
 act(()=>vi.advanceTimersByTime(1500));
 view.rerender(ui(img("instant"),vi.fn(),settings));const next=view.container.querySelectorAll("img")[1];
 expect(phase(next)).toBe("loading");expect(old.isConnected).toBe(true);
 await load(next);expect(phase(next)).toBe("visible");expect(old.isConnected).toBe(false);
});
