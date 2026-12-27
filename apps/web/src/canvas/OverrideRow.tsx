import * as React from "react";
import { RotateCcw } from "lucide-react";

/** One value of an instance: its name, the control, and the way back while the value is not the one of the component. */
export const OverrideRow: React.FC<{
  htmlFor: string;
  name: string;
  /** Read with the name: whether the value comes from the component. The dot shows the same. */
  state: string;
  reset: { label: string; disabled: boolean; onReset: () => void } | null;
  children: React.ReactNode;
  "data-override-key"?: string;
  "data-property-name"?: string;
}> = ({ htmlFor, name, state, reset, children, ...rest }) => (
  <div {...rest} className="lh-inspector-row lh-override-row" data-overridden={reset ? "true" : undefined}>
    {/* The way back stands after the name, or under it when a word would not fit: every field of the panel keeps its two edges. */}
    <span className="lh-override-name">
      <label htmlFor={htmlFor}>
        {name} <span className="lh-sr-only">{state}</span>
      </label>
      {reset ? (
        <button type="button" className="lh-inspector-button lh-inspector-button--icon lh-surface-tool lh-override-reset" title={reset.label} disabled={reset.disabled} onClick={reset.onReset}>
          <RotateCcw size={13} aria-hidden="true" />
          <span className="lh-sr-only">{reset.label}</span>
        </button>
      ) : null}
    </span>
    <span className="lh-inspector-token-row">{children}</span>
  </div>
);
