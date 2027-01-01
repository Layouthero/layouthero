// The point bar of point editing: what can be done with the chosen points, for a mouse and for a finger. Under the
// canvas's top bar on a wide screen, above the tools on a narrow one (index.css).

import * as React from "react";
import type { PointType } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { choosePlace, type BarPlace, type PlaceBox } from "./pointBarPlace.ts";

/** The same widths as the block of the phone in canvas.css. */
const NARROW = "(max-width: 600px), (min-width: 1000px) and (max-width: 1100px) and (pointer: coarse)";

export type PointAction = "break" | "join" | "close" | "open" | "deleteSegment" | "delete" | "done";

export interface PointBarState {
  /** The type that every chosen point has, or null when they differ or none is chosen. */
  type: PointType | null;
  /** How many points are chosen. */
  chosen: number;
  can: Record<Exclude<PointAction, "done">, boolean>;
  /** A drag on empty canvas draws a lasso instead of a box. */
  lasso: boolean;
  /** A press adds to the choice, as with Shift. */
  adding: boolean;
}

export const PointBar: React.FC<{
  state: PointBarState;
  /** The box of the path being edited, in px of the canvas. */
  shape?: PlaceBox;
  onType: (type: PointType) => void;
  onAction: (action: PointAction) => void;
  onLasso: (lasso: boolean) => void;
  onAdding: (adding: boolean) => void;
  /** The keys of point editing work while the focus is in the bar; a key it takes goes no further. */
  onKey: (event: React.KeyboardEvent) => void;
}> = ({ state, shape, onType, onAction, onLasso, onAdding, onKey }) => {
  const { t } = useI18n();
  const ref = React.useRef<HTMLDivElement>(null);
  const [below, setBelow] = React.useState<number | null>(null);
  // The canvas's top bar floats over the canvas and may wrap: the point bar stands under whatever height it has.
  React.useLayoutEffect(() => {
    const bar = ref.current?.closest(".lh-canvas-root")?.querySelector(".lh-canvas-topbar")?.getBoundingClientRect();
    const view = ref.current?.parentElement?.getBoundingClientRect();
    const next = bar && view && bar.height > 0 ? Math.max(0, Math.round(bar.bottom - view.top)) + 8 : null;
    if (next !== below) setBelow(next);
  });
  // The bar does not lie on the shape when the other edge of the canvas is free.
  const [moved, setMoved] = React.useState<{ usual: BarPlace; to: BarPlace } | null>(null);
  React.useLayoutEffect(() => {
    const own = ref.current?.getBoundingClientRect();
    const view = ref.current?.parentElement?.getBoundingClientRect();
    if (!shape || !own || !view || own.height === 0) return;
    const usual: BarPlace = window.matchMedia?.(NARROW).matches ? "bottom" : "top";
    const tools = ref.current?.closest(".lh-canvas-root")?.querySelector(".lh-tool-pill")?.getBoundingClientRect();
    const floor = tools && tools.height > 0 ? tools.top : view.bottom;
    // A window made wider or narrower starts again from the edge of its new layout.
    const now = moved?.usual === usual ? moved.to : usual;
    const next = choosePlace({
      now,
      shape,
      bar: { left: own.left - view.left, width: own.width, height: own.height },
      at: { top: below ?? 12, bottom: floor - view.top - 12 - own.height },
    });
    if (next !== now || (moved && moved.usual !== usual)) setMoved({ usual, to: next });
  });
  // A row that holds more than is seen says so at the side where the rest is.
  const scroller = React.useRef<HTMLDivElement>(null);
  const [more, setMore] = React.useState({ start: false, end: false });
  const measureRow = React.useCallback(() => {
    const row = scroller.current;
    if (!row) return;
    const start = row.scrollLeft > 1;
    const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
    setMore((was) => (was.start === start && was.end === end ? was : { start, end }));
  }, []);
  React.useLayoutEffect(measureRow);
  // A button that disables or goes leaves the focus on the page body, where the keys are no longer those of point
  // editing and Delete takes the whole layer: the focus goes back to the canvas.
  const toCanvas = () => ref.current?.closest<HTMLElement>('[role="application"]')?.focus();
  /** The button that was used while it had the focus: with a keyboard or a screen reader, not with a pointer. */
  const used = React.useRef<HTMLButtonElement | null>(null);
  // Looked at by the button and not by the focus: a browser may take the focus off a button as it disables it.
  React.useLayoutEffect(() => {
    const button = used.current;
    if (!button?.disabled || (document.activeElement !== button && document.activeElement !== document.body)) return;
    used.current = null;
    toCanvas();
  });
  React.useLayoutEffect(
    () => () => {
      if (ref.current?.contains(document.activeElement)) toCanvas();
    },
    [],
  );
  const types: PointType[] = ["corner", "smooth", "aligned", "free"];
  const actions = [
    ["break", "pathEdit.bar.break"],
    ["join", "pathEdit.bar.join"],
    ["deleteSegment", "pathEdit.bar.deleteSegment"],
    ["delete", "pathEdit.bar.delete"],
  ] as const;
  // "Close" and "open" are one button, so that the focus stays on it when the one gives way to the other.
  // It stands beside the scrolling row, so a phone shows it whole without scrolling.
  const closeAction = state.can.open ? "open" : "close";
  const toggle = (label: string, pressed: boolean, onClick: () => void) => (
    <button type="button" className="lh-point-bar-button" aria-pressed={pressed} onClick={onClick}>
      {label}
    </button>
  );
  return (
    <div
      ref={ref}
      style={below === null ? undefined : ({ "--point-bar-top": `${below}px` } as React.CSSProperties)}
      className="lh-point-bar"
      role="toolbar"
      aria-label={t("pathEdit.bar.aria")}
      data-testid="point-bar"
      data-place={moved?.to}
      // A press leaves the focus on the canvas, so that the keys go on working there.
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      onKeyDown={onKey}
      onClickCapture={(event) => {
        const button = (event.target as Element).closest("button");
        used.current = button === document.activeElement ? button : null;
      }}
    >
      <div ref={scroller} className="lh-point-bar-scroll" data-more-start={more.start || undefined} data-more-end={more.end || undefined} onScroll={measureRow}>
        <div className="lh-point-bar-group" role="group" aria-label={t("pathEdit.bar.type")}>
          {types.map((type) => (
            <button
              key={type}
              type="button"
              className="lh-point-bar-button"
              aria-pressed={state.type === type}
              disabled={state.chosen === 0}
              onClick={() => onType(type)}
            >
              {t(`pathEdit.type.${type}`)}
            </button>
          ))}
        </div>
        <div className="lh-point-bar-group" role="group" aria-label={t("pathEdit.bar.path")}>
          {actions.map(([action, label]) => (
            <button key={action} type="button" className="lh-point-bar-button" disabled={!state.can[action]} onClick={() => onAction(action)}>
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      {more.start ? <span className="lh-point-bar-more" data-side="start" aria-hidden="true">‹</span> : null}
      {more.end ? <span className="lh-point-bar-more" data-side="end" aria-hidden="true">›</span> : null}
      <button type="button" className="lh-point-bar-button lh-point-bar-close" disabled={!state.can[closeAction]} onClick={() => onAction(closeAction)}>
        {t(closeAction === "open" ? "pathEdit.bar.open" : "pathEdit.bar.close")}
      </button>
      <div className="lh-point-bar-group" role="group" aria-label={t("pathEdit.bar.choose")}>
        {toggle(t("pathEdit.bar.box"), !state.lasso, () => onLasso(false))}
        {toggle(t("pathEdit.bar.lasso"), state.lasso, () => onLasso(true))}
        {toggle(t("pathEdit.bar.add"), state.adding, () => onAdding(!state.adding))}
        <button type="button" className="lh-point-bar-button lh-point-bar-done" onClick={() => onAction("done")}>
          {t("pathEdit.bar.done")}
        </button>
      </div>
    </div>
  );
};
