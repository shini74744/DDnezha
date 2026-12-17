import { useId } from "react"
import { Check } from "lucide-react"
import { Input } from "@/components/ui/input"
import type { Feature, FeatureDefinition } from "@appearance/admin/settings/appearance-config"

export function SnowSettings({ definition, value, onChange }: {
    definition: FeatureDefinition
    value: Feature
    onChange: (next: Feature) => void
}) {
    const id = useId()
    const update = (key: string, next: boolean | number) => onChange({ ...value, [key]: next })
    return (
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            {(["desktopAccumulation", "mobileAccumulation"] as const).map(key => (
                <fieldset key={key} className="min-w-0 space-y-1">
                    <legend>{definition.labels[key]}</legend>
                    <div className="grid grid-cols-2 gap-1 rounded-md border bg-background/75 p-1">
                        {[false, true].map(active => (
                            <label key={String(active)} className="cursor-pointer">
                                <input type="radio" className="peer sr-only" name={id + key}
                                    checked={value[key] === active} onChange={() => update(key, active)} />
                                <span className="flex min-h-9 items-center justify-center rounded text-sm text-foreground/75 hover:bg-accent/70 peer-checked:bg-primary peer-checked:font-semibold peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                                    <span className="relative">
                                        {value[key] === active && (
                                            <Check className="absolute right-full top-1/2 mr-1.5 size-4 -translate-y-1/2" strokeWidth={2.5} aria-hidden />
                                        )}
                                        {active ? "飘雪" : "经典"}
                                    </span>
                                </span>
                            </label>
                        ))}
                    </div>
                </fieldset>
            ))}
            {["count", "interval", "mobileCount"].map(key => (
                <label key={key} className="block min-w-0 space-y-1">
                    <span>{definition.labels[key]}</span>
                    <Input type="number" min={definition.constraints[key][0]} max={definition.constraints[key][1]}
                        step={key === "interval" ? "any" : 1} value={value[key]}
                        onChange={e => update(key, Number(e.target.value))} />
                </label>
            ))}
        </div>
    )
}
