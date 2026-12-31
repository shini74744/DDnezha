import { focusOnMount } from "@/lib/focus-on-mount";
import { useState } from "react";
import { nextLevelName, type AtlasSettings } from "../../../shared/link-atlas";
import { removeLevel, type LevelDestination } from "@/lib/atlas-level-removal";

export default function AtlasRemoveLevel({
	draft,
	level,
	onApply,
	onCancel,
}: {
	draft: AtlasSettings;
	level: number;
	onApply: (next: AtlasSettings, level: number) => void;
	onCancel: () => void;
}) {
	const machines = new Set(
		draft.nodes.filter((n) => n.level === level).map((n) => n.machine),
	);
	const conflicts = new Set(
		draft.nodes
			.filter((n) => n.level !== level && machines.has(n.machine))
			.map((n) => n.level),
	);
	const [choice, setChoice] = useState(""),
		[name, setName] = useState(nextLevelName(draft.levels)),
		[error, setError] = useState("");
	const isNew = choice === "new";
	function apply() {
		let dest: LevelDestination | undefined;
		if (machines.size && choice)
			dest = isNew ? { name } : { level: Number(choice) };
		try {
			const next = removeLevel(draft, level, dest);
			const selected =
				dest && "level" in dest
					? dest.level - Number(dest.level > level)
					: Math.min(level, next.levels.length - 1);
			onApply(next, selected);
		} catch (e) {
			setError(e instanceof Error ? e.message : "无法删除等级");
		}
	}
	return (
		<section
			className="atlas-remove-level"
			aria-label="删除等级"
			onKeyDown={(e) => {
				if (e.key === "Escape" && !e.nativeEvent.isComposing) onCancel();
			}}
		>
			<strong>删除「{draft.levels[level]}」</strong>
			{machines.size > 0 ? (
				<>
					<span>此等级有 {machines.size} 个节点，请先选择迁移目标。</span>
					<select
						aria-label="迁移目标"
						ref={focusOnMount}
						value={choice}
						onChange={(e) => {
							setChoice(e.currentTarget.value);
							setError("");
						}}
					>
						<option value="" disabled>
							选择迁移目标
						</option>
						{draft.levels.map(
							(label, i) =>
								i !== level && (
									<option key={i} value={i} disabled={conflicts.has(i)}>
										{label}
										{conflicts.has(i) ? "（已有相同机器）" : ""}
									</option>
								),
						)}
						<option value="new">＋ 新建等级并迁入</option>
					</select>
					{isNew && (
						<input
							aria-label="新建目标等级名称"
							value={name}
							onChange={(e) => {
								setName(e.currentTarget.value);
								setError("");
							}}
						/>
					)}
					{choice && (
						<span>
							{isNew
								? "新等级使用原列，保留节点位置和连线。"
								: "节点将在目标等级重新排列，保留原有连线。"}
						</span>
					)}
				</>
			) : (
				<span>此等级为空。保存线路后生效。</span>
			)}
			<button
				type="button"
				className="atlas-remove-confirm"
				disabled={machines.size > 0 && !choice}
				onClick={apply}
			>
				{machines.size ? "确认迁移并删除" : "确认删除"}
			</button>
			<button type="button" onClick={onCancel}>
				取消删除
			</button>
			{error && <span role="alert">{error}</span>}
		</section>
	);
}
