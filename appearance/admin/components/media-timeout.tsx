import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { Media } from "../settings/background-config";
import { maxBackgroundTimeout } from "../../shared/background-timeout";

export function withTimeout(item: Media, seconds: number): Media {
    return seconds === 0 ? { src: item.src, type: item.type } : { ...item, timeoutSeconds: seconds };
}

function Seconds({ label, value, change }: {
    label: string; value?: number; change: (seconds: number) => void;
}) {
    return <label className="flex shrink-0 items-center gap-1.5 text-sm">
        <Input type="number" inputMode="numeric" min={0} max={maxBackgroundTimeout} step={1}
            aria-label={label + "加载超时（秒）"} placeholder={value === undefined ? "多个值" : "不限时"}
            className="h-8 w-[4.5rem] px-1.5 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
            value={value || ""} onChange={e => change(Number(e.target.value))} />
        <span className="text-muted-foreground">秒</span>
    </label>;
}

const kinds = { image: "图片", video: "视频", auto: "自动" };

export function MediaTimeout({ label, value, onChange, applyAll }: {
    label: string; value: Media[]; onChange: (next: Media[]) => void; applyAll?: (seconds: number) => void;
}) {
    const [open, setOpen] = useState(false);
    const id = useId();
    if (!value.length) return null;
    const first = value[0].timeoutSeconds ?? 0;
    const same = value.every(item => (item.timeoutSeconds ?? 0) === first);
    const valid = Number.isInteger(first) && first >= 0 && first <= maxBackgroundTimeout;
    return <div className="@container space-y-2 text-sm">
        <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2">
                <span>加载超时</span>
                <Seconds label={label} value={same ? first : undefined}
                    change={seconds => onChange(value.map(item => withTimeout(item, seconds)))} />
            </div>
            <button type="button" aria-label={label + "逐条设置"} aria-expanded={open} aria-controls={id}
                className="ml-auto flex items-center gap-1 rounded py-1 font-medium hover:underline"
                onClick={() => setOpen(!open)}>
                {open ? "收起" : <span>逐条<span className="hidden @min-[16rem]:inline">设置</span></span>}<ChevronDown aria-hidden className={open ? "size-4 rotate-180" : "size-4"} />
            </button>
        </div>
        {open && <div id={id} className="rounded-md border bg-background/40 px-2 @sm:px-3">
            <div className="max-h-72 divide-y overflow-y-auto">
                {value.map((item, index) => <div key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-2 pr-1 @sm:grid-cols-[auto_minmax(0,1fr)_auto]">
                    <span className="text-xs tabular-nums text-muted-foreground">{index + 1} · {kinds[item.type]}</span>
                    <span dir="ltr" className="col-span-2 row-start-2 truncate text-xs @sm:col-span-1 @sm:row-start-auto @sm:text-sm" title={item.src}>{item.src.replace(/^https?:\/\//i, "")}</span>
                    <Seconds label={label + "第 " + (index + 1) + " 条"} value={item.timeoutSeconds ?? 0}
                        change={seconds => onChange(value.map((m, i) => i === index ? withTimeout(m, seconds) : m))} />
                </div>)}
            </div>
            {applyAll && <div className="flex flex-wrap items-center justify-between gap-2 border-t py-2">
                <span className="text-xs text-muted-foreground">含电脑、手机、分时和特殊地区</span>
                <Button type="button" size="sm" variant="outline" disabled={!same || !valid}
                    onClick={() => applyAll(first)}>{same && valid ? (first ? first + " 秒" : "不限时") + "应用到全部背景" : "先统一本列超时"}</Button>
            </div>}
        </div>}
    </div>;
}
