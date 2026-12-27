import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import {
  AXIS_ANCHOR_KINDS,
  MAX_COORDINATE,
  setPlacementBatch,
  type AxisAnchor,
  type AxisAnchorKind,
  type Document,
  type Node,
  type Operation,
  type Placement,
} from "@layouthero/core";
import { NumberField } from "../components/NumberField.tsx";
import { InspectorSection } from "./InspectorSection.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";
import { rectInParent } from "./turnedBox.ts";
import type { SceneBox } from "./types.ts";

export interface PlacementInspectorProps {
  document: Document;
  node: Node;
  disabled: boolean;
  /** Runs preview + apply and reports errors itself. Returns true when applied. */
  apply: (built: NodeCommandResult) => boolean;
  /** Reports an invalid typed value (same channel as the other inspector sections). */
  onInvalid?: (message: string) => void;
  /** Engine boxes of the current scene; unpinning keeps the layer where it was rendered. */
  projectedNodes?: readonly SceneBox[] | null;
}

type Axis = "x" | "y";

/** The anchor that keeps the layer where its authored position puts it. */
function defaultPlacement(node: Node): Placement {
  const at = (v: number): number => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
  return {
    x: { kind: "start", offset: at(node.geometry.x) },
    y: { kind: "start", offset: at(node.geometry.y) },
  };
}

/** Switch an axis to another anchor kind, carrying the first number over. */
function withKind(anchor: AxisAnchor, kind: AxisAnchorKind): AxisAnchor {
  const first = anchor.kind === "stretch" ? anchor.start : anchor.offset;
  return kind === "stretch" ? { kind, start: first, end: 0 } : { kind, offset: first };
}

/**
 * Unpin so the layer stays where the engine drew it: its parent-relative position, and in a parent
 * without auto layout also the size a stretch anchor had derived. One batch = one undo step.
 */
function detachBatch(
  document: Document,
  node: Node,
  projectedNodes: readonly SceneBox[] | null | undefined,
): ReturnType<typeof setPlacementBatch> {
  const batch = setPlacementBatch(document, node.id, null);
  const parentId = node.parent_id?.value;
  const box = projectedNodes?.find((b) => b.id === node.id.value);
  const parentBox = projectedNodes?.find((b) => b.id === parentId);
  if (!box || !parentBox || !node.placement) return batch;
  const { x, y } = rectInParent(box, parentBox);
  const position = { x, y };
  const operations: Operation[] = [{ kind: "SetPlacement", id: node.id, placement: null, position }];
  const parent = document.manifest.pages.flatMap((p) => p.nodes).find((n) => n.id.value === parentId);
  const stretchX = node.placement.x.kind === "stretch";
  const stretchY = node.placement.y.kind === "stretch";
  if (parent?.layout.kind === "none" && (stretchX || stretchY)) {
    operations.push({
      kind: "UpdateNode",
      id: node.id,
      patch: {
        size_mode: [stretchX ? "fixed" : node.size_mode[0], stretchY ? "fixed" : node.size_mode[1]],
        geometry: {
          ...node.geometry,
          ...position,
          ...(stretchX ? { width: box.width } : {}),
          ...(stretchY ? { height: box.height } : {}),
        },
      },
    });
  }
  return { ...batch, operations };
}

/**
 * Out-of-flow toggle and anchors of the selected layer (`layout.out-of-flow.1`). Every edit is
 * one validated `SetPlacement` command. A top-level layer has no parent to pin to, so it has no such section.
 */
export const PlacementInspector: React.FC<PlacementInspectorProps> = ({ document, node, disabled, apply, onInvalid, projectedNodes }) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const placement = node.placement ?? null;
  const hasParent = node.parent_id !== null && node.parent_id !== undefined;

  const run = (next: Placement | null): boolean => apply({ ok: true, batch: setPlacementBatch(document, node.id, next) });
  const setAxis = (axis: Axis, anchor: AxisAnchor): boolean => {
    if (!placement) return false;
    return run({ ...placement, [axis]: anchor });
  };
  const invalid = () => onInvalid?.(t("placement.error.offset", { max: String(MAX_COORDINATE) }));

  const field = (axis: Axis, anchor: AxisAnchor, part: "offset" | "start" | "end"): React.ReactNode => {
    const value = anchor.kind === "stretch" ? (part === "end" ? anchor.end : anchor.start) : anchor.offset;
    const label =
      anchor.kind === "stretch"
        ? t(`placement.stretch.${part === "end" ? "end" : "start"}.${axis}` as MessageKey)
        : anchor.kind === "center"
          ? t("placement.offset.center")
          : t(`placement.offset.${anchor.kind}.${axis}` as MessageKey);
    return (
      <div className="lh-inspector-field" key={part}>
        <NumberField
          key={`${node.id.value}-${axis}-${anchor.kind}-${part}`}
          id={`${idPrefix}-${axis}-${part}`}
          label={label}
          min={-MAX_COORDINATE}
          max={MAX_COORDINATE}
          value={value}
          data={{ "data-testid": `placement-${axis}-${part}` }}
          onCommit={(next) =>
            setAxis(
              axis,
              anchor.kind === "stretch"
                ? { ...anchor, [part === "end" ? "end" : "start"]: next }
                : { kind: anchor.kind, offset: next },
            )
          }
          onInvalid={invalid}
          disabled={disabled}
        />
      </div>
    );
  };

  if (!hasParent) return null;
  return (
    <InspectorSection id="placement" title={t("placement.title")} data-testid="placement-section" open={placement !== null} help={t("placement.hint")}>
      <div className="lh-inspector-field lh-inspector-toggle">
        <label>
          <input
            type="checkbox"
            data-testid="placement-toggle"
            checked={placement !== null}
            disabled={disabled}
            onChange={() =>
              placement
                ? apply({ ok: true, batch: detachBatch(document, node, projectedNodes) })
                : run(defaultPlacement(node))
            }
          />
          {t("placement.toggle")}
        </label>
      </div>
      {placement
        ? (["x", "y"] as const).map((axis) => {
            const anchor = placement[axis];
            return (
              <Fieldset className="lh-inspector-placement-axis" key={axis} data-testid={`placement-axis-${axis}`}>
                <legend>{t(`placement.axis.${axis}`)}</legend>
                <div className="lh-inspector-field">
                  <select
                    aria-label={t(`placement.axis.${axis}`)}
                    data-testid={`placement-kind-${axis}`}
                    value={anchor.kind}
                    disabled={disabled}
                    onChange={(event) => setAxis(axis, withKind(anchor, event.target.value as AxisAnchorKind))}
                  >
                    {AXIS_ANCHOR_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {kind === "start" || kind === "end"
                          ? t(`placement.kind.${kind}.${axis}` as MessageKey)
                          : t(`placement.kind.${kind}` as MessageKey)}
                      </option>
                    ))}
                  </select>
                </div>
                {anchor.kind === "stretch" ? (
                  <>
                    {field(axis, anchor, "start")}
                    {field(axis, anchor, "end")}
                  </>
                ) : (
                  field(axis, anchor, "offset")
                )}
              </Fieldset>
            );
          })
        : null}
      {placement ? <p className="lh-inspector-hint">{t("placement.stretchNote")}</p> : null}
    </InspectorSection>
  );
};
