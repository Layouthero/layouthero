// V5-F09: the icons as a grid that scrolls smoothly with thousands of them: only the rows on screen are built.
// One stop for Tab; the arrow keys move between the icons.
import * as React from "react";
import type { IconDrawing } from "@layouthero/core";
import { iconDragSource } from "./iconDrag.ts";

export interface IconItem {
  key: string;
  name: string;
  setTitle: string;
  grid: number;
  d: string;
  /** Line width of a line drawing, in grid units. */
  line?: number;
  drawing: () => IconDrawing | string;
}

/** A finger needs 44 px. */
export const ICON_CELL = 48;
const EXTRA_ROWS = 3;

export const IconPicture: React.FC<{ item: Pick<IconItem, "grid" | "d" | "line">; size?: number }> = ({ item, size = 24 }) => (
  <svg width={size} height={size} viewBox={`0 0 ${item.grid} ${item.grid}`} aria-hidden="true" focusable="false">
    <path
      d={item.d}
      {...(item.line !== undefined
        ? { fill: "none", stroke: "currentColor", strokeWidth: item.line, strokeLinecap: "round" as const, strokeLinejoin: "round" as const }
        : { fill: "currentColor" })}
    />
  </svg>
);

export const IconGrid: React.FC<{ label: string; items: readonly IconItem[]; onChoose: (item: IconItem) => void }> = ({ label, items, onChoose }) => {
  const box = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ columns: 5, height: 480 });
  const [top, setTop] = React.useState(0);
  const [active, setActive] = React.useState(0);
  const focusWanted = React.useRef(false);

  React.useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 0) setSize({ columns: Math.max(1, Math.floor(element.clientWidth / ICON_CELL)), height: element.clientHeight || 480 });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Another result starts at its top.
  React.useEffect(() => {
    setActive(0);
    setTop(0);
    if (box.current) box.current.scrollTop = 0;
  }, [items]);

  const { columns } = size;
  const rows = Math.ceil(items.length / columns);
  const first = Math.max(0, Math.floor(top / ICON_CELL) - EXTRA_ROWS);
  const last = Math.min(rows, Math.ceil((top + size.height) / ICON_CELL) + EXTRA_ROWS);
  const current = Math.min(active, Math.max(0, items.length - 1));

  React.useEffect(() => {
    if (!focusWanted.current) return;
    const cell = box.current?.querySelector<HTMLButtonElement>(`[data-index="${current}"]`);
    if (!cell) return;
    focusWanted.current = false;
    cell.focus();
  });

  const move = (to: number) => {
    const next = Math.max(0, Math.min(items.length - 1, to));
    const element = box.current!;
    const row = Math.floor(next / columns) * ICON_CELL;
    if (row < element.scrollTop) element.scrollTop = row;
    else if (row + ICON_CELL > element.scrollTop + element.clientHeight) element.scrollTop = row + ICON_CELL - element.clientHeight;
    setTop(element.scrollTop);
    focusWanted.current = true;
    setActive(next);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const page = columns * Math.max(1, Math.floor(size.height / ICON_CELL));
    const by: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns, PageUp: -page, PageDown: page, Home: -current, End: items.length - 1 - current };
    const step = by[event.key];
    if (step === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    move(current + step);
  };

  // The one stop for Tab has to be among the built rows.
  const stop = current >= first * columns && current < last * columns ? current : first * columns;

  return (
    <div ref={box} className="lh-icons-scroll" data-testid="icon-grid" onScroll={(event) => setTop(event.currentTarget.scrollTop)}>
      <div role="grid" aria-label={label} aria-rowcount={rows} className="lh-icons-rows" style={{ height: rows * ICON_CELL }} onKeyDown={onKeyDown}>
        {Array.from({ length: Math.max(0, last - first) }, (_, offset) => {
          const row = first + offset;
          return (
            <div key={row} role="row" aria-rowindex={row + 1} className="lh-icons-row" style={{ top: row * ICON_CELL }}>
              {items.slice(row * columns, (row + 1) * columns).map((item, column) => {
                const index = row * columns + column;
                const title = `${item.name}, ${item.setTitle}`;
                return (
                  <div key={item.key} role="gridcell">
                    <button
                      type="button"
                      className="lh-icons-cell"
                      data-index={index}
                      data-icon={item.key}
                      tabIndex={index === stop ? 0 : -1}
                      title={title}
                      aria-label={title}
                      onFocus={() => setActive(index)}
                      onClick={() => onChoose(item)}
                      {...iconDragSource(() => {
                        const drawing = item.drawing();
                        return typeof drawing === "string" ? null : drawing;
                      })}
                    >
                      <IconPicture item={item} />
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
};
