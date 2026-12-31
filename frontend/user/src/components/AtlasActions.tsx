import { useId, useState } from "react";
import { createPortal } from "react-dom";
import * as Popover from "@radix-ui/react-popover";
import { Cable, Check, ExternalLink, RotateCcw, Trash2 } from "lucide-react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {
	ArrowLeft,
	ArrowLeftRight,
	ArrowRight,
	ChevronDown,
} from "lucide-react";
import AtlasConnectionPicker from "./AtlasConnectionPicker";
import AtlasLevelPicker from "./AtlasLevelPicker";
import { Link } from "react-router-dom";
import type { AtlasProbeMode } from "../../../shared/link-atlas";
import type { AtlasLine, AtlasPoint } from "./AtlasDiagram";

const wirePresets = [
	["青绿", "#188c87"],
	["紫色", "#8754d0"],
	["海蓝", "#3478cf"],
	["青蓝", "#1496aa"],
	["琥珀", "#ba800d"],
	["橙色", "#d16b35"],
	["玫红", "#c74767"],
	["石板灰", "#66758b"],
] as const;

export type Target = {
	kind: "node" | "wire";
	key: string;
	x: number;
	y: number;
	trigger: Element;
};
export function AtlasActions({
	target,
	node,
	probeMode,
	insertRelay,
	connectTo,
	links,
	line,
	levels,
	nodes,
	close,
	start,
	reset,
	move,
	remove,
	wire,
}: {
	target: Target;
	node?: AtlasPoint;
	probeMode: (mode: AtlasProbeMode) => void;
	insertRelay: (target: string) => void;
	connectTo: (targets: string[]) => string;
	links: AtlasLine[];
	line?: AtlasLine;
	levels: string[];
	nodes: AtlasPoint[];
	close: () => void;
	start: () => void;
	reset: () => void;
	move: (i: number) => void;
	remove: () => void;
	wire: (color: string | null) => void;
}) {
	const paletteId = useId();
	const [choosing, setChoosing] = useState(false);
	const [color, setColor] = useState(
		line?.color ||
			(nodes.find((n) => n.key === line?.from)?.level ===
			nodes.find((n) => n.key === line?.to)?.level
				? "#8754d0"
				: "#188c87"),
	);
	const act = (fn: () => void) => {
		fn();
		close();
	};
	return createPortal(
		<Popover.Root
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<Popover.Anchor
				style={{
					position: "fixed",
					left: target.x,
					top: target.y,
					width: 1,
					height: 1,
					pointerEvents: "none",
				}}
			/>
			<Popover.Portal>
				<Popover.Content
					className="atlas-actions"
					aria-label={node ? "节点操作" : "连线操作"}
					sideOffset={3}
					align="start"
					collisionPadding={8}
					onInteractOutside={(event) => {
						const interacting = event.target;
						if (
							interacting instanceof Node &&
							target.trigger.contains(interacting)
						)
							event.preventDefault();
					}}
					onCloseAutoFocus={(e) => {
						e.preventDefault();
						if (
							target.trigger instanceof HTMLElement &&
							target.trigger.isConnected
						)
							target.trigger.focus({ preventScroll: true });
					}}
				>
					{node && !choosing && (
						<>
							<strong>{node.name}</strong>
							<div className="atlas-level-row">
								<span>移到等级</span>
								<AtlasLevelPicker
									label="移到等级"
									levels={levels}
									value={node.level}
									onChange={(i) => act(() => move(i))}
									disabledLevel={(i) =>
										i === node.level ||
										nodes.some((n) => n.id === node.id && n.level === i)
									}
								/>
							</div>
							<div className="atlas-level-row">
								<span>检测设置</span>
								<ProbeModeMenu
									value={node.probeMode ?? "both"}
									onChange={probeMode}
								/>
							</div>
							<button onClick={() => act(start)}>
								<Cable />
								从这里连线
							</button>
							<button type="button" onClick={() => setChoosing(true)}>
								<Cable />
								连线到其他机器
							</button>
							<Link
								to={"/server/" + node.id}
								target="_blank"
								rel="noopener"
								onClick={close}
							>
								<ExternalLink />
								查看机器详情
							</Link>
							<button disabled={!node.position} onClick={() => act(reset)}>
								<RotateCcw />
								恢复自动排列
							</button>
							<button className="atlas-danger" onClick={() => act(remove)}>
								<Trash2 />
								从星图移除
							</button>
						</>
					)}
					{node && choosing && (
						<AtlasConnectionPicker
							source={node}
							levels={levels}
							nodes={nodes}
							links={links}
							cancel={() => setChoosing(false)}
							submit={(keys) => {
								const error = connectTo(keys);
								if (!error) close();
								return error;
							}}
						/>
					)}
					{line && (
						<>
							<strong>连线操作</strong>
							<label>
								插入中转
								<select
									aria-label="中转机器"
									value=""
									onChange={(e) => {
										const key = e.currentTarget.value;
										if (key) act(() => insertRelay(key));
									}}
								>
									<option value="">选择机器</option>
									{nodes
										.filter(
											(n) =>
												!nodes.some(
													(end) =>
														(end.key === line.from || end.key === line.to) &&
														end.id === n.id,
												),
										)
										.map((n) => (
											<option key={n.key} value={n.key}>
												{n.name}
											</option>
										))}
								</select>
							</label>
							<label>
								连线颜色
								<input
									type="color"
									list={paletteId}
									aria-label="连线颜色"
									value={color}
									onChange={(e) => setColor(e.target.value)}
								/>
							</label>
							<fieldset
								className="atlas-swatches"

								aria-label="预设连线颜色"
							>
								<datalist id={paletteId}>
									{wirePresets.map(([name, hex]) => (
										<option key={hex} value={hex} label={name} />
									))}
								</datalist>
								{wirePresets.map(([name, hex]) => {
									const selected = color.toLowerCase() === hex;
									return (
										<button
											type="button"
											key={hex}
											aria-label={name}
											title={name + " " + hex}
											aria-pressed={selected}
											onClick={() => setColor(hex)}
										>
											<i style={{ backgroundColor: hex }}>
												{selected && (
													<Check aria-hidden="true" size={14} strokeWidth={3} />
												)}
											</i>
										</button>
									);
								})}
							</fieldset>
							<button onClick={() => act(() => wire(color))}>应用颜色</button>
							<button
								disabled={!line.color}
								onClick={() => act(() => wire(""))}
							>
								恢复默认颜色
							</button>
							<button
								className="atlas-danger"
								onClick={() => act(() => wire(null))}
							>
								删除这条连线
							</button>
						</>
					)}
				</Popover.Content>
			</Popover.Portal>
		</Popover.Root>,
		document.body,
	);
}

const probeOptions = [
	{ value: "both", title: "互相 · 双向检测", icon: ArrowLeftRight },
	{ value: "send", title: "正向 · 本机发起", icon: ArrowRight },
	{ value: "receive", title: "反向 · 对端发起", icon: ArrowLeft },
] as const;
function ProbeModeMenu({
	value,
	onChange,
}: {
	value: AtlasProbeMode;
	onChange: (value: AtlasProbeMode) => void;
}) {
	const current =
		probeOptions.find((option) => option.value === value) ?? probeOptions[0];
	return (
		<Menu.Root modal={false}>
			<Menu.Trigger
				type="button"
				className="atlas-level-trigger"
				aria-label="检测设置"
			>
				<current.icon aria-hidden="true" />
				<span>{current.title}</span>
				<ChevronDown aria-hidden="true" />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Content
					className="atlas-level-menu atlas-probe-options"
					aria-label="检测方向"
					align="end"
					sideOffset={5}
					collisionPadding={8}
				>
					<Menu.RadioGroup
						value={value}
						onValueChange={(key) => {
							const option = probeOptions.find((item) => item.value === key);
							if (option) onChange(option.value);
						}}
					>
						{probeOptions.map((option) => (
							<Menu.RadioItem
								key={option.value}
								value={option.value}
								className="atlas-level-option"
							>
								<option.icon aria-hidden="true" />
								<span>{option.title}</span>
								<Menu.ItemIndicator>
									<Check aria-hidden="true" />
								</Menu.ItemIndicator>
							</Menu.RadioItem>
						))}
					</Menu.RadioGroup>
				</Menu.Content>
			</Menu.Portal>
		</Menu.Root>
	);
}
