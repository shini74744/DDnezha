import { focusOnMount } from "@/lib/focus-on-mount";
import { useState } from "react";
import { Search, X } from "lucide-react";
import AtlasLevelPicker from "./AtlasLevelPicker";
import type { AtlasLine, AtlasPoint } from "./AtlasDiagram";

type Props = {
	source: AtlasPoint;
	nodes: AtlasPoint[];
	links: AtlasLine[];
	levels: string[];
	cancel: () => void;
	submit: (targets: string[]) => string;
};

export default function AtlasConnectionPicker({
	source,
	nodes,
	links,
	levels,
	cancel,
	submit,
}: Props) {
	const [level, setLevel] = useState(0);
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState(new Set<string>());
	const [error, setError] = useState("");
	const linked = new Set(
		links
			.filter((l) => l.from === source.key || l.to === source.key)
			.map((l) => (l.from === source.key ? l.to : l.from)),
	);
	const picked = nodes.filter(
		(n) => selected.has(n.key) && n.id !== source.id && !linked.has(n.key),
	);
	const term = query.trim().toLowerCase();
	const matches = nodes.filter(
		(n) =>
			n.id !== source.id &&
			(level === 0 || n.level === level - 1) &&
			(n.name.toLowerCase().includes(term) || ("#" + n.id).includes(term)),
	);
	const overLimit = links.length + picked.length > 256;
	function toggle(key: string) {
		setError("");
		setSelected((previous) => {
			const next = new Set(previous);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	}
	return (
		<fieldset
			className="atlas-target-picker"

			aria-label="连线到其他机器"
		>
			<strong>从 {source.name} 连线</strong>
			<AtlasLevelPicker
				label="目标等级"
				levels={["全部等级", ...levels]}
				value={level}
				onChange={setLevel}
			/>
			<label className="atlas-search">
				<Search aria-hidden="true" size={15} />
				<input
					ref={focusOnMount}
					aria-label="搜索目标机器"
					placeholder="搜索机器名或编号"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
				/>
			</label>
			<fieldset
				className="atlas-target-results"

				aria-label="匹配的机器"
			>
				{matches.map((n) => (
					<label className="atlas-choice" key={n.key}>
						<input
							type="checkbox"
							checked={selected.has(n.key) || linked.has(n.key)}
							disabled={linked.has(n.key)}
							onChange={() => toggle(n.key)}
						/>
						<span>
							{n.name} · #{n.id}
							<small>
								{levels[n.level]}
								{linked.has(n.key) ? " · 已连接" : ""}
							</small>
						</span>
					</label>
				))}
				{matches.length === 0 && <small role="status">没有匹配的机器</small>}
			</fieldset>
			{picked.length > 0 && (
				<fieldset className="atlas-target-chips"  aria-label="已选机器">
					{picked.map((n) => (
						<button
							type="button"
							key={n.key}
							title={n.name + " · " + levels[n.level]}
							aria-label={
								"取消选择 " + n.name + " · #" + n.id + " · " + levels[n.level]
							}
							onClick={() => toggle(n.key)}
						>
							<span>{n.name}</span>
							<X size={12} aria-hidden="true" />
						</button>
					))}
				</fieldset>
			)}
			{(overLimit || error) && (
				<small role="alert">
					{overLimit ? "最多支持 256 条连线，请减少所选机器" : error}
				</small>
			)}
			<div className="atlas-target-footer">
				<button type="button" onClick={cancel}>
					返回
				</button>
				<button
					type="button"
					className="atlas-connect-apply"
					disabled={!picked.length || overLimit}
					onClick={() => {
						const message = submit(picked.map((n) => n.key));
						if (message) setError(message);
					}}
				>
					连接所选机器{picked.length > 0 && "（" + picked.length + "）"}
				</button>
			</div>
		</fieldset>
	);
}
