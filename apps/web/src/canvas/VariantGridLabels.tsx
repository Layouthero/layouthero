// V5-F10: the names of a set over its source frames on the canvas: each column and each row says which value it has.
// They are not layers, and nothing exports them.
import * as React from "react";
import { componentsBySource, setOfComponent, type Document, type Page } from "@layouthero/core";
import { worldToScreen } from "./camera.ts";
import type { Camera, Rect } from "./types.ts";
import "./variantSets.css";

export interface GridLabel {
  key: string;
  side: "column" | "row";
  /** The property and its value, or the value alone where both would be cut. */
  text: string;
  full: string;
  /** In points of the view, where the text begins; a row's label runs upwards from there. */
  x: number;
  y: number;
  /** As long as its column is wide, or its row is high. */
  width: number;
}

/** About the width of one letter of a label. */
const LETTER = 6.5;
/** From this width of a column, or height of a row, on the screen a label stands there, cut if it must be. */
const MIN_ROOM = 40;
/** A shorter column or row still has its name when the whole value fits it. */
const noRoom = (value: string, room: number) => room < Math.min(MIN_ROOM, value.length * LETTER);
const fitted = (name: string, value: string, room: number) => {
  const full = `${name}: ${value}`;
  return { text: full.length * LETTER <= room ? full : value, full };
};
/** From the frames to the label: above the names of the frames, and beside the first column, where it takes one line. */
const ABOVE = 40;
const BESIDE = 22;

/**
 * The labels of every set whose source frames on the page stand as a grid: one place from the left for every value of
 * the last axis, one from the top for every combination of the others. Frames that a person moved out of that order
 * get no labels, since a label would then say something that is not so.
 */
export function variantGridLabels(document: Document, page: Page, camera: Camera, boxForNode: (id: string) => Rect | null): GridLabel[] {
  if (!document.component_sets?.length) return [];
  const sources = componentsBySource(document);
  const onPage = new Set(page.ordered_root_ids.map((id) => id.value));
  return document.component_sets.flatMap((set) => {
    const cells = [...sources].flatMap(([rootId, components]) => {
      const values = components.map((component) => setOfComponent([set], component.id.value)?.member.values).find(Boolean);
      const box = onPage.has(rootId) && values ? boxForNode(rootId) : null;
      return box ? [{ box, values: values! }] : [];
    });
    if (cells.length < 2) return [];
    const last = set.axes.length - 1;
    const column = (values: readonly string[]) => values[last]!;
    const row = (values: readonly string[]) => values.slice(0, last).join(" / ");
    /** Where all cells of one key begin, or null when they begin in different places. */
    const lines = (key: (values: readonly string[]) => string, at: (box: Rect) => number) => {
      const found = new Map<string, number>();
      for (const { box, values } of cells) {
        const known = found.get(key(values));
        if (known !== undefined && Math.abs(known - at(box)) > 1) return null;
        found.set(key(values), at(box));
      }
      return new Set(found.values()).size === found.size ? found : null;
    };
    const [columns, rows] = [lines(column, (box) => box.x), lines(row, (box) => box.y)];
    if (!columns || !rows) return [];
    const [left, top] = [Math.min(...columns.values()), Math.min(...rows.values())];
    const heads = [...columns].flatMap(([value, x]) => {
      const width = Math.max(...cells.filter((cell) => column(cell.values) === value).map((cell) => cell.box.width)) * camera.zoom;
      const at = worldToScreen(camera, x, top);
      return noRoom(value, width) ? [] : [{ key: `${set.id.value} column ${value}`, side: "column" as const, ...fitted(set.axes[last]!.name, value, width), x: at.x, y: at.y - ABOVE, width }];
    });
    const sides =
      last === 0
        ? []
        : [...rows].flatMap(([value, y]) => {
            const height = Math.max(...cells.filter((cell) => row(cell.values) === value).map((cell) => cell.box.height)) * camera.zoom;
            const at = worldToScreen(camera, left, y);
            const names = set.axes.slice(0, last).map((axis) => axis.name).join(" / ");
            return noRoom(value, height) ? [] : [{ key: `${set.id.value} row ${value}`, side: "row" as const, ...fitted(names, value, height), x: at.x - BESIDE, y: at.y + height, width: height }];
          });
    return [...heads, ...sides];
  });
}

export const VariantGridLabels: React.FC<{ document: Document; page: Page | null; camera: Camera; boxForNode: (id: string) => Rect | null }> = ({ document, page, camera, boxForNode }) => {
  if (!page) return null;
  return (
    <>
      {variantGridLabels(document, page, camera, boxForNode).map((label) => (
        <span
          key={label.key}
          className={`lh-variant-label lh-variant-label--${label.side}`}
          data-variant-label={label.side}
          aria-hidden="true"
          dir="auto"
          title={label.full}
          style={{ left: label.x, top: label.y, ...(label.side === "column" ? { maxWidth: label.width } : { width: label.width }) }}
        >
          {label.text}
        </span>
      ))}
    </>
  );
};
