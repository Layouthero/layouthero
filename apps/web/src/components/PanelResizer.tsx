import * as React from "react";

export interface PanelResizerProps {
  /** Which panel this handle resizes. The handle sits on that panel's inner edge. */
  side: "left" | "right";
  value: number;
  min: number;
  max: number;
  label: string;
  valueText: string;
  onChange: (width: number) => void;
  onReset: () => void;
}

const STEP = 16;
const STEP_LARGE = 48;

/**
 * UX04 vertical separator. Pointer drag, ←/→ (Shift = larger step), Home/End = min/max,
 * double-click restores the default width, Escape during a drag restores the starting width.
 */
export const PanelResizer: React.FC<PanelResizerProps> = ({
  side,
  value,
  min,
  max,
  label,
  valueText,
  onChange,
  onReset,
}) => {
  const drag = React.useRef<{ x: number; start: number; id: number } | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const sign = side === "left" ? 1 : -1;
  const clamp = (width: number) => Math.min(max, Math.max(min, Math.round(width)));

  const end = () => {
    drag.current = null;
    setDragging(false);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={valueText}
      tabIndex={0}
      className="lh-panel-resizer"
      data-side={side}
      data-dragging={dragging ? "true" : undefined}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        drag.current = { x: event.clientX, start: value, id: event.pointerId };
        setDragging(true);
        event.currentTarget.focus();
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Capture is an enhancement; window-level events are not needed because of it.
        }
      }}
      onPointerMove={(event) => {
        const state = drag.current;
        if (!state || state.id !== event.pointerId) return;
        onChange(clamp(state.start + sign * (event.clientX - state.x)));
      }}
      onPointerUp={(event) => {
        if (drag.current?.id === event.pointerId) end();
      }}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        if (event.key === "Escape" && drag.current) {
          event.preventDefault();
          event.stopPropagation();
          onChange(clamp(drag.current.start));
          end();
          return;
        }
        const step = event.shiftKey ? STEP_LARGE : STEP;
        let next: number | null = null;
        if (event.key === "ArrowRight") next = value + sign * step;
        else if (event.key === "ArrowLeft") next = value - sign * step;
        else if (event.key === "Home") next = min;
        else if (event.key === "End") next = max;
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        onChange(clamp(next));
      }}
    />
  );
};
