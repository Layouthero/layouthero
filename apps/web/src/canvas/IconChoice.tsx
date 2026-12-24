import * as React from "react";
import type { LucideIcon } from "lucide-react";

export interface IconChoiceItem<T extends string> {
  value: T;
  /** Said by a screen reader and shown when the mouse rests on it. */
  label: string;
  /** A picture, or a short word where no picture says it. */
  icon: LucideIcon | string;
}

/** One of a few values, all in sight: radio buttons drawn as a row of icons. Nothing is chosen for mixed values. */
export function IconChoice<T extends string>({
  label,
  items,
  value,
  mixed,
  disabled,
  onChange,
}: {
  label: string;
  items: readonly IconChoiceItem<T>[];
  /** Null when the layers differ; `mixed` then says so beside the name. */
  value: T | null;
  mixed?: string;
  disabled: boolean;
  onChange: (value: T) => void;
}): React.ReactElement {
  const id = React.useId();
  return (
    <div className="lh-inspector-row lh-inspector-row--choice">
      <span id={id} className="lh-inspector-row-label">{value === null && mixed ? `${label}: ${mixed}` : label}</span>
      <div className="lh-icon-choice" role="radiogroup" aria-labelledby={id}>
        {items.map(({ value: item, label: name, icon: Icon }) => (
          <label key={item} title={name}>
            <input type="radio" name={id} value={item} checked={item === value} disabled={disabled} onChange={() => onChange(item)} />
            {typeof Icon === "string" ? <span aria-hidden="true">{Icon}</span> : <Icon size={18} aria-hidden="true" />}
            <span className="lh-sr-only">{name}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
