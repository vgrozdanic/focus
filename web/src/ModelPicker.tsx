import { useState } from "react";
import type { ModelOption } from "../../shared/types.ts";

export function ModelPicker({ label, models, value, disabled, confirmHistory, onChange }: {
  label: string;
  models: ModelOption[];
  value: string;
  disabled?: boolean;
  confirmHistory?: boolean;
  onChange: (id: string) => Promise<unknown>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const select = async (id: string) => {
    const next = models.find((m) => m.id === id);
    if (!next || id === value) return;
    if (confirmHistory && !window.confirm(`Switch this PR to ${next.group} · ${next.name}? Future runs will share the PR and conversation history with that model.`)) return;
    setSaving(true);
    setError("");
    try {
      await onChange(id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
      <select
        aria-label={label}
        className="max-w-full truncate [field-sizing:content] rounded border border-border bg-card px-1.5 py-1 text-foreground disabled:opacity-60"
        value={value}
        disabled={disabled || saving || !models.length}
        onChange={(e) => void select(e.target.value)}
      >
        {!models.some((m) => m.id === value) && <option value={value} disabled>{value} (unavailable)</option>}
        {[...new Set(models.map((m) => m.group))].map((group) => (
          <optgroup key={group} label={group}>
            {models.filter((m) => m.group === group).map((m) => <option key={m.id} value={m.id}>{group} · {m.name}</option>)}
          </optgroup>
        ))}
      </select>
      {error && <span role="alert" className="text-xs text-error">{error}</span>}
    </span>
  );
}
