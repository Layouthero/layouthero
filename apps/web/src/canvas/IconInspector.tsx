// V5-F09: what the inspector shows for the selected icons: which icon it is, swapping it, its color, weight,
// fill, line width and the name for screen readers.
import * as React from "react";
import { ICON_SET_TITLES, drawingBoxOf, iconOf, resolveNodePaint, effectiveArtworkTheme, type Document, type Node, type Rgba } from "@layouthero/core";
import { ColourField } from "../components/ColourField.tsx";
import { NumberField } from "../components/NumberField.tsx";
import { numberProblem } from "../components/numberProblem.ts";
import { useI18n } from "../i18n/index.ts";
import { loadIcons } from "../icons/iconData.ts";
import { ICON_WEIGHT_NAMES, pathsBatch, styleBatch, weightBatch } from "./iconCommands.ts";
import type { CanvasBatch } from "./types.ts";

export interface IconInspectorProps {
  document: Document;
  /** Layers with an icon record, one or many. */
  nodes: readonly Node[];
  disabled: boolean;
  /** Applies one batch; false when it was rejected. */
  apply: (batch: CanvasBatch) => boolean;
  /** Opens the icons to choose another one for these layers; null where there are none to open. */
  onSwap: (() => void) | null;
  onError: (message: string) => void;
  /** What a change did besides what was asked for. */
  onInfo: (message: string) => void;
  /** Without a color field of its own, the panel around shows the layer's color. */
  withColor: boolean;
}

const LINE_WEIGHTS = ["thin", "light", "regular", "bold"] as const;

const shared = <T,>(values: readonly T[]): T | null => (values.every((value) => JSON.stringify(value) === JSON.stringify(values[0])) ? values[0]! : null);

export const IconInspector: React.FC<IconInspectorProps> = ({ document, nodes, disabled, apply, onSwap, onError, onInfo, withColor }) => {
  const { t } = useI18n();
  const id = React.useId();
  const latest = React.useRef({ document, nodes, apply, onError });
  latest.current = { document, nodes, apply, onError };
  const records = nodes.map((node) => iconOf(node)!);
  const one = nodes.length === 1 ? records[0]! : null;
  const names = one ? `${one.name} · ${ICON_SET_TITLES[one.set] ?? one.set}` : t("icons.many", { count: nodes.length });
  // The weight that was chosen shows at once, while its drawings are still being read.
  const [asked, setAsked] = React.useState<string | null>(null);
  const [label, setLabel] = React.useState(one?.label ?? "");
  React.useEffect(() => setLabel(one?.label ?? ""), [one?.label, nodes[0]?.id.value]); // eslint-disable-line react-hooks/exhaustive-deps

  if (records.some((record) => record.detached)) {
    return (
      <div className="lh-icons-inspector" data-testid="icon-inspector">
        {one ? <p className="lh-inspector-hint">{t("icons.detached", { name: names, license: one.license })}</p> : null}
      </div>
    );
  }

  const set = shared(records.map((record) => record.set));
  const weight = asked ?? shared(records.map((record) => record.weight ?? "regular"));
  const boxes = nodes.map((node) => drawingBoxOf(node.surface)!);
  const lineWidth = shared(boxes.map((box) => box.line_width));
  const fixed = shared(boxes.map((box) => Boolean(box.line_fixed)));
  const paints = nodes.map((node) => resolveNodePaint(document, node, effectiveArtworkTheme(document)));
  const color = shared(paints.map((paint) => (paint.kind === "solid" ? { r: paint.r, g: paint.g, b: paint.b, a: paint.a } : null)));

  const change = (batch: CanvasBatch | string) => {
    if (typeof batch === "string") {
      latest.current.onError(batch);
      return false;
    }
    return latest.current.apply(batch);
  };
  const turnIntoPaths = () => {
    const batch = pathsBatch(latest.current.document, latest.current.nodes);
    // A line keeps its color in the stroke, so a color token it had is let go.
    if (change(batch) && batch.operations.some((operation) => operation.kind === "BindToken")) onInfo(t("inspector.detachedToken"));
  };
  const setWeight = async (next: string) => {
    setAsked(next);
    try {
      const { sets } = await loadIcons([next]);
      const phosphor = sets.find((entry) => entry.id === "phosphor");
      if (!phosphor) return latest.current.onError(t("icons.weightMissing"));
      const now = latest.current;
      const built = weightBatch(now.document, now.nodes, phosphor, next);
      change(typeof built === "string" ? t("icons.weightMissing") : built);
    } finally {
      setAsked(null);
    }
  };

  return (
    <div className="lh-icons-inspector" data-testid="icon-inspector">
      <p className="lh-icons-name">
        <span>{names}</span>
        {one ? <span className="lh-inspector-hint">{one.license}</span> : null}
      </p>
      {onSwap ? (
        <button type="button" className="lh-inspector-button" disabled={disabled} onClick={onSwap}>
          {t("icons.swap")}
        </button>
      ) : null}
      {withColor ? (
        <div className="lh-surface-row">
          <label className="lh-sr-only" htmlFor={`${id}-color`}>{t("icons.color")}</label>
          <ColourField
            id={`${id}-color`}
            name={t("icons.color")}
            value={color as Rgba | null}
            mixed={color === null}
            placeholder={t("icons.mixed")}
            disabled={disabled}
            alphaLabel={t("inspector.opacity")}
            onChange={(next) => change(styleBatch(latest.current.document, latest.current.nodes, { color: next }))}
          />
        </div>
      ) : null}
      {set === "phosphor" ? (
        <>
          <div className="lh-inspector-row">
            <label htmlFor={`${id}-weight`}>{t("icons.weightLabel")}</label>
            <select
              id={`${id}-weight`}
              className="lh-inspector-input"
              value={weight !== null && weight !== "fill" ? weight : ""}
              disabled={disabled}
              onChange={(event) => void setWeight(event.currentTarget.value)}
            >
              {weight === null || weight === "fill" ? <option value="" disabled>{weight === "fill" ? t("icons.weight.fill") : t("icons.mixed")}</option> : null}
              {LINE_WEIGHTS.map((entry) => (
                <option key={entry} value={entry}>{t(ICON_WEIGHT_NAMES[entry]!)}</option>
              ))}
            </select>
          </div>
          <label className="lh-icons-check">
            <input
              type="checkbox"
              checked={weight === "fill"}
              ref={(element) => {
                if (element) element.indeterminate = weight === null;
              }}
              disabled={disabled}
              onChange={(event) => void setWeight(event.currentTarget.checked ? "fill" : "regular")}
            />
            {t("icons.filled")}
          </label>
        </>
      ) : null}
      {set === "lucide" ? (
        <>
          <div className="lh-inspector-row">
            <NumberField
              id={`${id}-line`}
              className="lh-inspector-input"
              label={fixed ? t("icons.lineWidthPx") : t("icons.lineWidth")}
              value={lineWidth ?? null}
              mixedPlaceholder={t("icons.mixed")}
              min={0.25}
              max={fixed === false ? 6 : 64}
              step={0.25}
              disabled={disabled}
              onCommit={(value) => change(styleBatch(latest.current.document, latest.current.nodes, { line_width: value }))}
              onInvalid={(reason) => onError(numberProblem(t, reason, { min: 0.25, max: fixed === false ? 6 : 64 }))}
            />
          </div>
          <label className="lh-icons-check">
            <input
              type="checkbox"
              checked={fixed === true}
              ref={(element) => {
                if (element) element.indeterminate = fixed === null;
              }}
              disabled={disabled}
              onChange={(event) => change(styleBatch(latest.current.document, latest.current.nodes, { line_fixed: event.currentTarget.checked }))}
            />
            {t("icons.keepLine")}
          </label>
          <p className="lh-inspector-hint">{t("icons.noFill")}</p>
        </>
      ) : null}
      {set === null ? <p className="lh-inspector-hint">{t("icons.mixedSets")}</p> : null}
      {one ? (
        <div className="lh-inspector-row">
          <label htmlFor={`${id}-label`}>{t("icons.label")}</label>
          <input
            id={`${id}-label`}
            className="lh-inspector-input"
            value={label}
            maxLength={200}
            placeholder={t("icons.decorative")}
            disabled={disabled}
            onChange={(event) => setLabel(event.currentTarget.value)}
            onBlur={() => label.trim() !== (one.label ?? "") && change(styleBatch(latest.current.document, latest.current.nodes, { label }))}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              else if (event.key === "Escape") {
                event.stopPropagation();
                setLabel(one.label ?? "");
              }
            }}
          />
        </div>
      ) : null}
      <button type="button" className="lh-inspector-button" disabled={disabled} title={t("icons.toPathsHint")} onClick={turnIntoPaths}>
        {t("icons.toPaths")}
      </button>
    </div>
  );
};
