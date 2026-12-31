import { focusOnMount } from "@/lib/focus-on-mount";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useWebSocketContext } from "@/hooks/use-websocket-context";
import { useLoginUser } from "@/hooks/use-login-user";
import { requestJson } from "@/lib/request-json";
import { onSessionEnded } from "../../../shared/session-ended";
import {
	readCookie,
	SESSION_EXPIRED_EVENT,
} from "../../../shared/session-renewal";
import {
	atlasLevels,
	nextLevelName,
	levelNameError,
	hopKey,
	edgeKey,
	sameHop,
	connectAtlasTargets,
	insertAtlasRelay,
	type AtlasSettings,
	type AtlasProbeMode,
	type AtlasHop,
	type AtlasPosition,
} from "../../../shared/link-atlas";
import {
	AtlasTools,
	traceAtlas,
	isFault,
	wireID,
} from "@/components/AtlasTools";
import AtlasRemoveLevel from "@/components/AtlasRemoveLevel";
import { atlasHeadingX, atlasColumnX } from "@/lib/atlas-routing";
import { relayStats } from "@/components/AtlasDiagram";
import AtlasLevelPicker from "@/components/AtlasLevelPicker";
import AtlasMachinePicker from "@/components/AtlasMachinePicker";
import { AtlasLoading } from "@/components/AtlasLoading";
import AtlasDiagram, {
	readingText,
	type AtlasData,
	type AtlasPoint,
	type Reading,
} from "@/components/AtlasDiagram";
import AtlasScrollZipper from "@/components/AtlasScrollZipper";
import "./link-atlas.css";

const settingsUrl = "/api/v1/setting/link-atlas";
const pending: Reading = { status: "pending" };
const empty: AtlasData = {
	enabled: false,
	levels: atlasLevels,
	nodes: [],
	links: [],
};
export default function LinkAtlas() {
	const { viewer, isAdmin } = useLoginUser();
	return <AtlasPage key={viewer} viewer={viewer} admin={isAdmin} />;
}
function automaticColumnX(graph: AtlasSettings, level: number) {
	const group = graph.nodes
		.filter((n) => n.level === level)
		.map((n) => ({ position: graph.positions?.[hopKey(n)] }));
	return atlasHeadingX(group, atlasColumnX(level));
}
function AtlasPage({ viewer, admin }: { viewer: number; admin: boolean }) {
	const client = useQueryClient();
	const inspector = useRef<HTMLElement>(null);
	const viewport = useRef<HTMLDivElement>(null);
	const { lastData } = useWebSocketContext();
	// React Query can reconcile its initial observer after the document shell has
	// handed off. Capture this visit's public seed before that shell is removed.
	const [initialData] = useState(() => {
		const boot = document.getElementById("atlas-firstpaint") as
			| (HTMLElement & { atlasPublicSnapshot?: AtlasData })
			| null;
		const graph = !viewer && boot?.atlasPublicSnapshot;
		return graph ? { data: { ...graph, receivedAt: Date.now() } } : undefined;
	});
	const live = useQuery({
		queryKey: ["link-atlas", viewer],
		initialData,
		queryFn: async ({ signal }) => {
			const response = await requestJson<{ data: AtlasData }>(
				"/api/v1/link-atlas",
				signal,
			);
			return {
				...response,
				data: { ...response.data, receivedAt: Date.now() },
			};
		},
		refetchInterval: 4000,
		refetchIntervalInBackground: false,
		gcTime: 0,
		retry: 1,
	});
	const [draft, setDraft] = useState<AtlasSettings | null>(null),
		[busy, setBusy] = useState(false),
		[msg, setMsg] = useState(""),
		[selected, select] = useState("");
	const [level, setLevel] = useState(1),
		[machines, setMachines] = useState<string[]>([]),
		[expired, setExpired] = useState(false);
	const [snapToGrid, setSnapToGrid] = useState(true);
	const locksKey = "ddnezha.atlas.locked-levels." + viewer;
	const [lockedLevels, setLockedLevels] = useState<Set<string>>(new Set());
	function toggleLock(name: string) {
		setLockedLevels((names) => {
			const next = new Set(names);
			if (next.has(name)) next.delete(name);
			else next.add(name);
			return next;
		});
	}
	const [pickedLine, setPickedLine] = useState("");
	const [via, setVia] = useState("");
	// During an edit, moving a single card must not move the alignment reference.
	const [editColumns, setEditColumns] = useState<number[]>([]);
	const [start, setStart] = useState(""),
		[end, setEnd] = useState(""),
		[faultOnly, setFault] = useState(false);
	const [removingLevel, setRemovingLevel] = useState(false);
	const [levelEditor, setLevelEditor] = useState<{
		mode: "add" | "rename";
		name: string;
	} | null>(null);
	useEffect(() => {
		const clear = () => {
			if (viewer) {
				setExpired(true);
				setDraft(null);
				void client.cancelQueries({ queryKey: ["link-atlas", viewer] });
				client.removeQueries({ queryKey: ["link-atlas", viewer] });
			}
		};
		const un = onSessionEnded(clear);
		window.addEventListener(SESSION_EXPIRED_EVENT, clear);
		return () => {
			un();
			window.removeEventListener(SESSION_EXPIRED_EVENT, clear);
		};
	}, [client, viewer]);
	const telemetry =
		live.isError || expired ? empty : (live.data?.data ?? empty);
	const data = useMemo<AtlasData>(() => {
		if (!draft) return telemetry;
		const choices = new Map(draft.choices.map((c) => [c.machine, c]));
		const readings = new Map(telemetry.nodes.map((n) => [n.id, n]));
		const reports = new Map(lastData?.servers.map((s) => [s.id, s]));
		const ids = new Map(telemetry.nodes.map((n) => [n.key, n.id]));
		const samples = new Map<string, Reading>();
		for (const l of telemetry.links) {
			const a = ids.get(l.from),
				b = ids.get(l.to);
			if (a === undefined || b === undefined) continue;
			samples.set(a + ">" + b, l.forward);
			samples.set(b + ">" + a, l.reverse);
		}
		const nodes: AtlasPoint[] = draft.nodes.map((n) => {
			const c = choices.get(n.machine),
				v = readings.get(c?.id ?? -1);
			const ws = reports.get(c?.id ?? -1);
			const online =
				ws && lastData
					? lastData.now - Date.parse(ws.last_active) <= 30000
					: (v?.online ?? false);
			return {
				key: hopKey(n),
				id: c?.id ?? 0,
				name: c?.name ?? "已移除机器",
				level: n.level,
				position: draft.positions?.[hopKey(n)],
				probeMode: draft.probe_modes?.[n.machine] ?? "both",
				online,
				up: ws?.state?.net_out_speed ?? v?.up ?? 0,
				down: ws?.state?.net_in_speed ?? v?.down ?? 0,
			};
		});
		function sample(
			src: string,
			dst: string,
			a: number | undefined,
			b: number | undefined,
		) {
			if (
				draft?.probe_modes?.[src] === "receive" ||
				draft?.probe_modes?.[dst] === "send"
			)
				return { status: "not_enabled" };
			const value = samples.get(a + ">" + b);
			return value?.status === "not_enabled" ? pending : (value ?? pending);
		}
		const pub = new Map(draft.nodes.map((n, i) => [hopKey(n), nodes[i].id]));
		return {
			enabled: draft.enabled,
			observed_at: telemetry.observed_at,
			receivedAt: telemetry.receivedAt,
			levels: draft.levels,
			relays: draft.relays?.map((path) => path.map(hopKey)),
			heading_positions: Object.fromEntries(
				draft.levels.map((_, i) => [
					i,
					draft.heading_positions?.[i] ?? {
						x: editColumns[i] ?? atlasColumnX(i),
						y: 16,
					},
				]),
			),
			nodes,
			links: draft.links.map((l) => {
				const from = hopKey(l.from),
					to = hopKey(l.to),
					a = pub.get(from),
					b = pub.get(to);
				return {
					from,
					to,
					color: draft.colors?.[edgeKey(l)],
					forward: sample(l.from.machine, l.to.machine, a, b),
					reverse: sample(l.to.machine, l.from.machine, b, a),
				};
			}),
		};
	}, [draft, telemetry, lastData, editColumns]);
	const focused = useMemo(() => {
		const from = data.nodes.some((n) => n.key === start) ? start : "";
		if (!from && !faultOnly) return null;
		const lines = from ? traceAtlas(data, from, end, via) : data.links;
		return new Set((faultOnly ? lines.filter(isFault) : lines).map(wireID));
	}, [data, start, end, via, faultOnly]);
	const byKey = new Map(data.nodes.map((n) => [n.key, n]));
	const current = byKey.get(selected);
	const scoped = focused
		? data.links.filter((l) => focused.has(wireID(l)))
		: data.links;
	const shown = current
		? scoped.filter((l) => l.from === selected || l.to === selected)
		: pickedLine && data.links.some((l) => l.from + ">" + l.to === pickedLine)
			? scoped.filter((l) => wireID(l) === pickedLine)
			: scoped;
	function wireChange(key: string, value: string | null) {
		if (!draft) return;
		const colors = { ...draft.colors };
		if (value) colors[key] = value;
		else delete colors[key];
		if (value === null) {
			modify({ colors, links: draft.links.filter((l) => edgeKey(l) !== key) });
			setPickedLine("");
		} else modify({ colors });
	}
	function modify(v: Partial<AtlasSettings>) {
		if (draft) {
			const next = { ...draft, ...v };
			if (v.nodes && next.probe_modes) {
				const machines = new Set(v.nodes.map((n) => n.machine));
				next.probe_modes = Object.fromEntries(
					Object.entries(next.probe_modes).filter(([key]) => machines.has(key)),
				);
			}
			if (v.links) {
				const valid = new Set(v.links.map(edgeKey));
				next.relays = (next.relays ?? []).filter((path) =>
					path.every(
						(n, i) =>
							i === 0 || valid.has(edgeKey({ from: path[i - 1], to: n })),
					),
				);
				next.colors = Object.fromEntries(
					Object.entries(next.colors ?? {}).filter(([k]) => valid.has(k)),
				);
			}
			setDraft(next);
			setMsg("");
		}
	}
	function insertRelay(wire: string, target: string) {
		if (!draft) return;
		try {
			const patch = insertAtlasRelay(draft, wire, target);
			const edge = draft.links.find((l) => edgeKey(l) === wire)!;
			modify(patch);
			setStart(hopKey(edge.from));
			setEnd(hopKey(edge.to));
			setVia(target);
			setFault(false);
			setPickedLine("");
			select("");
		} catch (e) {
			setMsg(e instanceof Error ? e.message : "无法插入中转");
		}
	}
	function connect(from: string, targets: string[]) {
		if (!draft) return "请进入编辑模式";
		try {
			const links = connectAtlasTargets(draft, from, targets);
			modify({ links });
			select(from);
			return "";
		} catch (e) {
			const error = e instanceof Error ? e.message : "连接失败";
			setMsg(error);
			return error;
		}
	}
	const existing = new Set(
		draft?.nodes.filter((n) => n.level === level).map((n) => n.machine),
	);
	function add() {
		if (!draft) return;
		const additions = machines
			.filter((id) => !existing.has(id))
			.map((machine) => ({ machine, level }));
		if (additions.length + draft.nodes.length > 256) {
			setMsg("最多支持 256 个节点，请减少所选机器");
			return;
		}
		if (additions.length) {
			modify({ nodes: [...draft.nodes, ...additions] });
			select(hopKey(additions[0]));
		}
		setMachines([]);
	}
	function setProbeMode(key: string, mode: AtlasProbeMode) {
		const node = draft?.nodes.find((n) => hopKey(n) === key);
		if (!draft || !node) return;
		const probe_modes = { ...draft.probe_modes };
		if (mode === "both") delete probe_modes[node.machine];
		else probe_modes[node.machine] = mode;
		modify({ probe_modes });
	}
	function placeHeading(
		level: number,
		position: AtlasPosition | null,
		members?: Record<string, AtlasPosition>,
	) {
		if (!draft) return;
		const heading_positions = { ...draft.heading_positions };
		if (position) heading_positions[level] = position;
		else {
			delete heading_positions[level];
			setEditColumns((xs) => {
				const next = [...xs];
				next[level] = automaticColumnX(draft, level);
				return next;
			});
		}
		modify(
			members
				? { heading_positions, positions: { ...draft.positions, ...members } }
				: { heading_positions },
		);
	}
	function place(key: string, position: AtlasPosition | null) {
		if (!draft) return;
		const positions = { ...draft.positions };
		if (position) positions[key] = position;
		else delete positions[key];
		modify({ positions });
	}
	function remove(key: string) {
		if (!draft) return;
		const positions = { ...draft.positions };
		delete positions[key];
		modify({
			positions,
			nodes: draft.nodes.filter((n) => hopKey(n) !== key),
			links: draft.links.filter(
				(l) => hopKey(l.from) !== key && hopKey(l.to) !== key,
			),
		});
		select("");
	}
	function moveLevel(key: string, next: number) {
		if (!draft) return;
		const prior = draft.nodes.find((n) => hopKey(n) === key);
		if (!prior || prior.level === next) return;
		const moved = { ...prior, level: next };
		if (draft.nodes.some((n) => sameHop(n, moved))) {
			setMsg("这台机器已在目标等级");
			return;
		}
		const replace = (n: AtlasHop) => (sameHop(n, prior) ? moved : n);
		const positions = { ...draft.positions };
		delete positions[key];
		const links = draft.links.map((l) => ({
			from: replace(l.from),
			to: replace(l.to),
		}));
		const colors: Record<string, string> = {};
		draft.links.forEach((old, i) => {
			const color = draft.colors?.[edgeKey(old)];
			if (color) colors[edgeKey(links[i])] = color;
		});
		modify({
			positions,
			colors,
			relays: draft.relays?.map((path) => path.map(replace)),
			nodes: draft.nodes.map(replace),
			links,
		});
		setPickedLine("");
		select(hopKey(moved));
	}
	function applyLevelName() {
		if (!draft || !levelEditor) return;
		const name = levelEditor.name.trim();
		const rename = levelEditor.mode === "rename";
		const error = levelNameError(
			draft.levels,
			name,
			rename ? level : undefined,
		);
		if (error) {
			setMsg(error);
			return;
		}
		if (rename) {
			if (lockedLevels.has(draft.levels[level]))
				setLockedLevels((names) => {
					const next = new Set(names);
					next.delete(draft.levels[level]);
					next.add(name);
					return next;
				});
			modify({ levels: draft.levels.map((n, i) => (i === level ? name : n)) });
		} else {
			modify({ levels: [...draft.levels, name] });
			setMachines([]);
			setLevel(draft.levels.length);
		}
		setLevelEditor(null);
	}
	function closeLevelEditor() {
		setRemovingLevel(false);
		setLevelEditor(null);
		setMsg("");
	}
	async function edit() {
		setPickedLine("");
		setBusy(true);
		setMsg("");
		try {
			const r = await requestJson<{ data: AtlasSettings }>(settingsUrl);
			setEditColumns(
				(r.data.levels ?? atlasLevels).map((_, i) =>
					automaticColumnX(r.data, i),
				),
			);
			setDraft({
				...r.data,
				levels: r.data.levels ?? atlasLevels,
				choices: r.data.choices ?? [],
			});
			const toDraft = (key: string) => {
				const machine = r.data.nodes.find((n) =>
					r.data.choices.some(
						(c) => c.machine === n.machine && n.level + "-" + c.id === key,
					),
				);
				return machine ? hopKey(machine) : "";
			};
			setStart(toDraft(start));
			setEnd(toDraft(end));
			setVia(toDraft(via));
			setRemovingLevel(false);
			setSnapToGrid(true);
			let locks: unknown;
			try {
				locks = JSON.parse(localStorage.getItem(locksKey) ?? "[]");
			} catch {}
			setLockedLevels(
				new Set(
					(r.data.levels ?? atlasLevels).filter(
						(n) => Array.isArray(locks) && locks.includes(n),
					),
				),
			);
			setLevel(Math.min(1, (r.data.levels ?? atlasLevels).length - 1));
			setLevelEditor(null);
			setMachines([]);
			select("");
		} catch {
			setMsg("请先进入管理后台验证，再打开编辑模式。");
		} finally {
			setBusy(false);
		}
	}
	async function save() {
		if (!draft) return;
		setBusy(true);
		try {
			const res = await fetch(settingsUrl, {
				method: "PUT",
				headers: {
					"Content-Type": "application/json",
					"X-CSRF-Token": readCookie("nz-csrf"),
				},
				body: JSON.stringify({
					revision: draft.revision,
					enabled: draft.enabled,
					levels: draft.levels,
					heading_positions: draft.heading_positions ?? {},
					probe_modes: draft.probe_modes ?? {},
					nodes: draft.nodes,
					positions: draft.positions ?? {},
					relays: draft.relays ?? [],
					colors: draft.colors ?? {},
					links: draft.links,
				}),
			});
			if (!res.ok) throw Error("保存失败，请检查管理会话");
			const body = await res.json();
			if (!body.success) throw Error(body.error || "保存失败");
			// Editor keys contain UUIDs; the viewer uses only the public display IDs.
			const viewKey = (key: string) => {
				const n = draft.nodes.find((n) => hopKey(n) === key);
				const c = n && draft.choices.find((c) => c.machine === n.machine);
				return n && c ? n.level + "-" + c.id : "";
			};
			try {
				localStorage.setItem(locksKey, JSON.stringify([...lockedLevels]));
			} catch {}
			await live.refetch();
			setStart(viewKey(start));
			setEnd(viewKey(end));
			setVia(viewKey(via));
			setDraft(null);
			select("");
			setPickedLine("");
			setMsg("线路已保存");
		} catch (e) {
			setMsg(e instanceof Error ? e.message : "保存失败");
		} finally {
			setBusy(false);
		}
	}
	const fmtAt = (v: Reading) =>
		v.at
			? new Date(v.at).toLocaleTimeString([], {
					hour: "2-digit",
					minute: "2-digit",
					second: "2-digit",
				})
			: "";
	if (!draft && !expired && live.isPending) return <AtlasLoading />;
	return (
		<section
			className="atlas-shell"
			data-dense={
				data.nodes.length >= 40 || data.links.length >= 64 || undefined
			}
			aria-label="链路星图"
			data-atlas-ready={!!draft || !live.isPending}
		>
			<header className="atlas-head">
				<div>
					<Link to="/" className="atlas-back">
						← 返回首页
					</Link>
					<h1>链路星图</h1>
				</div>
				<div className="atlas-head-right">
					<span>{new Set(data.nodes.map((n) => n.id)).size} 台机器</span>
					<span>{data.links.length} 条链路</span>
					{admin && !draft && !expired && (
						<button disabled={busy} onClick={edit}>
							编辑模式
						</button>
					)}
				</div>
			</header>
			{!live.isPending && !expired && !live.isError && (
				<AtlasTools
					data={data}
					viewer={viewer}
					start={byKey.has(start) ? start : ""}
					end={byKey.has(end) ? end : ""}
					faultOnly={faultOnly}
					via={via}
					setVia={setVia}
					setStart={(v) => {
						setStart(v);
						setVia("");
					}}
					setEnd={(v) => {
						setEnd(v);
						setVia("");
					}}
					setFault={setFault}
					edit={!!draft}
				/>
			)}
			{draft && admin && !expired && (
				<fieldset className="atlas-edit" disabled={busy}>
					<label>
						<input
							type="checkbox"
							checked={draft.enabled}
							onChange={(e) => modify({ enabled: e.target.checked })}
						/>{" "}
						启用互测
					</label>
					<label className="atlas-grid-toggle">
						<input
							type="checkbox"
							role="switch"
        aria-checked={snapToGrid}
							checked={snapToGrid}
							onChange={(event) => setSnapToGrid(event.currentTarget.checked)}
						/>
						网格吸附
					</label>
					<AtlasLevelPicker
						levels={draft.levels}
						value={level}
						label="层级"
						onChange={(i) => {
							setLevel(i);
							setMachines([]);
							closeLevelEditor();
						}}
						onResetHeading={
							!lockedLevels.has(draft.levels[level]) &&
							draft.heading_positions?.[level]
								? () => placeHeading(level, null)
								: undefined
						}
						canDelete={
							draft.levels.length > 1 ||
							draft.nodes.some((n) => n.level === level)
						}
						onDelete={() => {
							setLevelEditor(null);
							setMsg("");
							setRemovingLevel(true);
						}}
						onEditName={(mode) => {
							setRemovingLevel(false);
							setLevelEditor({
								mode,
								name:
									mode === "rename"
										? draft.levels[level]
										: nextLevelName(draft.levels),
							});
							setMsg("");
						}}
					/>
					{removingLevel && (
						<AtlasRemoveLevel
							key={level}
							draft={draft}
							level={level}
							onCancel={closeLevelEditor}
							onApply={(next, selectedLevel) => {
								setDraft(next);
								setLockedLevels(
									(names) =>
										new Set(
											[...names].filter(
												(name) =>
													next.levels.includes(name) &&
													name !== draft.levels[level],
											),
										),
								);
								setEditColumns(
									next.levels.map((_, i) => automaticColumnX(next, i)),
								);
								setLevel(selectedLevel);
								setMachines([]);
								select("");
								setPickedLine("");
								setStart("");
								setEnd("");
								closeLevelEditor();
							}}
						/>
					)}
					{levelEditor && (
						<div className="atlas-level-add">
							<input
								key={levelEditor.mode}
								aria-label={
									levelEditor.mode === "rename" ? "等级新名称" : "新等级名称"
								}
								ref={focusOnMount}
								value={levelEditor.name}
								onFocus={(e) => e.currentTarget.select()}
								onChange={(e) => {
									setMsg("");
									setLevelEditor({
										...levelEditor,
										name: e.currentTarget.value,
									});
								}}
								onKeyDown={(e) => {
									if (e.nativeEvent.isComposing) return;
									if (e.key === "Enter") {
										e.preventDefault();
										applyLevelName();
									}
									if (e.key === "Escape") closeLevelEditor();
								}}
							/>
							<button type="button" onClick={applyLevelName}>
								{levelEditor.mode === "rename" ? "确认改名" : "确认添加"}
							</button>
							<button type="button" onClick={closeLevelEditor}>
								{levelEditor.mode === "rename" ? "取消改名" : "取消添加"}
							</button>
						</div>
					)}
					<AtlasMachinePicker
						choices={draft.choices}
						value={machines}
						existing={existing}
						onAdd={add}
						onChange={setMachines}
					/>
					<button disabled={!machines.length} onClick={add}>
						加入该级
					</button>
					{current && (
						<button onClick={() => remove(selected)}>移除所选节点</button>
					)}
					<button
						className="atlas-save"
						disabled={levelEditor !== null || removingLevel}
						onClick={save}
					>
						保存线路
					</button>
					<button
						onClick={() => {
							setDraft(null);
							setStart("");
							setEnd("");
							setVia("");
							setPickedLine("");
							select("");
							setMsg("");
						}}
					>
						取消
					</button>
				</fieldset>
			)}
			{msg && (
				<p role="status" className="atlas-message">
					{msg}
				</p>
			)}
			{!draft && (live.isError || expired) ? (
				<p className="atlas-empty">
					{expired ? "登录已过期" : "星图读取失败"}{" "}
					{live.isError && (
						<button onClick={() => void live.refetch()}>重试</button>
					)}
				</p>
			) : !data.nodes.length ? (
				<p className="atlas-empty">
					{draft
						? "选择机器加入星图，然后拖动端点连线。"
						: data.enabled
							? "暂无可见的星图节点"
							: "链路星图尚未启用"}
				</p>
			) : (
				<div className="atlas-layout">
					<div className="atlas-map-pane">
						<AtlasScrollZipper />
						<AtlasDiagram
							viewport={viewport}
							data={data}
							editable={!!draft && admin && !busy}
							snapToGrid={snapToGrid}
							lockedLevels={lockedLevels}
							onToggleLock={toggleLock}
							selected={selected}
							onSelect={(key) => {
								setPickedLine("");
								select(key);
							}}
							connect={connect}
							focused={focused}
							onPlace={place}
							onPlaceHeading={placeHeading}
							onProbeMode={setProbeMode}
							onInsertRelay={insertRelay}
							onLevel={moveLevel}
							onRemove={remove}
							onWireChange={wireChange}
							pickWire={(key) => {
								setPickedLine(key);
								select("");
							}}
							pickedWire={pickedLine}
						/>
						<AtlasScrollZipper target={viewport} region="canvas" />
					</div>
					<div className="atlas-inspector-pane">
						<aside id="atlas-link-list" ref={inspector} className="atlas-inspector">
							<div className="atlas-inspector-body">
								{pickedLine &&
									data.relays
										?.filter((path) =>
											path.some(
												(n, i) => i > 0 && path[i - 1] + ">" + n === pickedLine,
											),
										)
										.map((path) => (
											<div className="atlas-route-summary" key={path.join(">")}>
												<strong>
													中转 · {path.map((k) => byKey.get(k)?.name).join(" → ")}
												</strong>
												<small>{relayStats(path, data.links)}</small>
											</div>
										))}
								<div className="atlas-inspector-head">
									<h2>
										{current?.name ??
											(pickedLine && shown.length === 1 ? "所选连线" : "全部链路")}
									</h2>
									{(current || pickedLine) && (
										<button
											onClick={() => {
												select("");
												setPickedLine("");
											}}
										>
											显示全部
										</button>
									)}
								</div>
								{!shown.length && <p className="atlas-sub">暂无连接</p>}
								{shown.map((l) => (
									<article key={l.from + ":" + l.to}>
										<header>
											<span>{byKey.get(l.from)?.name}</span>
											<b> → </b>
											<span>{byKey.get(l.to)?.name}</span>
										</header>
										{(
											[
												["正向", l.forward],
												["反向", l.reverse],
											] as const
										).map(([dir, r]) => (
											<div className="atlas-measure" key={dir}>
												<span>
													{dir} {r.family ?? ""}
												</span>
												<strong data-status={r.status}>{readingText(r)}</strong>
												<time>{fmtAt(r)}</time>
											</div>
										))}
										{draft && (
											<button
												className="atlas-cut"
												onClick={() => wireChange(l.from + ">" + l.to, null)}
											>
												移除连接
											</button>
										)}
									</article>
								))}
							</div>
						</aside>
						<AtlasScrollZipper target={inspector} region="list" />
					</div>
				</div>
			)}
		</section>
	);
}
