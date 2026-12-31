import { useLayoutEffect, useRef } from "react";
import { atlasNodeWidth, atlasNodeHeight } from "@/lib/atlas-routing";

export type WireReading = {
	from: string;
	to: string;
	forward: string;
	reverse: string;
};
type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };

const fractions = [0.5, 0.67, 0.33, 0.8, 0.2, 0.92, 0.08, 0.58, 0.42];
const samples = new WeakMap<
	SVGPathElement,
	{ shape: string; points: Point[] }
>();
function sample(path: SVGPathElement) {
	const shape = path.getAttribute("d") ?? "";
	const cached = samples.get(path);
	if (cached?.shape === shape) return cached.points;
	const length = path.getTotalLength();
	const points = fractions.map((f) => path.getPointAtLength(f * length));
	samples.set(path, { shape, points });
	return points;
}
function overlaps(a: Box, b: Box) {
	return (
		a.x < b.x + b.width &&
		a.x + a.width > b.x &&
		a.y < b.y + b.height &&
		a.y + a.height > b.y
	);
}

export default function AtlasWireReadings({
	lines,
	nodes,
	paths,
}: {
	lines: WireReading[];
	nodes: Point[];
	paths: ReadonlyMap<string, string>;
}) {
	const layer = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const root = layer.current!,
			board = root.parentElement!,
			host = board.closest<HTMLElement>(".atlas-scroll")!;
		let frame = 0;
		function place() {
			frame = 0;
			const scale = Number(board.dataset.scale || 1),
				bounds = board.getBoundingClientRect(),
				view = host.getBoundingClientRect();
			const left = (view.left + host.clientLeft - bounds.left) / scale,
				top = (view.top + host.clientTop - bounds.top) / scale;
			const right = left + host.clientWidth / scale,
				bottom = top + host.clientHeight / scale;
			const gap = 3 / scale;
			const occupied: Box[] = nodes.map((n) => ({
				x: n.x - gap,
				y: n.y - gap,
				width: atlasNodeWidth + 2 * gap,
				height: atlasNodeHeight + 2 * gap,
			}));
			const pending = Array.from(root.children, (child, i) => {
				const badge = child as HTMLElement,
					line = lines[i];
				const selector =
					'g[data-from="' +
					CSS.escape(line.from) +
					'"][data-to="' +
					CSS.escape(line.to) +
					'"] > .atlas-stroke';
				const path = paths.size ? board.querySelector<SVGPathElement>(selector) : null;
				const width = badge.offsetWidth / scale,
					height = badge.offsetHeight / scale;
				if (path)
					for (const at of sample(path)) {
						for (const y of [at.y - height - gap, at.y + gap]) {
							const box = { x: at.x - width / 2, y, width, height };
							if (
								box.x < left ||
								box.x + width > right ||
								y < top ||
								y + height > bottom ||
								occupied.some((b) => overlaps(b, box))
							)
								continue;
							occupied.push(box);
							return { badge, box };
						}
					}
				return { badge, box: null };
			});
			for (const { badge, box } of pending) {
				if (box) {
					badge.style.left = box.x + "px";
					badge.style.top = box.y + "px";
				}
				badge.style.visibility = box ? "visible" : "hidden";
			}
		}
		const queue = () => {
			if (!frame) frame = requestAnimationFrame(place);
		};
		place();
		const zoom = new MutationObserver(queue);
		zoom.observe(board, {
			attributes: true,
			attributeFilter: ["data-scale", "style"],
		});
		const size = new ResizeObserver(queue);
		size.observe(host);
		host.addEventListener("scroll", queue, { passive: true });
		return () => {
			zoom.disconnect();
			size.disconnect();
			host.removeEventListener("scroll", queue);
			cancelAnimationFrame(frame);
		};
	}, [lines, nodes, paths]);
	return (
		<div className="atlas-wire-readings" ref={layer} aria-hidden="true">
			{lines.map((l) => (
				<div key={l.from + ">" + l.to} className="atlas-wire-reading">
					<span>
						<i>→</i>
						{l.forward}
					</span>
					<span>
						<i>←</i>
						{l.reverse}
					</span>
				</div>
			))}
		</div>
	);
}
