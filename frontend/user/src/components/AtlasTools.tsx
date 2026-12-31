import { atlasWireState } from "@/lib/atlas-routing";
import { formatSpeed } from "@appearance/site/format-speed";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { requestJson } from "@/lib/request-json";
import { readingText, type AtlasData, type AtlasLine } from "./AtlasDiagram";

export const wireID = (l: AtlasLine) => l.from + ">" + l.to;
export const isFault = (l: AtlasLine) =>
	atlasWireState(l.forward.status, l.reverse.status) === "bad";
export function traceAtlas(
	data: AtlasData,
	start: string,
	end: string,
	via = "",
): AtlasLine[] {
	const saved = data.relays?.find(
		(path) =>
			path[0] === start &&
			path[path.length - 1] === end &&
			(!via || path.slice(1, -1).includes(via)),
	);
	if (saved) {
		const edges = new Map(data.links.map((l) => [wireID(l), l]));
		return saved
			.slice(1)
			.map((to, i) => edges.get(saved[i] + ">" + to))
			.filter((l): l is AtlasLine => !!l);
	}
	if (start && end && via && via !== start && via !== end) {
		const a = traceAtlas(data, start, via),
			b = traceAtlas(data, via, end);
		if (!a.length || !b.length) return [];
		const visited = new Set([start, ...a.map((l) => l.to)]);
		return b.some((l) => visited.has(l.to)) ? [] : [...a, ...b];
	}
	const adjacency = new Map<string, AtlasLine[]>();
	for (const l of data.links) {
		const list = adjacency.get(l.from) ?? [];
		list.push(l);
		adjacency.set(l.from, list);
	}
	const visited = new Set([start]),
		queue = [start],
		previous = new Map<string, AtlasLine>();
	for (let i = 0; i < queue.length; i++) {
		for (const l of adjacency.get(queue[i]) ?? []) {
			if (visited.has(l.to)) continue;
			visited.add(l.to);
			previous.set(l.to, l);
			queue.push(l.to);
		}
	}
	if (!end) return data.links.filter((l) => visited.has(l.from));
	const path: AtlasLine[] = [];
	if (!visited.has(end)) return path;
	let key = end;
	while (key !== start) {
		const link = previous.get(key);
		if (!link) break;
		path.push(link);
		key = link.from;
	}
	return path.reverse();
}

type Hour = { ok: number; total: number };
type History = {
	start: number;
	lines: { from: string; to: string; hours: Hour[] }[];
};
export function AtlasTools({
	data,
	viewer,
	start,
	end,
	faultOnly,
	setStart,
	setEnd,
	via,
	setVia,
	setFault,
	edit,
}: {
	data: AtlasData;
	viewer: number;
	start: string;
	end: string;
	faultOnly: boolean;
	setStart: (v: string) => void;
	setEnd: (v: string) => void;
	via: string;
	setVia: (v: string) => void;
	setFault: (v: boolean) => void;
	edit: boolean;
}) {
	const [matrix, setMatrix] = useState(false);
	const [showRoutes, setShowRoutes] = useState(false);
	const [showIsolated, setShowIsolated] = useState(false);
	const [events, setEvents] = useState<{ at: number; text: string }[]>([]);
	const observed = useRef(new Map<string, string>());
	useEffect(() => {
		if (edit) {
			observed.current.clear();
			return;
		}
		const names = new Map(data.nodes.map((n) => [n.key, n.name]));
		const next = new Map<string, string>(),
			changes: { at: number; text: string }[] = [];
		for (const l of data.links) {
			for (const [from, to, reading] of [
				[l.from, l.to, l.forward],
				[l.to, l.from, l.reverse],
			] as const) {
				const key = from + ">" + to,
					previous = observed.current.get(key);
				next.set(key, reading.status);
				if (previous && previous !== reading.status)
					changes.push({
						at: reading.at ?? Date.now(),
						text:
							names.get(from) +
							" → " +
							names.get(to) +
							" · " +
							readingText(reading),
					});
			}
		}
		observed.current = next;
		if (changes.length) setEvents((old) => [...changes, ...old].slice(0, 40));
	}, [data, edit]);
	const routes = useMemo(() => {
		if (!showRoutes) return [];
		const incoming = new Set(data.links.map((l) => l.to)),
			adj = new Map<string, string[]>();
		for (const l of data.links) {
			const list = adj.get(l.from) ?? [];
			list.push(l.to);
			adj.set(l.from, list);
		}
		const entries = data.nodes.filter(
			(n) => adj.has(n.key) && !incoming.has(n.key),
		);
		const routes: { from: string; to: string; count: number }[] = [];
		for (const source of entries) {
			const queue = [source.key],
				depth = new Map([[source.key, 0]]);
			for (let i = 0; i < queue.length; i++) {
				const from = queue[i],
					hops = depth.get(from)!;
				if (hops && !adj.has(from))
					routes.push({ from: source.key, to: from, count: hops });
				for (const to of adj.get(from) ?? [])
					if (!depth.has(to)) {
						depth.set(to, hops + 1);
						queue.push(to);
					}
			}
		}
		return routes;
	}, [showRoutes, data.nodes, data.links]);
	const history = useQuery({
		queryKey: ["atlas-history", viewer],
		queryFn: ({ signal }) =>
			requestJson<{ data: History }>("/api/v1/link-atlas/history", signal),
		enabled: matrix && !edit,
		staleTime: 30000,
		refetchInterval: matrix && !edit ? 60000 : false,
		gcTime: 0,
	});
	const stats = useMemo(() => {
		const machines = new Map(data.nodes.map((n) => [n.id, n])),
			linked = new Set(data.links.flatMap((l) => [l.from, l.to]));
		let up = 0,
			down = 0,
			online = 0;
		for (const n of machines.values()) {
			if (n.online) {
				online++;
				up += n.up;
				down += n.down;
			}
		}
		return {
			all: machines.size,
			online,
			up,
			down,
			faults: data.links.filter(isFault).length,
			isolated: data.nodes.filter((n) => !linked.has(n.key)),
		};
	}, [data]);
	const names = new Map(data.nodes.map((n) => [n.key, n.name]));
	const readings = history.data?.data;
	const sum = readings?.lines.reduce(
		(r, l) => {
			for (const c of l.hours) {
				r.ok += c.ok;
				r.total += c.total;
			}
			return r;
		},
		{ ok: 0, total: 0 },
	);
	const route = start && end ? traceAtlas(data, start, end, via) : [];
	const sumDirection = (reverse: boolean) => {
		let total = 0;
		for (const l of route) {
			const v = reverse ? l.reverse : l.forward;
			if (v.status !== "ok" || !Number.isFinite(v.ms))
				return (
					(names.get(reverse ? l.to : l.from) ?? "") +
					" → " +
					(names.get(reverse ? l.from : l.to) ?? "") +
					"：" +
					readingText(v)
				);
			if (v.ms === undefined) return "待测";
			total += v.ms;
		}
		return total.toFixed(1) + " ms";
	};
	return (
		<>
			<div className="atlas-telemetry">
				<span>
					在线节点{" "}
					<b>
						{stats.online} / {stats.all}
					</b>
				</span>
				<span>
					总上传 <b>↑ {formatSpeed(stats.up, true, true)}</b>
				</span>
				<span>
					总下载 <b>↓ {formatSpeed(stats.down, true, true)}</b>
				</span>
				<button aria-pressed={faultOnly} onClick={() => setFault(!faultOnly)}>
					异常链路 <b>{stats.faults}</b>
				</button>
				<button
					aria-expanded={matrix && !edit}
					disabled={edit}
					onClick={() => setMatrix(!matrix)}
				>
					24h 可用率矩阵
				</button>
				<select
					aria-label="线路起点"
					value={start}
					onChange={(e) => {
						setStart(e.target.value);
						setEnd("");
					}}
				>
					<option value="">全部入口</option>
					{data.nodes.map((n) => (
						<option key={n.key} value={n.key}>
							{n.name} · {data.levels[n.level]}
						</option>
					))}
				</select>
				{start && (
					<select
						aria-label="线路终点"
						value={end}
						onChange={(e) => setEnd(e.target.value)}
					>
						<option value="">全部下游</option>
						{data.nodes
							.filter((n) => n.key !== start)
							.map((n) => (
								<option key={n.key} value={n.key}>
									{n.name} · {data.levels[n.level]}
								</option>
							))}
					</select>
				)}
				{start && end && (
					<>
						<select
							aria-label="途经机器"
							value={via}
							onChange={(e) => setVia(e.target.value)}
						>
							<option value="">自动选择路径</option>
							{data.nodes
								.filter((n) => n.key !== start && n.key !== end)
								.map((n) => (
									<option key={n.key} value={n.key}>
										{n.name}
									</option>
								))}
						</select>
					</>
				)}
				{start && end && (
					<small role="note" aria-label="全程延迟">
						{route.length
							? [start, ...route.map((l) => l.to)]
									.map((k) => names.get(k))
									.join(" → ") +
								" · " +
								route.length +
								" 段 · 全程延迟（分段 RTT 之和）　→ " +
								sumDirection(false) +
								"　← " +
								sumDirection(true)
							: "无有向路径"}
					</small>
				)}
				{!!stats.isolated.length && (
					<button
						type="button"
						aria-expanded={showIsolated}
						aria-controls="atlas-isolated-list"
						onClick={() => setShowIsolated(!showIsolated)}
					>
						独立节点 · {stats.isolated.length}
					</button>
				)}
				<section className="atlas-zoom" aria-label="画布缩放">
					<button
						type="button"
						aria-label="缩小画布"
						data-atlas-view="out"
						disabled={!data.nodes.length}
					>
						−
					</button>
					<button
						type="button"
						aria-label="复位画布缩放"
						data-atlas-view="reset"
						disabled={!data.nodes.length}
					>
						100%
					</button>
					<button
						type="button"
						aria-label="放大画布"
						data-atlas-view="in"
						disabled={!data.nodes.length}
					>
						＋
					</button>
				</section>
			</div>
			{!!stats.isolated.length && (
				<section
					id="atlas-isolated-list"
					className="atlas-isolated"
					aria-label="独立节点列表"
					hidden={!showIsolated}
				>
					{stats.isolated.map((n) => (
						<span key={n.key}>{n.name}</span>
					))}
				</section>
			)}
			{matrix && !edit && (
				<section className="atlas-matrix" aria-label="24小时可用率矩阵">
					<strong>
						{sum?.total
							? "测量成功率 " + ((100 * sum.ok) / sum.total).toFixed(1) + "%"
							: history.isPending
								? "正在加载"
								: "暂无历史样本"}
					</strong>
					{history.isError && (
						<button onClick={() => void history.refetch()}>
							读取失败，重试
						</button>
					)}
					{readings?.lines.map((l) => (
						<div key={l.from + ">" + l.to}>
							<span>
								{names.get(l.from)} → {names.get(l.to)}
							</span>
							<div className="atlas-hours">
								{l.hours.map((h, i) => (
									<i
										key={i}
										data-state={
											!h.total
												? "none"
												: h.ok === h.total
													? "ok"
													: h.ok === 0
														? "bad"
														: "mixed"
										}
										title={
											new Date(
												(readings.start + i * 3600) * 1000,
											).toLocaleString() +
											" · " +
											(h.total ? h.ok + "/" + h.total + " 成功" : "无样本")
										}
									/>
								))}
							</div>
						</div>
					))}
					<small>最近 24 个整点时段（含当前小时）。灰色表示没有样本。</small>
				</section>
			)}
			{!edit && (
				<div className="atlas-extra">
					<details onToggle={(e) => setShowRoutes(e.currentTarget.open)}>
						<summary>端到端线路</summary>
						{showRoutes &&
							(routes.length ? (
								routes.map((r) => (
									<button
										key={r.from + ">" + r.to}
										onClick={() => {
											setFault(false);
											setStart(r.from);
											setEnd(r.to);
										}}
									>
										{names.get(r.from)} → {names.get(r.to)} · {r.count} 段
									</button>
								))
							) : (
								<span>暂无入口到末端的线路</span>
							))}
					</details>
					<details>
						<summary>状态变化 · {events.length}</summary>
						{events.length ? (
							events.map((event, i) => (
								<span key={i}>
									{new Date(event.at).toLocaleTimeString()}　{event.text}
								</span>
							))
						) : (
							<span>本次打开后尚未观测到状态变化</span>
						)}
					</details>
				</div>
			)}
		</>
	);
}
