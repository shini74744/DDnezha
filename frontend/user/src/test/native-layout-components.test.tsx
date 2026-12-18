import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import { AppearanceProvider } from "@appearance/site/context";
import { defaults } from "@appearance/site/config";
import {
	NativeDesktopSponsor,
	NativeMobileSponsor,
} from "@appearance/site/native-sponsor";
import {
	NativeClockPart,
	NativeCounter,
	NativeQuote,
	NativeSideImage,
} from "@appearance/site/native-layout-widgets";
import {
	NativeVisitorIP,
	parseVisitorBase,
	visitorText,
} from "@appearance/site/native-visitor-ip";
import { NativeParticleEffects } from "@appearance/site/native-particles";
import {
	NativeProtection,
	NativeFont,
	NativeAnalytics,
} from "@appearance/site/native-environment";
const originalResizeObserver = globalThis.ResizeObserver;
let width = 1366;
function config(keys: string[]) {
	const c = defaults();
	c.enabled = true;
	for (const [key, f] of Object.entries(c.features))
		f.enabled = keys.includes(key);
	return c;
}
beforeEach(() => {
	vi.useFakeTimers();
	width = 1366;
	vi.stubGlobal("innerWidth", width);
	vi.stubGlobal("scrollY", 0);
	vi.stubGlobal(
		"matchMedia",
		vi.fn((q: string) => ({
			matches: q.includes("min-width")
				? width >= Number(q.match(/\d+/)?.[0])
				: q.includes("max-width")
					? width <= Number(q.match(/\d+/)?.[0])
					: false,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		})),
	);
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Desktop");
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	globalThis.ResizeObserver = originalResizeObserver;
});
const advance = async (ms = 50) => {
	await act(async () => {
		await vi.advanceTimersByTimeAsync(ms);
	});
};
function mount(
	c: ReturnType<typeof defaults>,
	children: React.ReactNode,
	path = "/",
) {
	const tree = () => (
		<StrictMode>
			<MemoryRouter initialEntries={[path]}>
				<AppearanceProvider raw={JSON.stringify(c)}>
					{children}
				</AppearanceProvider>
			</MemoryRouter>
		</StrictMode>
	);
	const view = render(tree());
	return { ...view, refresh: () => view.rerender(tree()) };
}
describe("native layout and lifecycle", () => {
	it("sponsor belongs to its layout slot and removes timers on disable", async () => {
		const c = config(["sponsor"]);
		Object.assign(c.features.sponsor, {
			shrinkDuration: 100,
			stayDuration: 300,
			fadeDuration: 100,
		});
		const v = mount(
			c,
			<div data-testid="controls">
				<NativeDesktopSponsor />
			</div>,
		);
		const node = v.container.querySelector("#bmWrap")!;
		expect(node.closest("[data-native-sponsor-slot]")).not.toBeNull();
		expect(document.body.querySelector(":scope > #bmWrap")).toBeNull();
		await advance(150);
		await advance(350);
		await advance(150);
		expect(node).toHaveStyle({ display: "none" });
		c.features.sponsor.enabled = false;
		v.refresh();
		expect(v.container.querySelector("#bmWrap")).toBeNull();
		expect(vi.getTimerCount()).toBe(0);
	});
	it("fits synchronously when a late logo grows without waiting for React", () => {
		const observers: { notify: () => void; disconnect: ReturnType<typeof vi.fn> }[] = [];
		globalThis.ResizeObserver = class {
			disconnect = vi.fn();
			notify: () => void;
			constructor(callback: ResizeObserverCallback) {
				this.notify = () => callback([], this);
				observers.push(this);
			}
			observe() {}
			unobserve() {}
		};
		let slotWidth = 500, capsuleWidth = 300;
		vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
			return this.hasAttribute("data-native-sponsor-slot") ? slotWidth : 0;
		});
		vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
			return this.id === "bmWrap" ? capsuleWidth : 0;
		});
		vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(42);
		const v = mount(config(["sponsor"]), <NativeDesktopSponsor />);
		const node = v.container.querySelector<HTMLElement>("#bmWrap")!;
		const frame = node.parentElement!;
		expect(Number(frame.style.getPropertyValue("--bm-fit"))).toBeCloseTo(62 / 42);
		expect(Number(frame.style.getPropertyValue("--bm-motion-end"))).toBeCloseTo(42 / 62);
		act(() => {
			capsuleWidth = 900;
			observers[observers.length - 1]!.notify();
			// Assert inside act, before React is allowed to flush its state update.
			expect(Number(frame.style.getPropertyValue("--bm-fit"))).toBeCloseTo(476 / 900);
			expect(Number(frame.style.getPropertyValue("--bm-motion-end"))).toBeCloseTo(1 / 1.12);
		});
		act(() => { slotWidth = 60; observers[observers.length - 1]!.notify(); });
		expect(node).toHaveAttribute("aria-hidden", "true");
		expect(node).toHaveAttribute("inert");
		act(() => { slotWidth = 500; observers[observers.length - 1]!.notify(); });
		expect(node).toHaveAttribute("aria-hidden", "false");
		v.unmount();
		expect(observers.every(o => o.disconnect.mock.calls.length > 0)).toBe(true);
	});

	it("desktop homeOnly and detail layout slots never duplicate", () => {
		const c = config(["sponsor"]);
		const v = mount(
			c,
			<>
				<NativeDesktopSponsor />
				<NativeDesktopSponsor detail />
			</>,
			"/server/1",
		);
		expect(v.container.querySelector("#bmWrap")).toBeNull();
		c.features.sponsor.homeOnly = false;
		v.refresh();
		expect(v.container.querySelectorAll("#bmWrap")).toHaveLength(1);
		expect(
			v.container.querySelector(".nz-sponsor-detail #bmWrap"),
		).not.toBeNull();
	});
	it("mobile sponsor is owned by footer and needs no scroll positioning", () => {
		width = 390;
		const c = config(["sponsor"]);
		const v = mount(
			c,
			<footer>
				<NativeMobileSponsor />
			</footer>,
		);
		const node = v.container.querySelector("#bmWrap")!;
		expect(node.parentElement?.tagName).toBe("FOOTER");
		expect((node as HTMLElement).style.position).toBe("");
		fireEvent.scroll(window);
		expect(v.container.querySelector("#bmWrap")).toBe(node);
		c.features.sponsor.mobile = false;
		v.refresh();
		expect(v.container.querySelector("#bmWrap")).toBeNull();
	});
	it("desktop counter belongs to the header but stays in the screen corner and reacts to scroll", async () => {
		const c = config(["counter"]);
		const v = mount(
			c,
			<header>
				<NativeCounter />
			</header>,
		);
		const slot = v.container.querySelector("[data-native-counter]")!;
		expect(slot.parentElement?.tagName).toBe("HEADER");
		expect(slot).toHaveStyle({ opacity: 1, position: "fixed", top: "0px", right: "0px" });
		vi.stubGlobal("scrollY", 100);
		fireEvent.scroll(window);
		await advance();
		expect(slot).toHaveStyle({ opacity: 0 });
		c.enabled = false;
		v.refresh();
		expect(v.container.querySelector("[data-native-counter]")).toBeNull();
		expect(vi.getTimerCount()).toBe(0);
	});
	it("clock colors the supplied time and restores inherited color without scanning DOM", () => {
		const c = config(["clock"]);
		c.features.clock.hourStartColor = "#000000";
		c.features.clock.hourEndColor = "#ffffff";
		const v = mount(
			c,
			<NativeClockPart unit="hour" value={23}>
				23
			</NativeClockPart>,
		);
		expect(v.getByText("23")).toHaveStyle({ color: "rgb(255, 255, 255)" });
		c.enabled = false;
		v.refresh();
		expect(v.getByText("23").style.color).toBe("");
	});
	it("quote aborts pending requests and removes color timers", async () => {
		let signal: AbortSignal | undefined;
		vi.stubGlobal(
			"fetch",
			vi.fn((_url, options) => {
				signal = options.signal;
				return new Promise((_resolve, reject) =>
					signal!.addEventListener("abort", () => reject(Error("abort"))),
				);
			}),
		);
		const c = config(["quote"]),
			v = mount(c, <NativeQuote />);
		await advance();
		expect(v.container.querySelector("#message")).not.toBeNull();
		c.enabled = false;
		v.refresh();
		await advance();
		expect(signal?.aborted).toBe(true);
		expect(v.container.querySelector("#message")).toBeNull();
		expect(vi.getTimerCount()).toBe(0);
	});
	it("quote never requests on mobile", async () => {
		width = 390;
		const fetcher = vi.fn();
		vi.stubGlobal("fetch", fetcher);
		mount(config(["quote"]), <NativeQuote />);
		await advance();
		expect(fetcher).not.toHaveBeenCalled();
	});
	it("native particles are bounded, click-through and cleared on unmount", async () => {
		const c = config(["heart", "fragments", "stars"]),
			v = mount(c, <NativeParticleEffects />);
		for (let i = 0; i < 100; i++)
			fireEvent.click(document, { clientX: 20, clientY: 30 });
		await advance();
		expect(
			v.container.querySelectorAll("[data-native-particles] > span").length,
		).toBeLessThanOrEqual(240);
		expect(v.container.querySelector(".heart")).not.toBeNull();
		expect(document.body.querySelector(":scope > .heart")).toBeNull();
		await advance(2300);
		expect(
			v.container.querySelectorAll("[data-native-particles] > span"),
		).toHaveLength(0);
		v.unmount();
		expect(vi.getTimerCount()).toBe(0);
		fireEvent.click(document);
		expect(document.querySelector(".heart")).toBeNull();
	});
	it("releases touch focus before the rocket hides without changing keyboard or context clicks", async () => {
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
		vi.stubGlobal("scrollY", 950);
		const focused: boolean[] = [];
		const scroll = vi.fn(() => { focused.push(document.activeElement === button); });
		vi.stubGlobal("scrollTo", scroll);
		const v = mount(config(["fragments"]), <NativeParticleEffects />);
		await advance();
		const button = v.getByRole("button", { name: "返回顶部" });
		button.focus();
		expect(button).toHaveFocus();
		fireEvent.click(button, { detail: 1 });
		expect(focused).toEqual([false]);
		expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
		button.focus();
		fireEvent.click(button, { detail: 0 });
		expect(focused).toEqual([false, true]);
		expect(fireEvent.contextMenu(button, { button: 2 })).toBe(true);
		expect(scroll).toHaveBeenCalledTimes(2);
		vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("pointer: fine") }));
		expect(fireEvent.contextMenu(button, { button: 2 })).toBe(false);
		expect(scroll).toHaveBeenLastCalledWith({ top: document.documentElement.scrollHeight, behavior: "instant" });
	});
	it("reuses finished fragments and stars at the new position and stops idle timers", async () => {
		const c = config(["fragments", "stars"]);
		c.features.fragments.count = 2;
		const v = mount(c, <NativeParticleEffects />);
		const host = v.container.querySelector("[data-native-particles]")!;
		await advance(); // Allow the back-to-top button's initial scroll check.
		expect(vi.getTimerCount()).toBe(0);
		const burst = async (clientX: number) => {
			fireEvent.mouseMove(document, { clientX, clientY: 50 });
			fireEvent.click(document, { clientX, clientY: 90 });
			await advance();
			expect(host.children).toHaveLength(3);
			return Array.from(host.querySelectorAll<HTMLElement>("span"));
		};
		const first = await burst(20);
		expect(first.map((el) => el.className)).toEqual(["nz-cursor-star", "fragment", "fragment"]);
		for (const node of first) fireEvent.animationEnd(node);
		expect(host.children).toHaveLength(0);
		expect(vi.getTimerCount()).toBe(0);
		const second = await burst(240);
		expect(second[0]).toBe(first[0]);
		expect(second[1]).toBe(first[2]);
		expect(second.map((el) => el.style.left)).toEqual(["250px", "240px", "240px"]);
		// The fallback also clears effects if the browser cancels their animations.
		await advance(2600);
		expect(host.children).toHaveLength(0);
		expect(vi.getTimerCount()).toBe(0);
		fireEvent.click(document);
		v.unmount();
		expect(vi.getTimerCount()).toBe(0);
	});
	it("keeps touch click fragments without generating a mouse trail", async () => {
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
		const c = config(["fragments", "stars"]);
		const v = mount(c, <NativeParticleEffects />);
		fireEvent.mouseMove(document, { clientX: 12, clientY: 25 });
		fireEvent.click(document, { clientX: 12, clientY: 25 });
		await advance();
		expect(v.container.querySelector(".nz-cursor-star")).toBeNull();
		expect(v.container.querySelectorAll(".fragment")).toHaveLength(c.features.fragments.count);
	});
 it("applies particle parameters, throttles stars and clears changed effects", async()=>{
  const c=config(["heart","stars"]);
  Object.assign(c.features.heart,{size:24,duration:500,distance:90,randomColor:false,fixedColor:"#123456"});
  Object.assign(c.features.stars,{size:32,interval:100,palette:["#abcdef"],duration:500,spread:0,distance:60});
  const v=mount(c,<NativeParticleEffects/>);
  fireEvent.click(document,{clientX:100,clientY:100});
  for(let i=0;i<100;i++)fireEvent.mouseMove(document,{clientX:100+i,clientY:100});
  await advance();
  const h=v.container.querySelector(".heart") as HTMLElement;
  expect(h.style.getPropertyValue("--heart-size")).toBe("24px");
  expect(h.style.getPropertyValue("--heart-duration")).toBe("500ms");
  expect(h.style.backgroundColor).toBe("rgb(18, 52, 86)");
  expect(v.container.querySelectorAll(".nz-cursor-star")).toHaveLength(1);
  const star=v.container.querySelector(".nz-cursor-star") as HTMLElement;
  expect(star.style.getPropertyValue("--star-size")).toBe("32px");
  expect(star.style.color).toBe("rgb(171, 205, 239)");
  await advance(101);fireEvent.mouseMove(document,{clientX:120,clientY:130});await advance();
  expect(v.container.querySelectorAll(".nz-cursor-star")).toHaveLength(2);
  c.features.stars.size=20;v.refresh();await advance();
  expect(v.container.querySelectorAll("[data-native-particles]>span")).toHaveLength(0);
  v.unmount();expect(vi.getTimerCount()).toBe(0);
 });
 it("uses the selected custom font and retains it when the list order changes",()=>{
  const c=config(["font"]);
  c.features.font.items.push({id:"qa",name:"QA",family:"Example",source:"file",url:"https://example.test/font.woff2",format:"woff2",builtin:""});
  c.features.font.activeId="qa";
  const v=mount(c,<NativeFont/>);
  expect(v.container.textContent).toContain('NZCustom-qa');
  c.features.font.items.reverse();v.refresh();
  expect(v.container.textContent).toContain('https://example.test/font.woff2');
 });

	it.each([
		390, 1366,
	])("snow honors count on %i and cleans up", async (viewport) => {
		width = viewport;
		const c = config(["snow"]);
		Object.assign(c.features.snow, { interval: 100, count: 4, mobileCount: 2 });
		const v = mount(c, <NativeParticleEffects />);
		await advance(700);
		expect(v.container.querySelectorAll(".snowflake")).toHaveLength(
			width === 390 ? 2 : 4,
		);
		v.unmount();
		expect(vi.getTimerCount()).toBe(0);
	});
	it("gives classic flakes depth without changing their cadence or adding snow caps", async () => {
		const c = config(["snow"]);
		Object.assign(c.features.snow, { count: 3, interval: 200, desktopAccumulation: false });
		const v = mount(c, <NativeParticleEffects />);
		vi.spyOn(Math, "random").mockReturnValue(0.5);
		const layer = v.container.querySelector('[data-native-snow="classic"]')!;
		await advance(199);
		expect(layer.children).toHaveLength(0);
		await advance(1);
		expect(layer.children).toHaveLength(1);
		await advance(500);
		const flakes = Array.from(layer.querySelectorAll<HTMLElement>(".snowflake"));
		expect(flakes).toHaveLength(3);
		const read = (el: HTMLElement, key: string) => parseFloat(el.style.getPropertyValue("--snow-" + key));
		flakes.sort((a, b) => read(a, "scale") - read(b, "scale"));
		for (const [far, near] of [[flakes[0], flakes[1]], [flakes[1], flakes[2]]]) {
			expect(read(far, "scale")).toBeLessThan(read(near, "scale"));
			expect(read(far, "alpha")).toBeLessThan(read(near, "alpha"));
			expect(read(far, "time")).toBeGreaterThan(read(near, "time"));
			expect(read(far, "wind")).toBeLessThan(read(near, "wind"));
		}
		expect(v.container.querySelector("[data-snow-cap]")).toBeNull();
		expect(vi.getTimerCount()).toBe(0);
	});
	it("keeps classic flakes above 768px until the desktop snow style changes", async () => {
		width = 769;
		const match = window.matchMedia;
		vi.stubGlobal("matchMedia", (q: string) => ({
			...match(q),
			matches: q.includes("pointer: fine") || match(q).matches,
		}));
		const c = config(["snow"]);
		Object.assign(c.features.snow, { interval: 100, count: 4, mobileCount: 2 });
		const v = mount(c, <NativeParticleEffects />);
		await advance(450);
		expect(v.container.querySelector('[data-native-snow="classic"]')?.textContent).toMatch(/^[✼✽❄]{4}$/u);
		expect(v.container.querySelector("[data-snow-cap]")).toBeNull();
		c.features.snow.desktopAccumulation = true;
		v.refresh();
		const layer = v.container.querySelector('[data-native-snow="weather"]')!;
		expect(layer).toBeInTheDocument();
		expect(layer.children).toHaveLength(4);
		expect(layer.firstElementChild).toHaveStyle({ animationDelay: "100ms" });
		c.features.snow.interval = 500;
		v.refresh();
		expect(layer.firstElementChild).toHaveStyle({ animationDelay: "500ms" });
		v.unmount();
		expect(vi.getTimerCount()).toBe(0);
	});
	it("supports classic mobile snow at 768px independently of the desktop style", async () => {
		width = 768;
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
		const c = config(["snow"]);
		Object.assign(c.features.snow, { interval: 100, count: 4, mobileCount: 2,
			desktopAccumulation: true, mobileAccumulation: false });
		const v = mount(c, <NativeParticleEffects />);
		await advance(300);
		expect(v.container.querySelector('[data-native-snow="classic"]')?.textContent).toHaveLength(2);
		c.features.snow.mobileAccumulation = true;
		v.refresh();
		expect(v.container.querySelector('[data-native-snow="weather"]')?.children).toHaveLength(2);
		expect(vi.getTimerCount()).toBe(0);
	});
	it.each([768, 769, 820, 1024])("uses only the viewport width on an iPad with a trackpad at %i", (viewport) => {
		width = viewport;
		const match = window.matchMedia;
		vi.stubGlobal("matchMedia", (q: string) => ({
			...match(q),
			matches: q.includes("pointer: fine") || match(q).matches,
		}));
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
		Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
		try {
			const v = mount(config(["snow"]), <NativeParticleEffects />);
			expect(v.container.querySelector("[data-native-snow]")).toHaveAttribute("data-native-snow", viewport <= 768 ? "weather" : "classic");
		} finally {
			Reflect.deleteProperty(navigator, "maxTouchPoints");
		}
	});
	it.each([390, 1366])("keeps the old snow preference airborne without tracking cards at %ipx", async (viewport) => {
		width = viewport;
		const c = config(["snow"]);
		Object.assign(c.features.snow, { desktopAccumulation: true, mobileAccumulation: true, interval: 100 });
		const frame = vi.spyOn(window, "requestAnimationFrame");
		const v = mount(c, <>
			<div className="server-overview"><div data-ui-card /></div>
			<NativeParticleEffects />
		</>);
		await advance(3000);
		expect(v.container.querySelector('[data-native-snow="weather"] .snowflake')).toBeInTheDocument();
		expect(v.container.querySelector("[data-snow-cap], [data-landed]")).toBeNull();
		expect(frame).not.toHaveBeenCalled();
	});
	it.each(["iPhone", "Desktop"])("keeps touch snow on CSS and cancels partial desktop animations on %s", (agent) => {
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
		const c = config(["snow"]);
		Object.assign(c.features.snow, { count: 1, desktopAccumulation: true });
		const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
		const cancel = vi.fn();
		let partial = false;
		const animate = vi.fn(() => {
			partial = !partial;
			if (!partial) throw new Error("Unsupported motion track");
			return { cancel };
		});
		vi.stubGlobal("CSS", { ...window.CSS, supports: () => true });
		Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
		try {
			const v = mount(c, <NativeParticleEffects />);
			const flake = v.container.querySelector<HTMLElement>(".snowflake")!;
			expect(flake.style.animationName).toBe("");
			if (agent === "iPhone") expect(animate).not.toHaveBeenCalled();
			else expect(cancel).toHaveBeenCalled();
			expect(animate.mock.calls.length).toBe(cancel.mock.calls.length * 2);
			v.unmount();
		} finally {
			if (original) Object.defineProperty(HTMLElement.prototype, "animate", original);
			else Reflect.deleteProperty(HTMLElement.prototype, "animate");
		}
	});
	it.each([true, false])("pauses and resumes snow without replacing the flakes (weather=%s)", async (weather) => {
		const c = config(["snow"]);
		Object.assign(c.features.snow, { count: 2, interval: 100, desktopAccumulation: weather });
		const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
		const v = mount(c, <NativeParticleEffects />);
		await advance(300);
		const layer = v.container.querySelector("[data-native-snow]")!;
		const flake = layer.firstElementChild;
		expect(flake).not.toBeNull();
		for (const paused of [true, false, true, false]) {
			hidden.mockReturnValue(paused);
			fireEvent(document, new Event("visibilitychange"));
			expect(layer.hasAttribute("data-paused")).toBe(paused);
			expect(layer.firstElementChild).toBe(flake);
			expect(layer.children).toHaveLength(2);
		}
		expect(vi.getTimerCount()).toBe(0);
	});
	it("staggers real snow particles without a React timer and pauses hidden tabs", () => {
		const c = config(["snow"]);
		Object.assign(c.features.snow, { interval: 350, count: 3, desktopAccumulation: true });
		const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
		const v = mount(c, <NativeParticleEffects />);
		const layer = v.container.querySelector("[data-native-snow]")!;
		const flakes = Array.from(layer.querySelectorAll<HTMLElement>(".snowflake"));
		expect(flakes.map((flake) => flake.style.animationDelay)).toEqual([
			"350ms",
			"700ms",
			"1050ms",
		]);
		expect(layer).toHaveAttribute("aria-hidden", "true");
		expect(layer.textContent).toBe("");
		expect((layer as HTMLElement).style.getPropertyValue("--snow-delay")).toBe("350ms");
		for (const flake of flakes) {
			expect(flake.style.getPropertyValue("--snow-cell")).toMatch(
				/^(0|20|40|60|80|100)%$/,
			);
			const scale = Number(flake.style.getPropertyValue("--snow-scale"));
			expect(scale).toBeGreaterThanOrEqual(5 / 48);
			expect(scale).toBeLessThanOrEqual(25 / 48);
		}
		expect(vi.getTimerCount()).toBe(0);
		const positions = flakes.map((flake) => flake.style.left);
		hidden.mockReturnValue(true);
		fireEvent(document, new Event("visibilitychange"));
		expect(layer).toHaveAttribute("data-paused");
		hidden.mockReturnValue(false);
		fireEvent(document, new Event("visibilitychange"));
		expect(layer).not.toHaveAttribute("data-paused");
		c.features.snow.count = 4;
		v.refresh();
		expect(layer.children).toHaveLength(4);
		expect(flakes.map((flake) => flake.style.left)).toEqual(positions);
		expect(layer.firstElementChild).toBe(flakes[0]);
		c.features.snow.enabled = false;
		v.refresh();
		expect(v.container.querySelector("[data-native-snow]")).toBeNull();
		expect(vi.getTimerCount()).toBe(0);
	});
	it("side image supports keyboard movement inside viewport", () => {
		const v = mount(config(["sideImage"]), <NativeSideImage />);
		const node = v.getByRole("button");
		expect(node).toHaveStyle({ left: "50px" });
		fireEvent.keyDown(node, { key: "ArrowRight" });
		expect(node).toHaveStyle({ left: "60px" });
	});
	it("protection leaves inputs editable and removes listeners on disable", () => {
		const c = config(["protection"]);
		const v = mount(
			c,
			<>
				<NativeProtection />
				<input />
				<p>content</p>
			</>,
		);
		expect(fireEvent.contextMenu(v.getByText("content"))).toBe(false);
		expect(fireEvent.contextMenu(v.getByRole("textbox"))).toBe(true);
		c.enabled = false;
		v.refresh();
		expect(fireEvent.contextMenu(v.getByText("content"))).toBe(true);
		expect(v.container.querySelector("[data-native-protection]")).toBeNull();
	});
	it("font and analytics disable without retaining their nodes", () => {
		const c = config(["font", "analytics"]);
		c.features.analytics.measurementId = "G-TEST123";
		const v = mount(
			c,
			<>
				<NativeFont />
				<NativeAnalytics />
			</>,
		);
		expect(document.querySelector("#nz-google-analytics")).not.toBeNull();
		expect(document.querySelector("[data-native-font]")).not.toBeNull();
		c.enabled = false;
		v.refresh();
		expect(
			document.querySelector("#nz-google-analytics,[data-native-font]"),
		).toBeNull();
		expect((window as any)["ga-disable-G-TEST123"]).toBe(true);
	});
});
const full = {
	ip: "203.0.113.9",
	country: "Japan",
	city: "Tokyo",
	asn: "AS64500",
	org: "AS64500 Example Net",
};
function ipConfig() {
	const c = config(["visitorIP"]);
	Object.assign(c.features.visitorIP, {
		ipApiUrls: ["https://ip.test/json"],
		fallbackUrl: "https://fallback.test/json",
		queryTimeout: 500,
		fallbackTimeout: 600,
		checkTimeout: 700,
		switchTimeout: 800,
		checkNodes: [
			{ name: "First", url: "https://one.test/ping" },
			{ name: "Second", url: "https://two.test/ping" },
		],
	});
	return c;
}
describe("native visitor information", () => {
	it("uses configured endpoints and cycles only one probe on click", async () => {
		const requests: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url) => {
				requests.push(url);
				return new Response(
					url.includes("/json") ? JSON.stringify(full) : null,
				);
			}),
		);
		// No StrictMode here: verify one mounted feature's request budget.
		const c = ipConfig(),
			v = render(
				<AppearanceProvider raw={JSON.stringify(c)}>
					<NativeVisitorIP />
				</AppearanceProvider>,
			);
		await advance();
		expect(requests).toEqual([
			"https://ip.test/json",
			"https://one.test/ping",
			"https://two.test/ping",
		]);
		expect(v.container.querySelector("#ip-base")?.textContent).toBe(
			"203.0.113.9 ｜ Japan · Tokyo ｜ AS64500 Example Net",
		);
		const latency = v.getByRole("button", { name: "点击切换延迟检测点" });
		fireEvent.click(latency);
		await advance();
		expect(requests[requests.length - 1]).toBe("https://two.test/ping");
		expect(latency).toHaveTextContent("Second");
	});
	it("fills missing metadata through configured fallback", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async (url) =>
					new Response(
						JSON.stringify(url.includes("fallback") ? full : { ip: full.ip }),
					),
			),
		);
		const c = ipConfig();
		c.features.visitorIP.networkEnabled = false;
		const v = mount(c, <NativeVisitorIP />);
		await advance();
		expect(v.container.querySelector("#ip-base")).toHaveTextContent(
			"AS64500 Example Net",
		);
	});
	it("mobile only fetches IP and region, with no network probes", async () => {
		width = 390;
		const fetcher = vi.fn(async () => new Response(JSON.stringify(full)));
		vi.stubGlobal("fetch", fetcher);
		const c = ipConfig();
		const v = render(
			<AppearanceProvider raw={JSON.stringify(c)}>
				<NativeVisitorIP />
			</AppearanceProvider>,
		);
		await advance();
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(v.queryByRole("button")).toBeNull();
		expect(v.container.querySelector("#ip-base")).toHaveTextContent(
			"203.0.113.9 ｜ Japan · Tokyo",
		);
	});
	it("timeout and disabling abort pending requests without resurrecting a bar", async () => {
		const signals: AbortSignal[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(
				(_url, options) =>
					new Promise((_resolve, reject) => {
						signals.push(options.signal);
						options.signal.addEventListener("abort", () =>
							reject(Error("abort")),
						);
					}),
			),
		);
		const c = ipConfig(),
			v = mount(c, <NativeVisitorIP />);
		await advance(650);
		expect(v.container.querySelector("#ip-base")).toHaveTextContent(
			"无法获取IP信息",
		);
		expect(signals.every((s) => s.aborted)).toBe(true);
		c.enabled = false;
		v.refresh();
		await advance();
		expect(v.container.querySelector("#ip-bar")).toBeNull();
		expect(vi.getTimerCount()).toBe(0);
	});
	it("rejects malformed cached data and respects zero cache duration", async () => {
		const c = ipConfig();
		c.features.visitorIP.networkEnabled = false;
		c.features.visitorIP.cacheDuration = 0;
		localStorage.setItem(
			"nezha_ip_bar_cache_v6",
			JSON.stringify({
				ts: Date.now(),
				source: JSON.stringify([
					c.features.visitorIP.ipApiUrls,
					c.features.visitorIP.fallbackUrl,
				]),
				base: { ip: "bad" },
			}),
		);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify(full))),
		);
		const v = mount(c, <NativeVisitorIP />);
		await advance();
		expect(v.container.querySelector("#ip-base")).toHaveTextContent(full.ip);
		expect(localStorage.getItem("nezha_ip_bar_cache_v6")).toContain("bad");
	});
	it("display flags do not leak suppressed ASN through organization", () => {
		const c = ipConfig();
		Object.assign(c.features.visitorIP, { showASN: false, showRegion: false });
		expect(
			visitorText(parseVisitorBase(full), c.features.visitorIP, true),
		).toBe("203.0.113.9 ｜ Example Net");
	});
});
