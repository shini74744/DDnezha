import { useScopedState } from "@/hooks/use-scoped-state";
import { SlidersHorizontal, X, Save, Download } from "lucide-react";
import { fields, stages } from "./rate-editor-model";
import type { Editor } from "./rate-editor-model";
import "./RateEditor.css";
export function EditorButton({ editor: e }: { editor: Editor }) {
  return (
    <button
      type="button"
      className="nz-editor-trigger"
      aria-label="调整网络卡片"
      aria-expanded={e.open}
      aria-controls="nz-rate-editor"
      onClick={(event) => {
        event.stopPropagation();
        e.setOpen(!e.open);
      }}
    >
      <SlidersHorizontal size={16} aria-hidden="true" />
    </button>
  );
}
function Control({ f, e }: { f: (typeof fields)[number]; e: Editor }) {
  const v = e.layout[f.key];
  const [draft, setDraft] = useScopedState(JSON.stringify([e.device, e.stage.id, v]), String(v));
  const label = (f.key.startsWith("total") ? "累计流量" : "实时速率") + f.label;
  return (
    <div className="re-control">
      <label htmlFor={"re-" + f.key}>{f.label}</label>
      <input
        id={"re-" + f.key}
        disabled={e.busy}
        type="range"
        aria-label={label}
        min={f.min}
        max={f.max}
        value={v}
        onChange={(ev) => e.setValue(f.key, Number(ev.target.value))}
      />
      <span className="re-number">
        <input
          disabled={e.busy}
          type="number"
          aria-label={label + "数值"}
          min={f.min}
          max={f.max}
          value={draft}
          onChange={(ev) => {
            const text = ev.target.value;
            setDraft(text);
            const n = Number(text);
            if (text !== "" && Number.isInteger(n) && n >= f.min && n <= f.max)
              e.setValue(f.key, n);
          }}
          onBlur={() => {
            const n = draft === "" ? v : Number(draft);
            e.setValue(f.key, n);
            setDraft(String(Math.max(f.min, Math.min(f.max, Math.round(n)))));
          }}
        />
        <small>{f.unit}</small>
      </span>
    </div>
  );
}
export function RateEditor({ editor: e }: { editor: Editor }) {
  if (!e.open) return null;
  return (
    <section
      className="nz-rate-editor"
      id="nz-rate-editor"
      aria-label="网络卡片调节"
    >
      <header>
        <div>
          <SlidersHorizontal size={17} />
          <h2>网络卡片调节</h2>
          <span className="re-device">
            {e.device === "mobile" ? "手机" : "电脑"}
          </span>
        </div>
        <button
          type="button"
          disabled={e.busy}
          aria-label="收起调节窗口"
          onClick={() => e.setOpen(false)}
        >
          <X size={17} />
        </button>
      </header>
      <section className="re-stage" aria-label="预览速率阶段">
        {stages.map((s, i) => (
          <button
            type="button"
            key={s.id}
            aria-pressed={e.mode === i}
            onClick={() => e.setMode(i)}
          >
            {s.label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={e.mode === "live"}
          onClick={() => e.setMode("live")}
        >
          实测速率
        </button>
      </section>
      <p className="re-help">
        {e.mode === "live"
          ? "按上下行较高的一档取布局，当前为" + e.stage.label
          : "当前显示本档的示例速率"}
        。位移以线上原位为 0，正值向右、向下。
      </p>
      <div className="re-groups">
        {["累计流量", "实时速率"].map((name, i) => (
          <fieldset key={name}>
            <legend>{name}</legend>
            {fields
              .filter((f) => f.key.startsWith(i ? "rate" : "total"))
              .map((f) => (
                <Control key={f.key} f={f} e={e} />
              ))}
          </fieldset>
        ))}
      </div>
      <div className="re-actions">
        <button
          type="button"
          disabled={!e.dirty || e.busy}
          onClick={() => void e.save()}
          className="re-primary"
        >
          <Save size={14} />
          {e.busy ? "正在保存…" : "保存到面板"}
        </button>
        <button type="button" onClick={e.download}>
          <Download size={14} />
          导出 JSON
        </button>
        <button type="button" onClick={e.reset}>
          重置本档
        </button>
      </div>
      <p className="re-status" role="status">
        {e.message ||
          (e.dirty ? "当前修改待保存" : "电脑与手机按档位分别保存。")}
      </p>
    </section>
  );
}
