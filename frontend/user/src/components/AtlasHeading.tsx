import { useEffect, useRef, useState, type PointerEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import { LockKeyhole, LockKeyholeOpen } from "lucide-react";
import {
	atlasGridStep,
	atlasGuideColumn,
	atlasNodeWidth,
} from "@/lib/atlas-routing";
import type { AtlasPosition } from "../../../shared/link-atlas";

type Props = {
	level: number;
	name: string;
	count: number;
	position: AtlasPosition;
	editable: boolean;
	snap: boolean;
	locked: boolean;
	bounds: { minX: number; maxX: number; minY: number; maxY: number };
	toggleLock: () => void;
	onPreview: (position: AtlasPosition | null) => void;
	onPlace: (position: AtlasPosition | null) => void;
};

export default function AtlasHeading({
	level,
	name,
	count,
	position,
	editable,
	snap,
	locked,
	bounds,
	toggleLock,
	onPreview,
	onPlace,
}: Props) {
	const element = useRef<HTMLDivElement>(null);
	const drag = useRef<{
		id: number;
		startX: number;
		startY: number;
		offsetX: number;
		offsetY: number;
		plane: HTMLElement;
		guide?: HTMLElement;
		moved: boolean;
	} | null>(null);
	const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const [menu, setMenu] = useState<AtlasPosition | null>(null);
	const step = snap ? atlasGridStep : 1;
	function constrain(value: number, min: number, max: number) {
		return Math.max(min, Math.min(max, Math.round(value / step) * step));
	}
	function point(
		clientX: number,
		clientY: number,
		d: NonNullable<typeof drag.current>,
	) {
		const rect = d.plane.getBoundingClientRect(),
			scale = Number(d.plane.dataset.scale || 1);
		return {
			x: constrain(
				(clientX - rect.left) / scale - d.offsetX,
				bounds.minX,
				bounds.maxX,
			),
			y: constrain(
				(clientY - rect.top) / scale - d.offsetY,
				bounds.minY,
				bounds.maxY,
			),
		};
	}
	function finish(next?: AtlasPosition) {
		clearTimeout(hold.current);
		const d = drag.current,
			el = element.current;
		if (!d || !el) return;
		drag.current = null;
		const target = next ?? position;
		el.style.left = target.x + "px";
		el.style.top = target.y + "px";
		el.style.removeProperty("transform");
		d.guide?.style.setProperty("--guide-x", atlasGuideColumn(target.x) + "px");
		if (el.hasPointerCapture(d.id)) el.releasePointerCapture(d.id);
		if (d.moved && locked) onPreview(null);
		if (d.moved && next) onPlace(next);
	}
	function openMenu(x: number, y: number) {
		finish();
		setMenu({ x, y });
	}
	useEffect(
		() => () => {
			clearTimeout(hold.current);
		},
		[],
	);
	function end(e: PointerEvent, cancelled = false) {
		const d = drag.current;
		if (d?.id === e.pointerId)
			finish(cancelled ? undefined : point(e.clientX, e.clientY, d));
	}
	return (
		<>
			<div
				ref={element}
				className="atlas-column"
				data-atlas-level={level}
				data-group-locked={(editable && locked) || undefined}
				style={{ left: position.x, top: position.y, width: atlasNodeWidth }}
				{...(editable ? {
      role: "button",
      tabIndex: 0,
      "aria-label": "移动等级标题：" + name,
      "aria-haspopup": "dialog",
     } as const : {})}
    title={
					editable
						? locked
							? "拖动标题移动整组；右键或长按可解锁"
							: "拖动等级名称；右键或长按可锁定整组"
						: undefined
				}
				onContextMenu={(e) => {
					if (editable) {
						e.preventDefault();
						openMenu(e.clientX, e.clientY);
					}
				}}
				onKeyDown={(e) => {
					if (!editable) return;
					if (e.key === "Escape") {
						finish();
						return;
					}
					if (
						e.key === "ContextMenu" ||
						(e.key === "F10" && e.shiftKey) ||
						e.key === "Enter" ||
						e.key === " "
					) {
						e.preventDefault();
						const rect = e.currentTarget.getBoundingClientRect();
						openMenu(rect.left, rect.bottom);
						return;
					}
					if (e.key === "Home") {
						e.preventDefault();
						e.stopPropagation();
						if (!locked) onPlace(null);
						return;
					}
					const directions: Record<string, number[]> = {
						ArrowLeft: [-1, 0],
						ArrowRight: [1, 0],
						ArrowUp: [0, -1],
						ArrowDown: [0, 1],
					};
					const d = directions[e.key];
					if (!d) return;
					e.preventDefault();
					e.stopPropagation();
					onPlace({
						x: constrain(position.x + d[0] * step, bounds.minX, bounds.maxX),
						y: constrain(position.y + d[1] * step, bounds.minY, bounds.maxY),
					});
				}}
				onPointerDown={(e) => {
					if (!editable || e.button !== 0 || !e.isPrimary || menu) return;
					const el = e.currentTarget,
						plane = el.parentElement!,
						rect = plane.getBoundingClientRect(),
						scale = Number(plane.dataset.scale || 1);
					const x = e.clientX,
						y = e.clientY;
					drag.current = {
						id: e.pointerId,
						startX: x,
						startY: y,
						offsetX: (x - rect.left) / scale - position.x,
						offsetY: (y - rect.top) / scale - position.y,
						plane,
						guide: plane.parentElement?.querySelectorAll<HTMLElement>(
							".atlas-grid-columns i",
						)[level],
						moved: false,
					};
					el.focus({ preventScroll: true });
					el.setPointerCapture(e.pointerId);
					if (e.pointerType !== "mouse")
						hold.current = setTimeout(() => openMenu(x, y), 510);
				}}
				onPointerMove={(e) => {
					const d = drag.current;
					if (
						!d ||
						e.pointerId !== d.id ||
						(!d.moved &&
							Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4)
					)
						return;
					clearTimeout(hold.current);
					d.moved = true;
					const next = point(e.clientX, e.clientY, d);
					e.currentTarget.style.transform =
						"translate(" +
						(next.x - position.x) +
						"px," +
						(next.y - position.y) +
						"px)";
					d.guide?.style.setProperty(
						"--guide-x",
						atlasGuideColumn(next.x) + "px",
					);
					if (locked) onPreview(next);
				}}
				onPointerUp={(endEvent) => end(endEvent)}
				onPointerCancel={(e) => end(e, true)}
				onLostPointerCapture={(e) => end(e, true)}
			>
				<strong title={name}>{name}</strong>
				<span>{count}</span>
				{editable && locked && (
					<LockKeyhole size={12} aria-label="已锁定整组" />
				)}
			</div>
			{editable && menu && (
				<Popover.Root
					open
					onOpenChange={(open) => {
						if (!open) setMenu(null);
					}}
				>
					<Popover.Anchor
						virtualRef={{
							current: {
								getBoundingClientRect: () => new DOMRect(menu.x, menu.y, 1, 1),
							},
						}}
					/>
					<Popover.Portal>
						<Popover.Content
							className="atlas-actions"
							align="start"
							sideOffset={4}
							collisionPadding={8}
							aria-label="等级操作"
							onInteractOutside={(event) => {
								const target = event.target;
								if (target instanceof Node && element.current?.contains(target))
									event.preventDefault();
							}}
							onCloseAutoFocus={(e) => {
								e.preventDefault();
								element.current?.focus({ preventScroll: true });
							}}
						>
							<strong>{name}</strong>
							<button
								type="button"
								onClick={() => {
									toggleLock();
									setMenu(null);
									element.current?.focus({ preventScroll: true });
								}}
							>
								{locked ? <LockKeyholeOpen /> : <LockKeyhole />}
								{locked ? "解除整组锁定" : "锁定整组"}
							</button>
						</Popover.Content>
					</Popover.Portal>
				</Popover.Root>
			)}
		</>
	);
}
