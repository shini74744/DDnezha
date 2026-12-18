export type NetworkPoint = { x: number; y: number; vx: number; vy: number };
export type NetworkPointer = { x: number; y: number } | null;
export type NetworkContext =
	| CanvasRenderingContext2D
	| OffscreenCanvasRenderingContext2D;
export type NetworkSettings = { count: number; color: string };
const distanceLimit = 12000,
	pointerLimit = 20000,
	cellSize = Math.sqrt(distanceLimit);
// One bit per point, grouped by column and row. Register in the two adjacent
// cells as well so each query is just the intersection of two masks.
// Folding large or negative coordinates into 64 slots only adds candidates;
// the exact distance test below still decides whether to draw a line.
const slots = 64;
const cell = (value: number) => Math.floor(value / cellSize) & (slots - 1);

function register(
	axis: Uint32Array,
	stride: number,
	at: number,
	index: number,
) {
	const word = index >>> 5,
		bit = 1 << (index & 31);
	axis[((at - 1) & (slots - 1)) * stride + word] |= bit;
	axis[at * stride + word] |= bit;
	axis[((at + 1) & (slots - 1)) * stride + word] |= bit;
}

export class NetworkScene {
	readonly points: NetworkPoint[] = [];
	pointer: NetworkPointer = null;
	scrolling = false;
	private lastPaint = -Infinity;
	private readonly stride: number;
	private readonly lineColor: string;
	private readonly columns: Uint32Array;
	private readonly rows: Uint32Array;
	constructor(
		private ctx: NetworkContext,
		private width: number,
		private height: number,
		settings: NetworkSettings,
		random = Math.random,
	) {
		this.stride = Math.ceil(settings.count / 32);
		this.lineColor = `rgb(${settings.color})`;
		this.columns = new Uint32Array(slots * this.stride);
		this.rows = new Uint32Array(slots * this.stride);
		for (let i = 0; i < settings.count; i++)
			this.points.push({
				x: random() * width,
				y: random() * height,
				vx: random() * 2 - 1,
				vy: random() * 2 - 1,
			});
	}
	resize(width: number, height: number, dpr: number) {
		this.width = width;
		this.height = height;
		this.ctx.canvas.width = width * dpr;
		this.ctx.canvas.height = height * dpr;
		this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		this.lastPaint = -Infinity;
	}
	frame(time = performance.now()) {
		const ctx = this.ctx,
			points = this.points,
			width = this.width,
			height = this.height;
		const columns = this.columns,
			rows = this.rows,
			stride = this.stride;
		// Keep motion and cursor attraction at full cadence. Only skip drawing
		// intermediate full-screen canvases while the document is moving.
		const paint = !this.scrolling || time - this.lastPaint >= 32;
		if (paint) {
			this.lastPaint = time;
			ctx.clearRect(0, 0, width, height);
			ctx.strokeStyle = this.lineColor;
			columns.fill(0);
			rows.fill(0);
			for (let i = 0; i < points.length; i++) {
				register(columns, stride, cell(points[i].x), i);
				register(rows, stride, cell(points[i].y), i);
			}
		}
		let checks = 0,
			lines = 0;
		const draw = (
			p: NetworkPoint,
			x: number,
			y: number,
			squared: number,
			max: number,
		) => {
			const strength = (max - squared) / max;
			ctx.beginPath();
			ctx.lineWidth = strength / 2;
			// Canvas ignores globalAlpha > 1, whereas CSS rgba() clamps it.
			ctx.globalAlpha = Math.min(1, strength + 0.2);
			ctx.moveTo(p.x, p.y);
			ctx.lineTo(x, y);
			ctx.stroke();
			lines++;
		};
		for (let i = 0; i < points.length; i++) {
			const p = points[i];
			p.x += p.vx;
			p.y += p.vy;
			if (p.x > width || p.x < 0) p.vx *= -1;
			if (p.y > height || p.y < 0) p.vy *= -1;
			if (paint) {
				ctx.fillRect(p.x - 0.5, p.y - 0.5, 1, 1);
				const col = cell(p.x) * stride,
					row = cell(p.y) * stride;
				// Visit only j > i, in the original paint order. Those points
				// have not moved yet and still match the frame's initial masks.
				let later = -1 << ((i + 1) & 31);
				for (let word = (i + 1) >>> 5; word < stride; word++, later = -1) {
					let bits = columns[col + word] & rows[row + word] & later;
					while (bits) {
						const j = word * 32 + 31 - Math.clz32(bits & -bits);
						bits &= bits - 1;
						const other = points[j],
							dx = p.x - other.x,
							dy = p.y - other.y;
						const squared = dx * dx + dy * dy;
						checks++;
						if (squared < distanceLimit)
							draw(p, other.x, other.y, squared, distanceLimit);
					}
				}
			}
			if (this.pointer) {
				const { x, y } = this.pointer,
					dx = p.x - x,
					dy = p.y - y;
				const squared = dx * dx + dy * dy;
				checks++;
				if (squared < pointerLimit) {
					if (squared >= pointerLimit / 2) {
						p.x -= dx * 0.03;
						p.y -= dy * 0.03;
					}
					if (paint) draw(p, x, y, squared, pointerLimit);
				}
			}
			// Subsequent point fills must remain fully opaque.
			if (paint) ctx.globalAlpha = 1;
		}
		return { checks, lines, points: points.length };
	}
}

export type NetworkWorkerMessage =
	| {
			type: "init";
			canvas: OffscreenCanvas;
			width: number;
			height: number;
			dpr: number;
			settings: NetworkSettings;
			visible: boolean;
			pointer: NetworkPointer;
	  }
	| { type: "resize"; width: number; height: number; dpr: number }
	| { type: "pointer"; pointer: NetworkPointer }
	| { type: "scrolling"; active: boolean }
	| { type: "visibility"; visible: boolean };
