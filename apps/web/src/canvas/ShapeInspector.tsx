// V5-F07: the "Shape" part of the inspector: the values of a polygon, star or arc as numbers, the way an arc
// begins on a plain ellipse, and the way from a shape to an ordinary path.
import * as React from "react";
import {
  MAX_ARC_INNER,
  MAX_SHAPE_CORNERS,
  MAX_SHAPE_RADIUS,
  MIN_SHAPE_CORNERS,
  MIN_STAR_RATIO,
  type ArcShape,
  type Document,
  type LayerShape,
  type Node,
} from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { ConvertShapeDialog } from "./ConvertShapeDialog.tsx";
import { InspectorSection } from "./InspectorSection.tsx";
import { Cell, NumberField } from "./SurfaceInspector.tsx";
import { focusCanvas } from "../components/regions.ts";
import { convertToPathBatch, shapeBatch } from "./shapeTools.ts";
import type { CanvasBatch } from "./types.ts";

export interface ShapeSectionProps {
  document: Document;
  node: Node;
  /** The box as the canvas shows it, for the outline of a shape that fills or hugs. */
  size: { width: number; height: number };
  disabled: boolean;
  /** A width range is being changed: what is written then is the layer at those widths only. */
  editsRange?: boolean;
  apply: (batch: CanvasBatch) => boolean;
  onError: (message: string) => void;
}

/** A shape, or an ellipse that can get an arc. */
export const hasShapeSection = (node: Node): boolean =>
  node.shape !== undefined || (node.kind === "ellipse" && !node.surface?.curves?.length && !node.surface?.network);

/** Looks that only a box draws: a shape keeps them in the file and does not show them. */
const hasBoxLooks = (node: Node): boolean =>
  (node.surface?.shadows ?? []).some((shadow) => shadow.visible && (shadow.kind === "inner" || shadow.blur > 0 || shadow.behind === true)) ||
  (node.surface?.corners?.radii ?? []).some((radius) => radius > 0);

const WHOLE: ArcShape = { kind: "arc", start: 0, sweep: 360, inner: 0 };

export const ShapeSection: React.FC<ShapeSectionProps> = ({ document, node, size, disabled, editsRange = false, apply, onError }) => {
  const { t, locale } = useI18n();
  const [converting, setConverting] = React.useState(false);
  const actions = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => setConverting(false), [node.id.value]);
  const shape: LayerShape = node.shape ?? WHOLE;

  const number = (key: string, label: string, short: string, value: number, min: number, max: number, whole: boolean, change: (value: number) => LayerShape, unit?: string) => (
    <Cell key={`${node.id.value}-${key}`} short={short} {...(unit ? { unit } : {})}>
      <NumberField
        label={label}
        value={value}
        disabled={disabled}
        onInvalid={() => onError(t("surface.error.number"))}
        onCommit={(next) => {
          if (next < min || next > max || (whole && !Number.isInteger(next))) {
            onError(t(whole ? "shape.error.whole" : "shape.error.range", { min: formatLocaleNumber(min, locale), max: formatLocaleNumber(max, locale) }));
            return false;
          }
          return apply(shapeBatch(document, node, change(next)));
        }}
      />
    </Cell>
  );
  const percent = (share: number) => Math.round(share * 10000) / 100;

  return (
    <InspectorSection id="shape" title={t("shape.heading")} open={node.shape !== undefined}>
      <div className="lh-surface-row lh-shape-row">
        {shape.kind === "polygon"
          ? number("sides", t("shape.field.sides"), t("shape.field.sidesShort"), shape.sides, MIN_SHAPE_CORNERS, MAX_SHAPE_CORNERS, true, (sides) => ({ ...shape, sides }))
          : null}
        {shape.kind === "star" ? (
          <>
            {number("points", t("shape.field.points"), t("shape.field.pointsShort"), shape.points, MIN_SHAPE_CORNERS, MAX_SHAPE_CORNERS, true, (points) => ({ ...shape, points }))}
            {number("ratio", t("shape.field.ratio"), t("shape.field.ratioShort"), percent(shape.ratio), MIN_STAR_RATIO * 100, 100, false, (value) => ({ ...shape, ratio: value / 100 }), "%")}
          </>
        ) : null}
        {shape.kind === "polygon" || shape.kind === "star"
          ? number("radius", t("shape.field.radius"), t("shape.field.radiusShort"), shape.radius ?? 0, 0, MAX_SHAPE_RADIUS, false, (radius) => ({ ...shape, radius }))
          : null}
        {shape.kind === "arc" ? (
          <>
            {number("start", t("shape.field.start"), t("shape.field.startShort"), shape.start, -360, 360, false, (start) => ({ ...shape, start }), "°")}
            {number("sweep", t("shape.field.sweep"), t("shape.field.sweepShort"), shape.sweep, 1, 360, false, (sweep) => ({ ...shape, sweep }), "°")}
            {number("inner", t("shape.field.inner"), t("shape.field.innerShort"), percent(shape.inner), 0, MAX_ARC_INNER * 100, false, (value) => ({ ...shape, inner: value / 100 }), "%")}
          </>
        ) : null}
      </div>
      {hasBoxLooks(node) ? <p className="lh-inspector-hint">{t("shape.boxLooks")}</p> : null}
      {node.shape ? (
        <div ref={actions} className="lh-surface-actions">
          <button type="button" className="lh-inspector-button" disabled={disabled || editsRange} onClick={() => setConverting(true)}>
            {t("shape.convert")}
          </button>
        </div>
      ) : null}
      {node.shape && editsRange ? <p className="lh-inspector-hint">{t("shape.convert.range")}</p> : null}
      <ConvertShapeDialog
        open={converting && node.shape !== undefined && !editsRange}
        name={node.name}
        kind={shape.kind}
        onClose={() => setConverting(false)}
        onConfirm={() => {
          setConverting(false);
          // The button and its section go with the shape, so the keyboard goes where the same step on the canvas leaves
          // it. A phone has the inspector in a sheet over the canvas: there it stays in the sheet, on its open tab.
          const tab = actions.current?.closest('[aria-modal="true"]')?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
          if (!apply(convertToPathBatch(document, node, size))) return;
          if (tab) tab.focus();
          else focusCanvas();
        }}
      />
    </InspectorSection>
  );
};
