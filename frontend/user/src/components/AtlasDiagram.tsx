import { formatSpeed } from "@appearance/site/format-speed";
import {
	useLayoutEffect,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type PointerEvent,
	type RefObject,
} from "react";

import {
	atlasNodeWidth as CW,
	atlasNodeHeight as CH,
	atlasGridStep as gridStep,
	atlasGuideColumn,
	atlasColumnX,
	atlasHeadingX,
	atlasWireState,
	atlasFaultDeadline,
	atlasCurve,
	atlasRelayRoute,
	atlasRelayIndex,
	atlasRelayGutter,
	installAtlasRelayMarkers,
	atlasFlowKey,
	createAtlasRouter,
} from "@/lib/atlas-routing";
import { bindAtlasFlow } from "@/lib/atlas-flow";
import { bindAtlasViewport } from "@/lib/atlas-viewport";
import { createPortal } from "react-dom";
import AtlasHeading from "./AtlasHeading";
import { startGroupDrag } from "./atlas-group-drag";
import AtlasWireReadings from "./AtlasWireReadings";
import { AtlasActions, type Target } from "./AtlasActions";
import type { AtlasPosition, AtlasProbeMode } from "../../../shared/link-atlas";

export type Reading = {
	fault_since?: number;
	status: string;
	ms?: number;
	at?: number;
	family?: string;
};
export type AtlasPoint = {
	probeMode?: AtlasProbeMode;
	key: string;
	position?: AtlasPosition;
	id: number;
	level: number;
	name: string;
	online: boolean;
	up: number;
	down: number;
};
export type AtlasLine = {
	color?: string;
	from: string;
	to: string;
	forward: Reading;
	reverse: Reading;
};
export type AtlasData = {
	relays?: string[][];
	observed_at?: number;
	receivedAt?: number;
	heading_positions?: Record<number, AtlasPosition>;
	levels: string[];
	enabled: boolean;
	nodes: AtlasPoint[];
	links: AtlasLine[];
};
const statuses: Record<string, string> = {
	pending: "待测",
	not_enabled: "未启用",
	offline: "离线",
	no_address: "无可互测地址",
	timeout: "超时",
	agent_timeout: "响应超时",
	query_disabled: "Agent 已禁用探测",
	stale: "等待新样本",
	unreachable: "不可达",
	error: "测量失败",
};
export const readingText = (v: Reading) =>
	v.status === "ok" && typeof v.ms === "number"
		? v.ms.toFixed(1) + " ms"
		: (statuses[v.status] ?? "无结果");
export function relayStats(path: string[], links: AtlasLine[]) {
	const edges = new Map(links.map((l) => [l.from + ">" + l.to, l]));
	const parts = path.slice(1).map((to, i) => edges.get(path[i] + ">" + to));
	const sum = (dir: "forward" | "reverse") => {
		let total = 0;
		for (const part of parts) {
			const v = part?.[dir];
			if (!v) return "待测";
			if (
				v.status !== "ok" ||
				typeof v.ms !== "number" ||
				!Number.isFinite(v.ms)
			)
				return readingText(v);
			total += v.ms;
		}
		return total.toFixed(1) + " ms";
	};
	return "全程（分段 RTT 之和） → " + sum("forward") + "　← " + sum("reverse");
}
const DX = 236,
	DY = 105,
	MX = 38,
	MY = 56;
type Position = AtlasPoint & { x: number; y: number };
type Props = {
	viewport: RefObject<HTMLDivElement | null>;
	data: AtlasData;
	editable?: boolean;
	snapToGrid: boolean;
	selected: string;
	onSelect: (id: string) => void;
	connect?: (src: string, targets: string[]) => string;
	onProbeMode?: (key: string, mode: AtlasProbeMode) => void;
	lockedLevels: ReadonlySet<string>;
	onToggleLock: (name: string) => void;
	onPlaceHeading?: (
		level: number,
		position: AtlasPosition | null,
		members?: Record<string, AtlasPosition>,
	) => void;
	onPlace?: (key: string, position: AtlasPosition | null) => void;
	onLevel?: (key: string, level: number) => void;
	onRemove?: (key: string) => void;
	onInsertRelay?: (wire: string, via: string) => void;
	onWireChange?: (key: string, value: string | null) => void;
	pickWire?: (key: string) => void;
	pickedWire?: string;
	focused?: Set<string> | null;
};
// Sample the routed stroke once. The grab point moves by the pointer delta,
// while the smooth falloff keeps both ports and their departure tangents fixed.
function prepareWireBend(
	path: SVGPathElement,
	clientX: number,
	clientY: number,
) {
	const length = path.getTotalLength(),
		matrix = path.getScreenCTM();
	if (!length || !matrix) return;
	const origin = new DOMPoint(clientX, clientY).matrixTransform(
		matrix.inverse(),
	);
	const steps = Math.max(12, Math.min(360, Math.ceil(length / 7)));
	const points = Array.from({ length: steps + 1 }, (_, i) =>
		path.getPointAtLength((length * i) / steps),
	);
	let pivot = 1,
		nearest = Infinity;
	for (let i = 1; i < steps; i++) {
		const dist = (points[i].x - origin.x) ** 2 + (points[i].y - origin.y) ** 2;
		if (dist < nearest) {
			nearest = dist;
			pivot = i;
		}
	}
	const samples = points.map((p, i) => {
		const t = i <= pivot ? i / pivot : (steps - i) / (steps - pivot);
		return { x: p.x, y: p.y, weight: t * t * (3 - 2 * t) };
	});
	return (dx: number, dy: number) =>
		samples
			.map(
				(p, i) =>
					(i ? "L" : "M") +
					(p.x + dx * p.weight).toFixed(2) +
					" " +
					(p.y + dy * p.weight).toFixed(2),
			)
			.join(" ");
}

let hitCanvas: CanvasRenderingContext2D | null = null;
const hitShapes = new WeakMap<SVGPathElement, { d: string; shape: Path2D }>();

// The broad touch targets can overlap even when their visible strokes are separate.
function closestWire(hit: SVGPathElement, x: number, y: number) {
	const candidates = document
		.elementsFromPoint(x, y)
		.filter(
			(el): el is SVGPathElement =>
				el instanceof SVGPathElement &&
				el.ownerSVGElement === hit.ownerSVGElement &&
				el.classList.contains("atlas-wire-hit"),
		);
	if (candidates.length < 2) return hit;
	const transform = hit.getScreenCTM();
	hitCanvas ??= document.createElement("canvas").getContext("2d");
	if (!hitCanvas || !transform) return hit;
	const point = new DOMPoint(x, y).matrixTransform(transform.inverse());
	let best = hit,
		width =
			parseFloat(getComputedStyle(hit).strokeWidth) /
				Math.hypot(transform.a, transform.b) +
			1;
	for (const path of candidates) {
		const d = path.getAttribute("d") || "";
		let cached = hitShapes.get(path);
		if (cached?.d !== d) {
			cached = { d, shape: new Path2D(d) };
			hitShapes.set(path, cached);
		}
		hitCanvas.lineWidth = width;
		if (!hitCanvas.isPointInStroke(cached.shape, point.x, point.y)) continue;
		let low = 0,
			high = width;
		for (let i = 0; i < 7; i++) {
			const middle = (low + high) / 2;
			hitCanvas.lineWidth = middle;
			if (hitCanvas.isPointInStroke(cached.shape, point.x, point.y))
				high = middle;
			else low = middle;
		}
		if (high < width) {
			width = high;
			best = path;
		}
	}
	return best;
}
function hitKey(hit: SVGPathElement) {
	const wire = hit.parentElement!;
	return wire.dataset.from + ">" + wire.dataset.to;
}
// Punch the cards out of the cable layer with a vector clip. When card bounds
// overlap, a luminance mask preserves their union without an even-odd hole.
function cableClip(points: Position[], width: number, height: number) {
	const ordered = [...points].sort((a, b) => a.x - b.x);
	let outline = `M0 0H${width}V${height}H0Z`;
	for (let i = 0; i < ordered.length; i++) {
		const a = ordered[i];
		for (let j = i + 1; j < ordered.length && ordered[j].x < a.x + CW; j++)
			if (ordered[j].y < a.y + CH && ordered[j].y + CH > a.y) return "";
		outline += `M${a.x + 10} ${a.y}h${CW - 20}a10 10 0 0 1 10 10v${CH - 20}a10 10 0 0 1 -10 10h-${CW - 20}a10 10 0 0 1 -10 -10v-${CH - 20}a10 10 0 0 1 10 -10z`;
	}
	return outline;
}
const lineKey = (l: AtlasLine) => l.from + ">" + l.to;

export default function AtlasDiagram({
	viewport,
	data,
	editable,
	snapToGrid,
	selected,
	onSelect,
	focused,
	connect,
	onPlace,
	onPlaceHeading,
	lockedLevels,
	onToggleLock,
	onProbeMode,
	onLevel,
	onRemove,
	onWireChange,
	onInsertRelay,
	pickWire,
	pickedWire,
}: Props) {
	const plane = useRef<HTMLDivElement>(null),
		ghost = useRef<SVGPathElement>(null);
	const cableLayer = useRef<SVGGElement>(null);
	const clipping = useRef<SVGPathElement>(null);
	const held = useRef<{ src: string; pointer: number } | null>(null);
	const [armed, setArmed] = useState("");
	const [menu, setMenu] = useState<Target | null>(null);
	const [hover, setHover] = useState<{
		kind: "node" | "wire";
		key: string;
		x: number;
		y: number;
	} | null>(null);
	const dragPreview = useRef<{
		card: HTMLElement;
		cutout: SVGRectElement | null;
		originalClip: string;
		last?: AtlasPosition;
		edges: { el: SVGGElement; path: string; line: AtlasLine }[];
	} | null>(null);
	const clearPreview = useCallback(() => {
		const preview = dragPreview.current;
		if (!preview) return;
		preview.card.style.removeProperty("transform");
		preview.cutout?.removeAttribute("transform");
		clipping.current?.setAttribute("d", preview.originalClip);
		cableLayer.current?.style.removeProperty("clip-path");
		cableLayer.current?.style.removeProperty("mask");
		delete preview.card.dataset.moving;
		for (const edge of preview.edges)
			for (const path of edge.el.querySelectorAll("path"))
				path.setAttribute("d", edge.path);
		dragPreview.current = null;
	}, []);
	const bodyDrag = useRef<{
		key: string;
		id: number;
		clientX: number;
		clientY: number;
		offsetX: number;
		offsetY: number;
		moved: boolean;
	} | null>(null);
	const suppressClick = useRef(false);
	const longPress = useRef<ReturnType<typeof setTimeout> | undefined>(
		undefined,
	);
	const raf = useRef(0);
	const relayDrag = useRef<{
		pointer: number;
		wire: string;
		x: number;
		y: number;
		moved: boolean;
		target?: HTMLElement;
		hit: SVGPathElement;
		original: string;
		frame: number;
		bend?: (dx: number, dy: number) => string;
	} | null>(null);
	const clearRelay = useCallback(() => {
		const drag = relayDrag.current;
		if (!drag) return;
		cancelAnimationFrame(drag.frame);
		drag.hit.parentElement?.removeAttribute("data-bending");
		if (drag.target) delete drag.target.dataset.relayTarget;
		if (drag.moved) {
			suppressClick.current = true;
			for (const path of drag.hit.parentElement?.querySelectorAll("path") ?? [])
				path.setAttribute("d", drag.original);
		}
		relayDrag.current = null;
	}, []);
	function moveRelay(e: PointerEvent<SVGPathElement>) {
		const drag = relayDrag.current,
			board = plane.current;
		if (!drag || e.pointerId !== drag.pointer || !board) return false;
		if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6)
			return false;
		if (!drag.moved) {
			drag.moved = true;
			drag.bend = prepareWireBend(drag.hit, drag.x, drag.y);
			drag.hit.parentElement?.setAttribute("data-bending", "");
			stopHold();
			setHover(null);
		}
		const line = data.links.find((l) => lineKey(l) === drag.wire);
		const a = line && map.get(line.from),
			b = line && map.get(line.to);
		if (!a || !b) return false;
		let target =
			document
				.elementFromPoint(e.clientX, e.clientY)
				?.closest<HTMLElement>("[data-atlas-node]") ?? undefined;
		const candidate = map.get(target?.dataset.atlasNode ?? "");
		if (!candidate || a.id === candidate.id || b.id === candidate.id)
			target = undefined;
		if (target !== drag.target) {
			if (drag.target) delete drag.target.dataset.relayTarget;
			if (target) target.dataset.relayTarget = "true";
			drag.target = target;
		}
		const scale = Number(board.dataset.scale || 1);
		const dx = (e.clientX - drag.x) / scale,
			dy = (e.clientY - drag.y) / scale;
		cancelAnimationFrame(drag.frame);
		drag.frame = requestAnimationFrame(() => {
			const shape = drag.bend?.(dx, dy);
			if (!shape || relayDrag.current !== drag) return;
			for (const path of drag.hit.parentElement?.querySelectorAll("path") ?? [])
				path.setAttribute("d", shape);
		});
		return true;
	}
	function finishRelay(e: PointerEvent<SVGPathElement>, cancel = false) {
		stopHold();
		const drag = relayDrag.current;
		if (!drag || drag.pointer !== e.pointerId) return;
		if (!cancel) moveRelay(e);
		const key = drag.target?.dataset.atlasNode;
		clearRelay();
		if (drag.moved) {
			suppressClick.current = true;
			if (!cancel && key) onInsertRelay?.(drag.wire, key);
		}
	}
	const cancelArm = useCallback(() => {
		clearRelay();
		held.current = null;
		ghost.current?.removeAttribute("d");
		setArmed("");
	}, [clearRelay]);
	const stopHold = useCallback(() => {
		clearTimeout(longPress.current);
	}, []);
	useEffect(
		() => () => {
			stopHold();
			cancelAnimationFrame(raf.current);
		},
		[stopHold],
	);
	useEffect(() => {
		if (!editable) {
			clearRelay();
			clearPreview();
			setMenu(null);
			setArmed("");
		}
		function handleEscape(e: KeyboardEvent) {
			if (e.key === "Escape") {
				cancelArm();
				stopHold();
				bodyDrag.current = null;
				cancelAnimationFrame(raf.current);
				clearPreview();
				setHover(null);
			}
		}
		window.addEventListener("keydown", handleEscape);
		return () => window.removeEventListener("keydown", handleEscape);
	}, [editable, clearPreview, clearRelay, stopHold, cancelArm]);
	const {
		points: basePoints,
		levels,
		headings,
		height: baseHeight,
		width: baseWidth,
	} = useMemo(() => {
		const levels = data.levels.map((_, i) =>
			data.nodes.filter((n) => n.level === i),
		);
		const count = Math.max(1, ...levels.map((v) => v.length));
		const points = levels.flatMap((group, i) =>
			group.map((p, j) => ({
				...p,
				x: p.position?.x ?? atlasColumnX(i),
				y:
					p.position?.y ??
					Math.round(MY + (j + (count - group.length) / 2) * DY),
			})),
		);
		const headings = levels.map(
			(group, i) =>
				data.heading_positions?.[i] ?? {
					x: atlasHeadingX(group, atlasColumnX(i)),
					y: 16,
				},
		);
		return {
			points,

			levels,
			headings,
			height: Math.max(
				MY + count * DY + 12,
				...headings.map((h) => h.y + 42),
				...points.map(
					(p) => p.y + CH + (data.relays?.length ? atlasRelayGutter : 28),
				),
			),
			width: Math.max(
				MX * 2 + (levels.length - 1) * DX + CW,
				...headings.map((h) => h.x + CW + MX),
				...points.map(
					(p) => p.x + CW + (data.relays?.length ? atlasRelayGutter : MX),
				),
			),
		};
	}, [data.nodes, data.levels, data.heading_positions, data.relays?.length]);
	const relayIndex = useMemo(() => atlasRelayIndex(data.relays), [data.relays]);
	const [routeLinks] = useState(createAtlasRouter);
	const layout = useMemo(
		() => routeLinks(basePoints, data.links, relayIndex.segments),
		[basePoints, data.links, relayIndex, routeLinks],
	);
	const { paths, slots, labels } = layout;
	const width = Math.max(baseWidth, Math.ceil(layout.right)),
		height = Math.max(baseHeight, Math.ceil(layout.bottom));
	// Only a rigid translation is previewed. Commit the whole group in one draft update.
	const groupFrame = useRef(0),
		groupPaint = useRef<ReturnType<typeof startGroupDrag> | null>(null);
	const groupNext = useRef<{ dx: number; dy: number } | null>(null);
	const clearGroup = useCallback(() => {
		cancelAnimationFrame(groupFrame.current);
		groupFrame.current = 0;
		groupNext.current = null;
		groupPaint.current?.dispose();
		groupPaint.current = null;
	}, []);
	useEffect(() => () => clearGroup(), [clearGroup]);
	function previewGroup(level: number, next: AtlasPosition | null) {
		if (!next || !plane.current) {
			clearGroup();
			return;
		}
		const dx = next.x - headings[level].x,
			dy = next.y - headings[level].y;
		if (groupNext.current?.dx === dx && groupNext.current.dy === dy) return;
		groupNext.current = { dx, dy };
		groupPaint.current ??= startGroupDrag(
			plane.current,
			basePoints,
			level,
			slots,
		);
		if (!groupFrame.current)
			groupFrame.current = requestAnimationFrame(() => {
				groupFrame.current = 0;
				if (groupNext.current)
					groupPaint.current?.paint(groupNext.current.dx, groupNext.current.dy);
			});
	}
	const points = basePoints;
	const map = useMemo(() => new Map(points.map((p) => [p.key, p])), [points]);
	const groupBounds = useMemo(
		() =>
			headings.map((h, i) => {
				const members = basePoints.filter((p) => p.level === i);
				return {
					minX: Math.ceil(h.x - Math.min(h.x, ...members.map((p) => p.x))),
					minY: Math.ceil(h.y - Math.min(h.y, ...members.map((p) => p.y))),
					maxX: Math.floor(
						65535 + h.x - Math.max(h.x, ...members.map((p) => p.x)),
					),
					maxY: Math.floor(
						65535 + h.y - Math.max(h.y, ...members.map((p) => p.y)),
					),
				};
			}),
		[headings, basePoints],
	);
	function placeGroup(level: number, next: AtlasPosition | null) {
		const h = headings[level];
		if (!next || !lockedLevels.has(data.levels[level])) {
			onPlaceHeading?.(level, next);
			return;
		}
		const members = Object.fromEntries(
			basePoints
				.filter((p) => p.level === level)
				.map((p) => [
					p.key,
					{
						x: Math.round(p.x + next.x - h.x),
						y: Math.round(p.y + next.y - h.y),
					},
				]),
		);
		onPlaceHeading?.(level, next, members);
	}
	// Arm a single timeout for the whole diagram, even when many lines are down.
	const [, tick] = useState(0);
	const clockOffset =
		data.observed_at && data.receivedAt
			? data.observed_at - data.receivedAt
			: 0;
	const now = Date.now() + clockOffset;
	const nextDeadline = data.links.reduce((next, line) => {
		const due = atlasFaultDeadline(line.forward, line.reverse);
		return due >= now ? Math.min(next, due) : next;
	}, Infinity);
	useEffect(() => {
		if (!Number.isFinite(nextDeadline)) return;
		const timer = window.setTimeout(
			() => tick((v) => v + 1),
			Math.max(0, nextDeadline - clockOffset - Date.now()) + 1,
		);
		return () => clearTimeout(timer);
	}, [nextDeadline, clockOffset]);
	const clip = useMemo(
		() => cableClip(points, width, height),
		[points, width, height],
	);
	function openMenu(target: Target) {
		if (!editable) return;
		stopHold();
		cancelAnimationFrame(raf.current);
		bodyDrag.current = null;
		clearPreview();
		cancelArm();
		setHover(null);
		setMenu(target);
	}
	function downBody(e: PointerEvent<HTMLButtonElement>, p: Position) {
		if (!editable || e.button !== 0 || !e.isPrimary) return;
		const bounds = plane.current!.getBoundingClientRect();
		const zoom = Number(plane.current!.dataset.scale || 1);
		const trigger = e.currentTarget,
			x = e.clientX,
			y = e.clientY;
		suppressClick.current = false;
		bodyDrag.current = {
			key: p.key,
			id: e.pointerId,
			clientX: x,
			clientY: y,
			offsetX: (x - bounds.left) / zoom - p.x,
			offsetY: (y - bounds.top) / zoom - p.y,
			moved: false,
		};
		trigger.setPointerCapture(e.pointerId);
		if (e.pointerType !== "mouse")
			longPress.current = setTimeout(() => {
				suppressClick.current = true;
				openMenu({ kind: "node", key: p.key, x, y, trigger });
			}, 510);
	}
	function bodyPosition(
		e: PointerEvent,
		d: NonNullable<typeof bodyDrag.current>,
	) {
		const rect = plane.current!.getBoundingClientRect();
		const zoom = Number(plane.current!.dataset.scale || 1);
		// Use board coordinates so preview and release agree at any zoom or pan.
		const step = snapToGrid ? gridStep : 1;
		const coordinate = (v: number) =>
			Math.min(Math.floor(65535 / step), Math.max(0, Math.round(v / step))) *
			step;
		return {
			x: coordinate((e.clientX - rect.left) / zoom - d.offsetX),
			y: coordinate((e.clientY - rect.top) / zoom - d.offsetY),
		};
	}
	function moveBody(e: PointerEvent) {
		const d = bodyDrag.current;
		if (!d || d.id !== e.pointerId) return;
		const member = map.get(d.key);
		if (member && lockedLevels.has(data.levels[member.level])) {
			if (Math.hypot(e.clientX - d.clientX, e.clientY - d.clientY) >= 4) {
				stopHold();
				suppressClick.current = true;
			}
			return;
		}
		if (
			!d.moved &&
			Math.hypot(e.clientX - d.clientX, e.clientY - d.clientY) < 4
		)
			return;
		if (!d.moved) {
			stopHold();
			setHover(null);
			const card = e.currentTarget.closest<HTMLElement>("[data-atlas-node]");
			if (!card) return;
			const edges = [];
			for (const el of plane.current!.querySelectorAll<SVGGElement>(
				"g[data-from]",
			)) {
				if (el.dataset.from !== d.key && el.dataset.to !== d.key) continue;
				const line = data.links.find(
					(l) => l.from === el.dataset.from && l.to === el.dataset.to,
				);
				if (line)
					edges.push({
						el,
						line,
						path: el.querySelector("path")!.getAttribute("d") ?? "",
					});
			}
			const cutout = plane.current!.querySelector<SVGRectElement>(
				'[data-cutout="' + CSS.escape(d.key) + '"]',
			);
			dragPreview.current = { card, edges, cutout, originalClip: clip };
			card.dataset.moving = "";
			d.moved = true;
		}
		const pos = bodyPosition(e, d);
		cancelAnimationFrame(raf.current);
		raf.current = requestAnimationFrame(() => {
			const preview = dragPreview.current,
				original = map.get(d.key);
			if (
				!preview ||
				!original ||
				(preview.last?.x === pos.x && preview.last?.y === pos.y)
			)
				return;
			preview.last = pos;
			const moved = { ...original, ...pos };
			preview.card.style.transform =
				"translate(" +
				(pos.x - original.x) +
				"px," +
				(pos.y - original.y) +
				"px)";
			preview.cutout?.setAttribute(
				"transform",
				`translate(${pos.x - original.x} ${pos.y - original.y})`,
			);
			const movingClip = cableClip(
				points.map((p) => (p.key === moved.key ? moved : p)),
				width,
				height,
			);
			clipping.current?.setAttribute("d", movingClip);
			if (cableLayer.current) {
				cableLayer.current.style.clipPath = movingClip
					? "url(#atlas-clear-cables)"
					: "none";
				cableLayer.current.style.mask = movingClip
					? "none"
					: "url(#atlas-card-silhouettes)";
			}
			for (const { el, line } of preview.edges) {
				const a = line.from === d.key ? moved : map.get(line.from),
					b = line.to === d.key ? moved : map.get(line.to);
				if (a && b) {
					const shape = el.hasAttribute("data-relay")
						? atlasRelayRoute(a, b, slots.get(lineKey(line))).d
						: atlasCurve(a, b, points);
					for (const path of el.querySelectorAll("path"))
						path.setAttribute("d", shape);
				}
			}
		});
	}
	function endBody(e: PointerEvent, cancel = false) {
		const d = bodyDrag.current;
		if (!d || d.id !== e.pointerId) return;
		stopHold();
		cancelAnimationFrame(raf.current);
		bodyDrag.current = null;
		if (d.moved) {
			suppressClick.current = true;
			if (!cancel) onPlace?.(d.key, bodyPosition(e, d));
		}
		clearPreview();
	}
	const focusedNodes = useMemo(
		() =>
			focused
				? new Set(
						data.links
							.filter((l) => focused.has(lineKey(l)))
							.flatMap((l) => [l.from, l.to]),
					)
				: null,
		[focused, data.links],
	);
	const activeLine = data.links.find(
		(l) =>
			lineKey(l) ===
			(hover ? (hover.kind === "wire" ? hover.key : "") : pickedWire),
	);
	const activeRoutes = activeLine
		? relayIndex.segments.get(lineKey(activeLine))
		: undefined;
	const activeSegments = useMemo(() => {
		const keys = new Set<string>();
		for (const path of activeRoutes ?? [])
			for (let i = 1; i < path.length; i++)
				keys.add(path[i - 1] + ">" + path[i]);
		return keys;
	}, [activeRoutes]);
	const activeNode = hover
		? hover.kind === "node"
			? hover.key
			: ""
		: pickedWire
			? ""
			: selected;
	const labelLines = useMemo(() => {
		const lines = activeLine
			? activeSegments.size
				? data.links.filter((l) => activeSegments.has(lineKey(l)))
				: [activeLine]
			: data.links.filter(
					(l) => activeNode && (l.from === activeNode || l.to === activeNode),
				);
		return lines.map((l) => ({
			from: l.from,
			to: l.to,
			forward: readingText(l.forward),
			reverse: readingText(l.reverse),
		}));
	}, [activeLine, activeNode, data.links, activeSegments]);
	const hoveredLines = hover
		? data.links.filter((l) =>
				hover.kind === "wire"
					? lineKey(l) === hover.key
					: l.from === hover.key || l.to === hover.key,
			)
		: [];
	const menuLine =
		menu?.kind === "wire"
			? data.links.find((l) => lineKey(l) === menu.key)
			: undefined;
	const menuNode = menu?.kind === "node" ? map.get(menu.key) : undefined;

	function drag(e: PointerEvent<HTMLButtonElement>, p: Position) {
		if (e.button !== 0 || !editable) return;
		e.preventDefault();
		e.stopPropagation();
		e.currentTarget.setPointerCapture(e.pointerId);
		held.current = { src: p.key, pointer: e.pointerId };
		setArmed(p.key);
		move(e);
	}
	function move(e: PointerEvent<HTMLButtonElement>) {
		const active = held.current,
			rect = plane.current?.getBoundingClientRect();
		if (!active || !rect || e.pointerId !== active.pointer) return;
		const zoom = Number(plane.current?.dataset.scale || 1);
		const p = map.get(active.src);
		if (!p) return;
		ghost.current?.setAttribute(
			"d",
			"M " +
				(p.x + CW) +
				" " +
				(p.y + CH / 2) +
				" Q " +
				(p.x + CW + 40) +
				" " +
				(p.y + CH / 2) +
				" " +
				(e.clientX - rect.left) / zoom +
				" " +
				(e.clientY - rect.top) / zoom,
		);
	}
	function end(e: PointerEvent<HTMLButtonElement>, cancel = false) {
		const active = held.current;
		if (!active || e.pointerId !== active.pointer) return;
		held.current = null;
		ghost.current?.removeAttribute("d");
		const hit = cancel
			? null
			: document
					.elementFromPoint(e.clientX, e.clientY)
					?.closest<HTMLElement>("[data-atlas-node]")?.dataset.atlasNode;
		if (hit && hit !== active.src) {
			connect?.(active.src, [hit]);
			setArmed("");
		} else if (cancel) {
			setArmed("");
		}
	}
	const flow = useRef<ReturnType<typeof bindAtlasFlow> | null>(null);
	useLayoutEffect(() => {
		const host = viewport.current!,
			scope = host.closest<HTMLElement>(".atlas-shell")!;
		installAtlasRelayMarkers(plane.current!.querySelector("defs")!, "atlas");
		const controller = bindAtlasViewport(host, plane.current!, scope, () => {
			stopHold();
			cancelAnimationFrame(raf.current);
			bodyDrag.current = null;
			clearPreview();
			cancelArm();
			setHover(null);
			setMenu(null);
		});
		flow.current = bindAtlasFlow(host, "atlas");
		return () => {
			flow.current?.dispose();
			flow.current = null;
			lastFlow.current = null;
			controller.dispose();
		};
	}, [viewport, stopHold, clearPreview, cancelArm]);
	const lastFlow = useRef<{ links: typeof data.links; paths: typeof paths } | null>(null);
 useLayoutEffect(() => {
  if (lastFlow.current?.links === data.links && lastFlow.current.paths === paths) return;
  flow.current?.sync();
  lastFlow.current = { links: data.links, paths };
 }, [data.links, paths]);
	const related = new Set(
		data.links
			.filter((l) => l.from === activeNode || l.to === activeNode)
			.flatMap((l) => [l.from, l.to]),
	);
	const activeKey = activeLine && lineKey(activeLine);
	function wireFocus(from: string, to: string, key: string) {
		if (
			key === activeKey ||
			activeSegments.has(key) ||
			activeNode === from ||
			activeNode === to
		)
			return " active";
		return activeNode || activeLine || (focused && !focused.has(key))
			? " muted"
			: "";
	}
	return (
		<section
			id="atlas-map-viewport"
			className="atlas-scroll"
			ref={viewport}
			style={
				{
					"--atlas-height": height + "px",
					"--atlas-step": gridStep + "px",
				} as React.CSSProperties
			}
			// biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users must be able to focus and pan the scroll viewport.
			tabIndex={0}
			aria-label="链路拓扑，拖动画布平移，滚轮或双指缩放"
			onClick={(e) => {
				const el = e.target as Element;
				if (
					el === e.currentTarget ||
					el.matches(".atlas-space,.atlas-plane,.atlas-column,.atlas-column *")
				) {
					cancelArm();
					setHover(null);
					pickWire?.("");
				}
			}}
			onKeyDown={(e) => {
				if (e.key === "Escape" && !armed && !menu && !bodyDrag.current) {
					setHover(null);
					pickWire?.("");
				}
			}}
		>
			<div className="atlas-space atlas-dot-grid">
				<div className="atlas-grid-columns" aria-hidden="true">
					{headings.map(({ x }, i) => (
						<i
							key={i}
							style={
								{
									"--guide-x": atlasGuideColumn(x) + "px",
								} as React.CSSProperties
							}
						/>
					))}
				</div>
				<div
					ref={plane}
					data-editing={editable ? true : undefined}
					className="atlas-plane"
					style={{ width, height }}
				>
					{levels.map((g, i) => (
						<AtlasHeading
							key={i}
							level={i}
							position={headings[i]}
							name={data.levels[i]}
							count={g.length}
							editable={!!editable}
							snap={snapToGrid}
							locked={lockedLevels.has(data.levels[i])}
							toggleLock={() => onToggleLock(data.levels[i])}
							bounds={
								lockedLevels.has(data.levels[i])
									? groupBounds[i]
									: { minX: 0, minY: 0, maxX: 65535, maxY: 65535 }
							}
							onPreview={(pos) => previewGroup(i, pos)}
							onPlace={(pos) => placeGroup(i, pos)}
						/>
					))}
					<svg
						className="atlas-wires"
						aria-label="星图连线"
						width={width}
						height={height}
					>
						<defs>
							<clipPath id="atlas-clear-cables">
								<path ref={clipping} clipRule="evenodd" d={clip} />
							</clipPath>
							<mask
								id="atlas-card-silhouettes"
								maskUnits="userSpaceOnUse"
								x={0}
								y={0}
								width={width}
								height={height}
							>
								<rect width={width} height={height} fill="white" />
								{points.map((p) => (
									<rect
										key={p.key}
										data-cutout={p.key}
										x={p.x}
										y={p.y}
										width={CW}
										height={CH}
										rx={10}
										fill="black"
									/>
								))}
							</mask>
						</defs>
						<g
							ref={cableLayer}
							mask={clip ? undefined : "url(#atlas-card-silhouettes)"}
							clipPath={clip ? "url(#atlas-clear-cables)" : undefined}
						>
							{data.links.map((l) => {
								const a = map.get(l.from),
									b = map.get(l.to);
								if (!a || !b) return null;
								const key = lineKey(l),
									same = a.level === b.level;
								const d = paths.get(key),
									color = l.color || (same ? "var(--a-peer)" : undefined);
								const menuAt = (x: number, y: number, trigger: Element) =>
									openMenu({
										kind: "wire",
										key: hitKey(trigger as SVGPathElement),
										x,
										y,
										trigger,
									});
								const kind = atlasWireState(l.forward.status, l.reverse.status);
								const relay = relayIndex.segments.has(key);
								return (
									<g
										key={l.from + ":" + l.to}
										data-from={l.from}
										data-relay={relay || undefined}
										data-to={l.to}
										className={
											"atlas-wire " +
											kind +
											(same ? " peer" : "") +
											wireFocus(l.from, l.to, key)
										}
									>
										{relay && kind === "good" && (
											<path
												className="atlas-relay-halo"
												d={d}
												style={{ stroke: color || "var(--a-accent)" }}
											/>
										)}
										<path
											className="atlas-stroke"
											markerMid={relay ? "url(#atlas-relay-arrow)" : undefined}
											markerStart={
												relay ? "url(#atlas-relay-socket)" : undefined
											}
											markerEnd={relay ? "url(#atlas-relay-socket)" : undefined}
											data-atlas-flow={
												kind === "good"
													? atlasFlowKey(
															a,
															b,
															l.forward.status === "not_enabled",
															relay,
														)
													: undefined
											}
											d={d}
											style={{
												stroke:
													kind === "bad"
														? now > atlasFaultDeadline(l.forward, l.reverse)
															? "var(--atlas-fault)"
															: "var(--atlas-warning)"
														: color,
											}}
										/>
										{/* biome-ignore lint/a11y/useSemanticElements: SVG wire hit testing requires a path. Keyboard activation is handled below. */}
										<path
											className="atlas-wire-hit"
											d={d}
											role="button"
											aria-pressed={pickedWire === key}
											tabIndex={0}
											aria-label={
												(relay ? "中转段：" : "") + a.name + " → " + b.name
											}
											aria-description={
												"正向 " +
												readingText(l.forward) +
												"，反向 " +
												readingText(l.reverse)
											}
											onPointerMove={(e) => {
												if (moveRelay(e)) return;
												if (
													e.pointerType !== "mouse" ||
													bodyDrag.current ||
													held.current
												)
													return;
												const nearest = hitKey(
													closestWire(e.currentTarget, e.clientX, e.clientY),
												);
												if (hover?.kind !== "wire" || hover.key !== nearest)
													setHover({
														kind: "wire",
														key: nearest,
														x: e.clientX,
														y: e.clientY,
													});
											}}
											onPointerLeave={() => {
												setHover(null);
												stopHold();
											}}
											onPointerDown={(e) => {
												suppressClick.current = false;
												if (editable && e.button === 0 && e.isPrimary) {
													const target = e.currentTarget,
														hit = closestWire(target, e.clientX, e.clientY);
													relayDrag.current = {
														pointer: e.pointerId,
														wire: hitKey(hit),
														x: e.clientX,
														y: e.clientY,
														moved: false,
														hit,
														original: hit.getAttribute("d") ?? "",
														frame: 0,
													};
													target.setPointerCapture(e.pointerId);
												}
												if (editable && e.pointerType !== "mouse") {
													const t = e.currentTarget,
														x = e.clientX,
														y = e.clientY;
													longPress.current = setTimeout(() => {
														suppressClick.current = true;
														menuAt(x, y, closestWire(t, x, y));
													}, 510);
												}
											}}
											onPointerCancel={(e) => finishRelay(e, true)}
											onLostPointerCapture={(e) => finishRelay(e, true)}
											onPointerUp={(e) => finishRelay(e)}
											onClick={(e) => {
												if (suppressClick.current) {
													suppressClick.current = false;
													return;
												}
												const nearest =
													e.detail === 0
														? key
														: hitKey(
																closestWire(
																	e.currentTarget,
																	e.clientX,
																	e.clientY,
																),
															);
												pickWire?.(pickedWire === nearest ? "" : nearest);
											}}
											onContextMenu={(e) => {
												if (editable) {
													e.preventDefault();
													menuAt(
														e.clientX,
														e.clientY,
														closestWire(e.currentTarget, e.clientX, e.clientY),
													);
												}
											}}
											onKeyDown={(e) => {
												if (
													editable &&
													(e.key === "ContextMenu" ||
														(e.shiftKey && e.key === "F10"))
												) {
													e.preventDefault();
													const r = e.currentTarget.getBoundingClientRect();
													menuAt(
														r.left + r.width / 2,
														r.top + r.height / 2,
														e.currentTarget,
													);
												} else if (e.key === "Enter" || e.key === " ") {
													e.preventDefault();
													pickWire?.(pickedWire === key ? "" : key);
												}
											}}
										/>
										{kind === "good" && (
											<g
												data-flow-slot=""
												focusable="false" tabIndex={-1} aria-hidden="true"
												pointerEvents="none"
												style={{ color: color || "var(--a-accent)" }}
											/>
										)}
									</g>
								);
							})}
							{Array.from(labels, ([key, label]) => (
								<text
									key={key}
									data-branch-key={key}
         focusable="false"
									className={
										"atlas-branch-label" + wireFocus(label.from, label.to, key)
									}
									data-atlas-label-control={editable ? undefined : ""}
									onPointerMove={
										editable
											? undefined
											: (e) => {
													if (
														e.pointerType === "mouse" &&
														!e.buttons &&
														(hover?.kind !== "wire" || hover.key !== key)
													)
														setHover({
															kind: "wire",
															key,
															x: e.clientX,
															y: e.clientY,
														});
												}
									}
									onPointerLeave={editable ? undefined : () => setHover(null)}
									onClick={
										editable
											? undefined
											: () => pickWire?.(pickedWire === key ? "" : key)
									}
									tabIndex={-1} aria-hidden="true"
									x={label.x}
									y={label.y}
									textAnchor={label.anchor}
								>
									{label.text}
								</text>
							))}
							<path className="atlas-ghost" ref={ghost} />
						</g>
					</svg>
					{!menu && !armed && labelLines.length > 0 && (
						<AtlasWireReadings
							lines={labelLines}
							nodes={points}
							paths={paths}
						/>
					)}
					{points.map((p) => (
						<div
							data-atlas-node={p.key}
							key={p.key}
							className={
								"atlas-node" +
								(p.key === activeNode ||
								activeRoutes?.some((path) => path.includes(p.key)) ||
								activeLine?.from === p.key ||
								activeLine?.to === p.key
									? " selected"
									: "") +
								(focusedNodes && !focusedNodes.has(p.key) ? " muted" : "") +
								(activeNode &&
								!related.has(p.key) &&
								p.key !== activeNode &&
								activeLine?.from !== p.key &&
								activeLine?.to !== p.key
									? " muted"
									: "")
							}
							style={{ left: p.x, top: p.y, width: CW, height: CH }}
						>
							{editable ? (
								<button
									className="atlas-port in"
									aria-label={"连接至 " + p.name}
									onClick={() => {
										if (armed) {
											connect?.(armed, [p.key]);
											setArmed("");
										}
									}}
								/>
							) : (
								<i className="atlas-port in" />
							)}
							<button
								className="atlas-node-body"
								title={p.name}
								aria-pressed={selected === p.key}
								data-draggable={editable || undefined}
								onPointerEnter={(e) => {
									if (
										e.pointerType === "mouse" &&
										!bodyDrag.current &&
										!held.current
									)
										setHover({
											kind: "node",
											key: p.key,
											x: e.clientX,
											y: e.clientY,
										});
								}}
								onPointerLeave={() => setHover(null)}
								onPointerDown={(e) => downBody(e, p)}
								onPointerMove={moveBody}
								onPointerUp={(e) => endBody(e)}
								onLostPointerCapture={(e) => endBody(e, true)}
								onPointerCancel={(e) => endBody(e, true)}
								onContextMenu={(e) => {
									if (editable) {
										e.preventDefault();
										openMenu({
											kind: "node",
											key: p.key,
											x: e.clientX,
											y: e.clientY,
											trigger: e.currentTarget,
										});
									}
								}}
								onKeyDown={(e) => {
									if (
										editable &&
										(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))
									) {
										e.preventDefault();
										const r = e.currentTarget.getBoundingClientRect();
										openMenu({
											kind: "node",
											key: p.key,
											x: r.left,
											y: r.bottom,
											trigger: e.currentTarget,
										});
									}
								}}
								onClick={() => {
									if (suppressClick.current) {
										suppressClick.current = false;
										return;
									}
									if (armed && armed !== p.key) {
										connect?.(armed, [p.key]);
										cancelArm();
									} else onSelect(p.key === selected ? "" : p.key);
								}}
							>
								<span className="atlas-node-top">
									<i className={p.online ? "on" : ""} />
									<span>
										#{p.id} · {p.online ? "在线" : "离线"}
									</span>
									{relayIndex.via.has(p.key) && (
										<span className="atlas-relay-tag">中转</span>
									)}
								</span>
								<strong>{p.name}</strong>
								<small>
									{p.online
										? "↑ " +
											formatSpeed(p.up, true) +
											"　↓ " +
											formatSpeed(p.down, true)
										: "—"}
								</small>
							</button>
							{editable ? (
								<button
									className={
										"atlas-port out" + (armed === p.key ? " armed" : "")
									}
									aria-label={"从 " + p.name + " 连线"}
									onPointerDown={(e) => drag(e, p)}
									onPointerMove={move}
									onPointerUp={(e) => end(e)}
									onPointerCancel={(e) => end(e, true)}
									onLostPointerCapture={(e) => {
										if (held.current) end(e, true);
									}}
									onClick={(e) => {
										if (e.detail === 0) setArmed(p.key);
									}}
								/>
							) : (
								<i className="atlas-port out" />
							)}
						</div>
					))}
				</div>
			</div>
			{editable && armed && (
				<button className="atlas-cancel-wire" onClick={cancelArm}>
					取消连线
				</button>
			)}
			{editable && menu && (menuNode || menuLine) && (
				<AtlasActions
					key={menu.kind + ":" + menu.key}
					target={menu}
					node={menuNode}
					probeMode={(mode) => onProbeMode?.(menu.key, mode)}
					line={menuLine}
					links={data.links}
					connectTo={(keys) => connect?.(menu.key, keys) ?? "请进入编辑模式"}
					insertRelay={(key) => onInsertRelay?.(menu.key, key)}
					levels={data.levels}
					nodes={points}
					close={() => setMenu(null)}
					start={() => {
						setArmed(menu.key);
						onSelect(menu.key);
					}}
					reset={() => onPlace?.(menu.key, null)}
					move={(i) => onLevel?.(menu.key, i)}
					remove={() => onRemove?.(menu.key)}
					wire={(c) => onWireChange?.(menu.key, c)}
				/>
			)}
			{hover &&
				!menu &&
				!bodyDrag.current?.moved &&
				!armed &&
				hoveredLines.length > 0 &&
				createPortal(
					<div
						className="atlas-tip"
						role="tooltip"
						style={{
							left: Math.max(5, Math.min(hover.x + 12, innerWidth - 263)),
							top: hover.y > innerHeight / 2 ? undefined : hover.y + 14,
							bottom:
								hover.y > innerHeight / 2
									? innerHeight - hover.y + 12
									: undefined,
						}}
					>
						{activeRoutes?.slice(0, 3).map((path) => (
							<div key={path.join(">")}>
								<strong>
									中转 · {path.map((k) => map.get(k)?.name).join(" → ")}
								</strong>
								<span>{relayStats(path, data.links)}</span>
							</div>
						))}
						{hoveredLines.slice(0, 3).map((l) => (
							<div key={lineKey(l)}>
								<strong>
									{map.get(l.from)?.name} → {map.get(l.to)?.name}
								</strong>
								<span>
									正向 {readingText(l.forward)}　反向 {readingText(l.reverse)}
								</span>
							</div>
						))}
						{hoveredLines.length > 3 && (
							<small>另有 {hoveredLines.length - 3} 条关联线路</small>
						)}
					</div>,
					document.body,
				)}
		</section>
	);
}
