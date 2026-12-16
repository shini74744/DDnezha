import { useId } from "react"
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
                    <div className="grid grid-cols-2 gap-1 rounded-md border bg-background/50 p-1">
                        {[false, true].map(active => (
                            <label key={String(active)} className="cursor-pointer">
                                <input type="radio" className="peer sr-only" name={id + key}
                                    checked={value[key] === active} onChange={() => update(key, active)} />
                                <span className="block rounded px-1 py-1.5 text-center text-sm text-muted-foreground peer-checked:bg-primary peer-checked:font-medium peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                                    {active ? "积雪" : "经典"}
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
