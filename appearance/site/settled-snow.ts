// Use actual layout rows, never the first card currently in the viewport.
// In the paper theme the whole overview shares a single upper edge.
export function snowRows(overview: HTMLElement, resources: HTMLElement | null) {
	const row = new Map<HTMLElement, number>();
	let level = 0;
	for (const grid of [overview, resources]) {
		if (!grid || level === 2) break;
		if (grid === overview && document.documentElement.dataset.themeVariant === "paper") {
			row.set(grid, 1);
			level++;
			continue;
		}
		const cards = Array.from(grid.querySelectorAll<HTMLElement>(":scope > [data-ui-card]"))
			.filter((card) => card.offsetWidth > 0);
		const tops = [...new Set(cards.map((card) => card.offsetTop))].sort((a, b) => a - b);
		for (const top of tops) {
			for (const card of cards) {
				if (card.offsetTop === top) row.set(card, level === 0 ? 1 : 0.6);
			}
			if (++level === 2) break;
		}
	}
	return row;
}

const baseline = 10;
const maxCorner = 24;
const stripHeight = baseline + maxCorner + 2;

export function deposit(depth: Float32Array, x: number, radius: number, amount: number) {
	const end = Math.min(depth.length, Math.ceil(x + radius));
	for (let i = Math.max(0, Math.floor(x - radius)); i < end; i++) {
		const d = (i - x) / radius;
		if (Math.abs(d) >= 1) continue;
		// Loose crystals spread around the impact. A saturated drift sheds
		// new powder, while hollows keep filling in.
		const ridge = (1 - d * d) ** 2;
		const room = Math.max(0, 1 - depth[i] / 8);
		depth[i] += Math.min(8 - depth[i], amount * ridge * room);
	}
}

class Drift {
	readonly canvas = document.createElement("canvas");
	private readonly ctx = this.canvas.getContext("2d");
	private readonly seed = Math.random() * 1000;
	private relief = new Float32Array(0);
	private grains = Math.random();
	private depth = new Float32Array(0);
	private radius = 0;
	private drop = new Float32Array(0);
	private exposure = 1;
	private dirty = false;

	private readonly card: HTMLElement;

	constructor(card: HTMLElement) {
		this.card = card;
		this.canvas.setAttribute("data-snow-cap", "");
		this.canvas.setAttribute("aria-hidden", "true");
	}

	setExposure(value: number) {
		if (value === this.exposure) return;
		this.exposure = value;
		this.dirty = true;
	}

	resize(width: number) {
		const size = Math.round(width);
		if (size === this.depth.length || size < 1) return;
		const old = this.depth;
		this.depth = new Float32Array(size);
		if (old.length) {
			for (let i = 0; i < size; i++)
				this.depth[i] = old[Math.floor((i * old.length) / size)];
		}
		const radius = parseFloat(getComputedStyle(this.card).borderTopLeftRadius) || 0;
		this.radius = Math.min(size / 4, maxCorner, radius);
		this.drop = new Float32Array(size);
		this.relief = new Float32Array(size);
		for (let i = 0; i < size; i++) {
			// Follow the rounded shoulder. Progressively less powder sticks
			// as the surface slopes away from horizontal.
			const side = Math.min(i, size - 1 - i);
			const dx = Math.max(0, this.radius - side);
			const dy = Math.sqrt(this.radius ** 2 - dx ** 2);
			this.drop[i] = this.radius - dy;
			const taper = this.radius > 0 ? dy / this.radius : Math.min(1, side / 4);
			const u = i + this.seed;
			const shape = 0.76 + 0.11 * Math.sin(u / 23) + 0.07 * Math.cos(u / 7)
				+ 0.035 * Math.sin(u * 0.48) + 0.025 * Math.sin(u * 2.17);
			this.relief[i] = taper * shape;
		}
		this.dirty = true;
	}

	height(x: number) {
		if (x < 0 || x >= this.depth.length) return null;
		const i = Math.floor(x);
		return this.depth[i] * this.relief[i] * this.exposure - this.drop[i];
	}

	land(x: number, size: number) {
		deposit(this.depth, x, 2 + size * 0.42, 0.85 + size * 0.14);
		this.dirty = true;
	}

	update(seconds: number, powder: number) {
		const w = this.depth.length;
		// The distant snow is two tiled textures. Integrate its flux locally
		// instead of tracking hundreds of subpixel grains in the DOM.
		this.grains += seconds * powder * w * 0.032;
		while (this.grains >= 1) {
			this.grains--;
			const x = Math.random() * w;
			deposit(this.depth, x, 1.3 + Math.random() * 4.1, 0.45 + Math.random() * 1.15);
			this.dirty = true;
		}
		const ctx = this.ctx;
		if (!this.dirty || !ctx || !w) return;
		this.dirty = false;
		if (this.canvas.width !== w * 2 || this.canvas.height !== stripHeight * 2) {
			this.canvas.width = w * 2;
			this.canvas.height = stripHeight * 2;
			ctx.scale(2, 2);
		}
		ctx.clearRect(0, 0, w, stripHeight);
		const snow = ctx.createLinearGradient(0, baseline - 3, 0, baseline + 1);
		snow.addColorStop(0, "#ffffff");
		snow.addColorStop(0.67, "#f1f8ff");
		snow.addColorStop(1, "rgba(219,234,249,.86)");
		ctx.fillStyle = snow;
		ctx.beginPath();
		ctx.moveTo(0, baseline + this.drop[0]);
		for (let x = 0; x < w; x++) {
			const depth = this.depth[x] * this.relief[x] * this.exposure;
			const offset = depth * (this.drop[x] / (this.radius || 1)) * 0.8;
			ctx.lineTo(x + (x < w / 2 ? -offset : offset), baseline + this.drop[x] - depth);
		}
		const corner = Math.min(w - 1, Math.ceil(this.radius));
		for (let x = w - 1; x >= w - 1 - corner; x--) ctx.lineTo(x, baseline + this.drop[x]);
		for (let x = corner; x >= 0; x--) ctx.lineTo(x, baseline + this.drop[x]);
		ctx.closePath();
		ctx.fill();
		if (!this.canvas.isConnected) this.card.append(this.canvas);
	}
}

export function collectSnow(layer: HTMLElement) {
	if (typeof IntersectionObserver === "undefined" || typeof ResizeObserver === "undefined"
		|| !window.CSS?.supports?.("selector(:has(*))")) return;
	const all = new Map<HTMLElement, number>();
	const visible = new Map<HTMLElement, Drift>();
	// Keep the few bitmaps attached when they leave the viewport. Clearing
	// them here leaves an empty frame on a fast reverse scroll.
	const drifts = new WeakMap<HTMLElement, Drift>();
	const flakes = Array.from(layer.querySelectorAll<HTMLElement>(".snowflake"), (node) => ({
		node,
		size: Number(node.style.getPropertyValue("--snow-scale")) * 48,
		lastY: Infinity,
		next: 0,
		duration: parseFloat(node.style.getPropertyValue("--snow-time")) * 1000,
	}));
	let frame = 0;
	let previous = 0;
	let running = true;
	const powder = Number(layer.style.getPropertyValue("--snow-veil"));
	const delay = parseFloat(layer.style.getPropertyValue("--snow-delay"));
	let elapsed = 0;
	let quietUntil = 0;
	let edgeTop = NaN;

	function scrolling() {
		if (!frame) return;
		// Freeze deposits while scrolling.
		quietUntil = performance.now() + 150;
		edgeTop = NaN;
	}

	function readEdges() {
		const edges: { drift: Drift; left: number; top: number }[] = [];
		for (const [card, drift] of visible) {
			const rect = card.getBoundingClientRect();
			if (rect.top < 0 || rect.top > window.innerHeight || !rect.width) continue;
			if (card.closest("[data-parked-home]")) continue;
			drift.resize(rect.width);
			edges.push({ drift, left: rect.left, top: rect.top });
		}
		return edges;
	}

	function tick(now: number) {
		frame = requestAnimationFrame(tick);
		if (now < quietUntil || now - previous < 32) return;
		const dt = Math.min(0.08, (now - previous) / 1000);
		previous = now;
		if (layer.hasAttribute("data-paused") || document.hidden) return;
		elapsed += dt * 1000;
		if (elapsed < delay) return;
		const edges = readEdges();
		if (!edges.length) return;
		edges.sort((a, b) => a.top - b.top);
		const distance = window.innerHeight + 96;
		if (edgeTop !== edges[0].top) {
			edgeTop = edges[0].top;
			for (const flake of flakes) {
				flake.lastY = Infinity;
				flake.next = 0;
			}
		}
		const landed: HTMLElement[] = [];
		for (const flake of flakes) {
			if (now < flake.next || flake.node.hasAttribute("data-landed")) continue;
			const rect = flake.node.getBoundingClientRect();
			const x = rect.left + rect.width * 0.5;
			const y = rect.top + rect.height * 0.5 + flake.size * 0.22;
			// The vertical fall is linear. Sample frequently only close to
			// the rim, leaving headroom for sway and mobile viewport changes.
			const next = edges.find((edge) => edge.top + maxCorner + 20 >= y);
			const lead = next ? (next.top - y - 32) * flake.duration / distance : 0;
			flake.next = now + (next ? Math.min(800, Math.max(0, lead * 0.65)) : 500);
			const from = flake.lastY;
			flake.lastY = y;
			if (from >= y || y - from > 50) continue;
			for (const edge of edges) {
				if (edge.top > y + 8) break;
				if (edge.top + maxCorner < from) continue;
				const local = x - edge.left;
				const height = edge.drift.height(local);
				if (height === null || from > edge.top - height || y < edge.top - height) continue;
				// Foreground flakes pass in front of the cards.
				if (Math.random() < 0.36) continue;
				edge.drift.land(local, flake.size);
				landed.push(flake.node);
				break;
			}
		}
		for (const node of landed) node.setAttribute("data-landed", "");
		for (const { drift } of edges) drift.update(dt, powder);
	}

	function restart(event: AnimationEvent) {
		if (event.animationName !== "nz-snow-fall" || !(event.target instanceof HTMLElement)) return;
		event.target.removeAttribute("data-landed");
		const flake = flakes.find((item) => item.node === event.target);
		if (flake) {
			flake.next = 0;
			flake.lastY = Infinity;
		}
	}
	function schedule() {
		const active = visible.size > 0;
		if (active && !frame) {
			previous = performance.now();
			edgeTop = NaN;
			frame = requestAnimationFrame(tick);
		} else if (!active && frame) {
			cancelAnimationFrame(frame);
			frame = 0;
		}
	}

	const observer = new IntersectionObserver((entries) => {
		if (!running) return;
		for (const entry of entries) {
			const card = entry.target as HTMLElement;
			if (entry.isIntersecting && all.has(card)) {
				const drift = drifts.get(card) ?? new Drift(card);
				drift.setExposure(all.get(card)!);
				drifts.set(card, drift);
				visible.set(card, drift);
			} else {
				visible.delete(card);
			}
		}
		schedule();
	});

	let grid: HTMLElement | null = null;
	let resources: HTMLElement | null = null;
	const resize = new ResizeObserver(discover);
	function discover() {
		const current = document.querySelector<HTMLElement>(".server-overview");
		const stats = document.querySelector<HTMLElement>("[data-resource-overview]");
		if (grid !== current || resources !== stats) {
			resize.disconnect();
			grid = current;
			resources = stats;
			if (grid) resize.observe(grid);
			if (resources) resize.observe(resources);
		}
		const row = grid ? snowRows(grid, resources) : new Map<HTMLElement, number>();
		for (const card of all.keys()) {
			if (row.has(card)) continue;
			observer.unobserve(card);
			all.delete(card);
			visible.delete(card);
			drifts.get(card)?.canvas.remove();
			drifts.delete(card);
		}
		schedule();
		for (const [card, exposure] of row) {
			const known = all.has(card);
			all.set(card, exposure);
			if (known) drifts.get(card)?.setExposure(exposure);
			else observer.observe(card);
		}
	}
	// Ignore text and rate changes from websocket updates.
	const changed = (nodes: NodeList) => {
		for (const node of nodes) {
			if (!(node instanceof HTMLElement) || node instanceof HTMLCanvasElement) continue;
			const selector = ".server-overview, [data-resource-overview]";
			if (node.matches(selector) || node.querySelector(selector)) return true;
		}
		return false;
	};
	const changes = new MutationObserver((records) => {
		for (const record of records) {
			if (record.type === "attributes" || record.target === grid || record.target === resources ||
				(grid && !grid.isConnected) || (resources && !resources.isConnected) ||
				((!grid || !resources) && changed(record.addedNodes))) {
				discover();
				break;
			}
		}
	});
	discover();
	changes.observe(document.body, { childList: true, subtree: true });
	changes.observe(document.documentElement, { attributeFilter: ["data-theme-variant"] });
	window.addEventListener("scroll", scrolling, { passive: true });
	layer.addEventListener("animationiteration", restart);
	return () => {
		running = false;
		cancelAnimationFrame(frame);
		changes.disconnect();
		resize.disconnect();
		observer.disconnect();
		window.removeEventListener("scroll", scrolling);
		layer.removeEventListener("animationiteration", restart);
		for (const flake of flakes) flake.node.removeAttribute("data-landed");
		for (const card of all.keys()) drifts.get(card)?.canvas.remove();
	};
}
