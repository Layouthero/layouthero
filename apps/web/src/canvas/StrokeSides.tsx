// The sides a stroke is drawn on (`paint.strokes.2`), as four switches.
import * as React from "react";
import { STROKE_SIDES, type StrokeSide } from "@layouthero/core";

/** The chosen sides after one is switched; the same list when it was the only one. Four are written as none. */
export function toggledSide(sides: readonly StrokeSide[] | undefined, side: StrokeSide, on: boolean): StrokeSide[] | undefined {
  const chosen = new Set<StrokeSide>(sides ?? STROKE_SIDES);
  if (on) chosen.add(side);
  else if (chosen.size > 1) chosen.delete(side);
  return chosen.size === 4 ? undefined : STROKE_SIDES.filter((item) => chosen.has(item));
}

const EDGES: Record<StrokeSide, string> = { top: "M2 2h11", right: "M13 2v11", bottom: "M2 13h11", left: "M2 2v11" };

const SideIcon: React.FC<{ side: StrokeSide }> = ({ side }) => (
  <svg width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
    <rect x="2" y="2" width="11" height="11" strokeWidth="1" strokeOpacity="0.35" />
    <path d={EDGES[side]} strokeWidth="2.5" />
  </svg>
);

export const StrokeSides: React.FC<{
  label: string;
  short: string;
  sideLabel: (side: StrokeSide) => string;
  /** Whether the side is drawn; `"mixed"` for layers that differ. */
  state: (side: StrokeSide) => boolean | "mixed";
  /** The only chosen side cannot be switched off. */
  disabled: (side: StrokeSide) => boolean;
  onToggle: (side: StrokeSide, on: boolean) => void;
}> = ({ label, short, sideLabel, state, disabled, onToggle }) => (
  <div className="lh-surface-row" role="group" aria-label={label}>
    <span aria-hidden="true">{short}</span>
    {STROKE_SIDES.map((side) => {
      const on = state(side);
      return (
        <button
          key={side}
          type="button"
          className="lh-inspector-button lh-inspector-button--icon lh-surface-tool"
          aria-label={sideLabel(side)}
          title={sideLabel(side)}
          aria-pressed={on}
          disabled={disabled(side)}
          onClick={() => onToggle(side, on !== true)}
        >
          <SideIcon side={side} />
        </button>
      );
    })}
  </div>
);
