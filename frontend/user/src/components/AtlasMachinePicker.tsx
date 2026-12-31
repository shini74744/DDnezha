import { useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { machineMatches, type AtlasChoice } from "../../../shared/link-atlas";

type Props = {
	choices: AtlasChoice[];
	value: string[];
	existing: Set<string>;
	onChange: (ids: string[]) => void;
	onAdd: () => void;
};

export default function AtlasMachinePicker({
	choices,
	value,
	existing,
	onChange,
	onAdd,
}: Props) {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const input = useRef<HTMLInputElement>(null);
	const matches = choices.filter((c) => machineMatches(c, query));
	const available = matches.filter((c) => !existing.has(c.machine));
	const selected = new Set(value);
	const all =
		available.length > 0 && available.every((c) => selected.has(c.machine));
	function toggleMatches() {
		for (const c of available) {
			if (all) selected.delete(c.machine);
			else selected.add(c.machine);
		}
		onChange([...selected]);
	}
	return (
		<Popover
			open={open}
			onOpenChange={(next) => {
				setOpen(next);
				if (next) setQuery("");
			}}
		>
			<PopoverTrigger asChild>
				<button
					type="button"
					className="atlas-machine-picker"
					aria-label="系统机器"
					aria-expanded={open}
				>
					<span>
						{value.length ? "已选 " + value.length + " 台机器" : "选择系统机器"}
					</span>
					<ChevronDown size={14} aria-hidden />
				</button>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				collisionPadding={8}
				className="atlas-picker-popover p-0"
				onOpenAutoFocus={(e) => {
					e.preventDefault();
					input.current?.focus({ preventScroll: true });
				}}
			>
				<label className="atlas-search">
					<Search size={15} aria-hidden />
					<input
						ref={input}
						aria-label="搜索系统机器"
						placeholder="搜索机器名或编号"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
				</label>
				<div className="atlas-picker-tools">
					<button
						type="button"
						disabled={!available.length}
						onClick={toggleMatches}
					>
						{all ? "取消选中当前结果" : "全选当前结果"}
					</button>
					<span aria-live="polite">已选 {value.length} 台</span>
				</div>
				<fieldset className="atlas-picker-list"  aria-label="匹配的机器">
					{!matches.length && (
						<p role="status" className="p-3 text-sm">
							没有匹配的机器
						</p>
					)}
					{matches.map((c) => (
						<label className="atlas-choice" key={c.machine}>
							<input
								type="checkbox"
								checked={existing.has(c.machine) || selected.has(c.machine)}
								disabled={existing.has(c.machine)}
								onChange={(e) =>
									onChange(
										e.target.checked
											? [...value, c.machine]
											: value.filter((id) => id !== c.machine),
									)
								}
							/>
							<span>
								{c.name} · #{c.id}
							</span>
							{existing.has(c.machine) && <small>已加入</small>}
						</label>
					))}
				</fieldset>
				<div className="atlas-picker-tools">
					<button type="button" onClick={() => setOpen(false)}>
						完成选择
					</button>
					<button
						type="button"
						disabled={!value.length}
						onClick={() => {
							onAdd();
							setOpen(false);
						}}
					>
						加入该级
					</button>
				</div>
			</PopoverContent>
		</Popover>
	);
}
