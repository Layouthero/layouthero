import * as React from "react";
import { ArrowDown, ArrowUp, Copy, Eye, EyeOff, Minus, SquareRoundCorner } from "lucide-react";
import type { StylePiece } from "@layouthero/core";
import { CopyLookContext } from "./copyLook.ts";
import {
  STROKE_HEADS,
  hasOpenRun,
  type StrokeHead,
  IMAGE_SCALE_MODES,
  MAX_TILE_SCALE,
  MIN_TILE_SCALE,
  type ImageScaleMode,
  effectiveArtworkTheme,
  collapseGradientToSolid,
  removeGradientStop,
  resolveNodeCorners,
  setAuthoredCorner,
  type ColorRef,
  type ItemTokenProperty,
  boundNode,
  surfaceSlots,
  type SurfaceSlot,
  type SurfaceItemRef,
  type CornerRadii,
  type FillLayer,
  type Gradient,
  type StrokePaint,
  type GradientStop,
  type Node,
  type NodeSurface,
  type Rgba,
  type ShadowEffect,
  type StrokeLayer,
  type Document,
  closeGaps,
  readRuns,
  writeRuns,
} from "@layouthero/core";
import { angularGradientExport } from "@layouthero/export";
import { InspectorSection } from "./InspectorSection.tsx";
import { GifInspector } from "./GifInspector.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { coreMessageText } from "../i18n/coreMessages.ts";
import { ColourField, type ColourVariables } from "../components/ColourField.tsx";
import { NumberField as SharedNumberField, type NumberFieldInvalidReason } from "../components/NumberField.tsx";
import { numberProblem, type NumberLimits } from "../components/numberProblem.ts";
import { reverseGradient, rotateGradient } from "./gradientEdit.ts";
import { GradientEditContext, type GradientTarget } from "./gradientTarget.ts";
import type { Asset } from "../components/AssetPanel.tsx";
import { AssetOptions } from "../components/AssetOptions.tsx";
import {
  DEFAULT_CORNERS,
  addGradientStop,
  buildCornersCommand,
  buildSurfaceCommand,
  cloneSurface,
  setLayerBlend,
  convertFillPaint,
  fillKindOf,
  formatDash,
  moveItem,
  newShadow,
  newSolidFill,
  newStroke,
  parseDash,
  shownSurface,
  withContentPaint,
  type FillKind,
  type SurfaceBuild,
} from "./surfaceEdit.ts";
import { StrokeSides, toggledSide } from "./StrokeSides.tsx";
import { BlendSelect, BlurRows, setBlurs } from "./effectsControls.tsx";
import { ItemToken, itemColourVariables } from "./ItemToken.tsx";
import { useStateOf } from "../components/useStateOf.ts";

export interface SurfaceInspectorProps {
  document: Document;
  node: Node;
  disabled: boolean;
  /** Project assets from the Assets panel; image fills can pick from them. */
  assets?: readonly Asset[];
  /** Stored bytes by SHA-256, so a moving picture in a fill can say how many frames it holds. */
  assetBytes?: Readonly<Record<string, Uint8Array>>;
  /** Runs preview + apply and reports errors itself. Returns true when applied. */
  apply: (built: SurfaceBuild) => boolean;
  onError: (message: string) => void;
  /** The plain fill of the layer. It lies under the list of fills, so it is the last row while it can be seen. */
  base?: { colour: Rgba | null; field: React.ReactNode };
  /** One radius for all corners, and its token. Without them the four corners are always shown. */
  corner?: { radius: React.ReactNode; token: React.ReactNode } | undefined;
  /** `rare`: the parts that few layers have, for the place where the panel keeps them. */
  part?: "main" | "rare";
  /**
   * On a layer inside an instance: edits write whole lists back as overrides of the instance,
   * read from the resolved node. Variable binding and corners are not offered here.
   */
  override?: {
    setList: (list: "fills" | "strokes" | "shadows", value: readonly unknown[]) => void;
    /** Which lists are off: only that list is off, the others keep working. */
    listsOff?: Partial<Record<"fills" | "strokes" | "shadows", boolean>>;
    /** The not-allowed note under the heading of an off list, linked from the list controls. */
    hints?: Partial<Record<"fills" | "strokes" | "shadows", { id: string; text: string; spoken: boolean }>>;
    /** A "no longer follows" note inside the list's section, resetting only that list. */
    listNotes?: Partial<Record<"fills" | "strokes" | "shadows", React.ReactNode>>;
  };
}

/** Edits `surface` in place. Returning a string aborts the edit and shows it as an error. */
type Mutator = (surface: NodeSurface) => string | void;

interface NumberFieldProps extends NumberLimits {
  label: string;
  value: number;
  disabled: boolean;
  step?: number;
  onCommit: (value: number) => boolean;
  onInvalid: (reason: NumberFieldInvalidReason, limits: NumberLimits) => void;
}

/**
 * Surface numeric input: the shared UX08 NumberField (draft, Enter/blur, Escape, arrow steps).
 * It has no visible label of its own, so there is no scrub handle here; typing and arrows work.
 */
export const NumberField: React.FC<NumberFieldProps> = ({ label, value, disabled, step, min, max, onCommit, onInvalid }) => {
  const id = React.useId();
  return (
    <SharedNumberField
      id={id}
      ariaLabel={label}
      className="lh-inspector-input lh-surface-number"
      value={value}
      step={step}
      min={min}
      max={max}
      disabled={disabled}
      onCommit={onCommit}
      onInvalid={(reason) => onInvalid(reason, { min, max })}
    />
  );
};

/** Shows or hides one item. The checkbox lies over its picture and keeps its own click, focus and state. */
const Visible: React.FC<{ label: string; checked: boolean; disabled: boolean; onChange: (visible: boolean) => void }> = ({ label, checked, disabled, onChange }) => (
  <label className="lh-inspector-flag" title={label} data-on={!checked || undefined}>
    <input type="checkbox" checked={checked} disabled={disabled} aria-label={label} onChange={(event) => onChange(event.currentTarget.checked)} />
    {checked ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
  </label>
);

export const Tool: React.FC<{ label: string; icon: typeof Minus; disabled: boolean; onClick: () => void }> = ({ label, icon: Icon, disabled, onClick }) => (
  <button type="button" className="lh-inspector-button lh-inspector-button--icon lh-surface-tool" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
    <Icon size={15} aria-hidden="true" />
  </button>
);

const rampOf = (gradient: Gradient): string =>
  [...gradient.stops]
    .sort((a, b) => a.offset - b.offset)
    .map(({ color: { r, g, b, a }, offset }) => `rgb(${r} ${g} ${b} / ${a / 255}) ${offset * 100}%`)
    .join(", ");

/** A number with its short name and its unit inside the field. */
export const Cell: React.FC<{ short?: React.ReactNode; unit?: string; className?: string; children: React.ReactNode }> = ({ short, unit, className, children }) => (
  <label className={className ? `lh-surface-cell ${className}` : "lh-surface-cell"} data-unit={unit}>
    {short ? <span aria-hidden="true">{short}</span> : null}
    {children}
  </label>
);

/** The corner that a radius belongs to: 0 is the top left one, then clockwise. */
const CornerIcon: React.FC<{ corner: 0 | 1 | 2 | 3 }> = ({ corner }) => (
  <svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" style={{ transform: `rotate(${corner * 90}deg)` }}>
    <path d="M2 11V7a5 5 0 0 1 5-5h4" />
  </svg>
);

interface ColorFieldProps {
  label: string;
  alphaLabel: string;
  color: Rgba;
  disabled: boolean;
  onChange: (color: Rgba) => void;
  variables?: ColourVariables | undefined;
}

const ColorField: React.FC<ColorFieldProps> = ({ label, alphaLabel, color, disabled, onChange, variables }) => (
  <ColourField name={label} ariaLabel={label} alphaLabel={alphaLabel} value={color} disabled={disabled} onChange={onChange} variables={variables} />
);

export const SurfaceInspector: React.FC<SurfaceInspectorProps> = ({
  document,
  node,
  disabled,
  assets = [],
  assetBytes,
  apply,
  onError,
  base,
  corner,
  part = "main",
  override,
}) => {
  const { t } = useI18n();
  const gradientEdit = React.useContext(GradientEditContext);
  const asked = React.useContext(CopyLookContext);
  // The values of an instance are shown on a layer of its component: a copy of those would take the component's.
  const copy = asked && !override ? (piece: StylePiece) => asked(node.id.value, piece) : null;
  const copyAll = (piece: StylePiece, label: MessageKey) =>
    copy ? (
      <button type="button" className="lh-inspector-button lh-surface-quiet" aria-label={t(label)} onClick={() => copy(piece)}>
        {t("copyLook.all")}
      </button>
    ) : null;
  const surface = shownSurface(node);
  const fills = surface.fills ?? [];
  const strokes = surface.strokes ?? [];
  const shadows = surface.shadows ?? [];
  // A polygon, star or arc is drawn as a path, so what only a box has is not offered for it either.
  const hasPath = (surface.curves?.length ?? 0) > 0 || Boolean(surface.network) || Boolean(node.shape);
  /** V5-F07: a line end has something to stand on. */
  const openRun = !node.shape && hasOpenRun(surface);
  // An icon is drawn from its curves, so a corner radius would change nothing on it.
  const supportsCorners = (node.kind === "frame" || node.kind === "rect") && !surface.drawing_box && !node.shape;
  // Fills and strokes of a text are drawn on its letters, of a picture over it (`paint.on-content.1`).
  const isText = node.kind === "text";
  const isPicture = node.kind === "image";
  /** Has sides a stroke can be limited to. */
  const boxed = (supportsCorners || isPicture) && !hasPath;
  /** Casts a shadow of its box, which can also lie behind it. A path casts a shadow of its shape. */
  const boxShadows = !isText && (isPicture || !hasPath);

  const edit = (mutate: Mutator): boolean => {
    const before = shownSurface(node);
    const next = cloneSurface(before);
    const abort = mutate(next);
    if (typeof abort === "string") {
      onError(abort);
      return false;
    }
    if (override) {
      // A whole list goes back as one override value, only when it changed.
      for (const list of ["fills", "strokes", "shadows"] as const) {
        if (JSON.stringify(next[list] ?? []) !== JSON.stringify(before[list] ?? [])) {
          override.setList(list, next[list] ?? []);
        }
      }
      return true;
    }
    const built = buildSurfaceCommand(document, node.id.value, withContentPaint(node, next));
    if (!built.ok) return apply(built);
    const gifRefs = (surface: NodeSurface) =>
      [...(surface.fills ?? []), ...(surface.strokes ?? [])].flatMap((item) => {
        const paint = "paint" in item ? item.paint : undefined;
        return paint?.kind === "image" && assets.some((asset) => asset.sha256 === paint.asset_ref && asset.mime_type === "image/gif") ? [paint.asset_ref] : [];
      });
    const listed = new Set(document.animated_pictures ?? []);
    const fresh = [...new Set(gifRefs(next))].filter((ref) => !listed.has(ref) && !gifRefs(before).includes(ref));
    if (fresh.length === 0) return apply(built);
    return apply({ ...built, batch: { ...built.batch, operations: [...built.batch.operations, { kind: "SetAnimatedPictures" as const, add: fresh }] } });
  };
  // The corners as they are drawn. A token gives the radius alone, so only a new radius takes its place.
  const boundCorners = resolveNodeCorners(document, node, effectiveArtworkTheme(document));
  const corners = boundCorners ?? surface.corners ?? DEFAULT_CORNERS;
  const editRadii = (next: CornerRadii | null): boolean =>
    apply(buildCornersCommand(document, node, { ...cloneSurface(node.surface), corners: next }));
  const invalidNumber = (reason?: NumberFieldInvalidReason, limits?: NumberLimits) => onError(numberProblem(t, reason, limits));
  const numberField = (
    label: string,
    value: number,
    onValue: (surface: NodeSurface, value: number) => void,
    step?: number,
    limits?: NumberLimits,
  ) => (
    <NumberField
      label={label}
      value={value}
      step={step}
      {...limits}
      disabled={disabled}
      onInvalid={invalidNumber}
      onCommit={(next) => edit((s) => onValue(s, next))}
    />
  );

  const patchFill = (id: string, change: (fill: FillLayer) => string | void) =>
    edit((s) => {
      const fill = s.fills?.find((item) => item.id === id);
      if (!fill) return t("surface.error.missing");
      return change(fill);
    });
  const patchStroke = (id: string, change: (stroke: StrokeLayer) => string | void) =>
    edit((s) => {
      const stroke = s.strokes?.find((item) => item.id === id);
      if (!stroke) return t("surface.error.missing");
      return change(stroke);
    });
  const patchShadow = (id: string, change: (shadow: ShadowEffect) => string | void) =>
    edit((s) => {
      const shadow = s.shadows?.find((item) => item.id === id);
      if (!shadow) return t("surface.error.missing");
      return change(shadow);
    });

  /** The share of a variable's color that a place takes; all of it is no field. */
  const takeShare = (holder: ColorRef, share: number) => {
    if (share === 1) delete holder.color_opacity;
    else holder.color_opacity = share;
  };
  /** The value that is seen at the place becomes its own: in one step, and the picture does not change. */
  const detach = (place: SurfaceItemRef, property: ItemTokenProperty): boolean =>
    edit((s) => {
      const at = (slot: SurfaceSlot) => slot.property === property && slot.list === place.list && slot.item === place.item && slot.stop === place.stop;
      const seen = surfaceSlots(boundNode(document, node, effectiveArtworkTheme(document)).surface).find(at)?.holder;
      const holder = surfaceSlots(s).find(at)?.holder;
      if (!holder) return t("surface.error.missing");
      if (property === "width") {
        if (seen?.thickness !== undefined) holder.thickness = seen.thickness;
        delete holder.width_token;
      } else {
        if (seen?.color) holder.color = { ...seen.color };
        delete holder.color_token;
        delete holder.color_opacity;
      }
    });
  const variable = (place: SurfaceItemRef, property: ItemTokenProperty, label: string, tokenId: string | undefined, factor?: number, onFactor?: (share: number) => boolean) =>
    override ? null : (
    <ItemToken
      document={document}
      nodeId={node.id.value}
      place={place}
      property={property}
      label={label}
      tokenId={tokenId}
      factor={factor}
      onFactor={onFactor}
      onDetach={() => detach(place, property)}
      disabled={disabled}
      apply={apply}
      onError={onError}
    />
  );

  const variablesAt = (place: SurfaceItemRef) => (override ? undefined : itemColourVariables(document, node.id.value, place, apply));

  const moveLayer = (key: "fills" | "strokes" | "shadows", index: number, delta: number) =>
    edit((s) => {
      if (key === "fills" && s.fills) s.fills = moveItem(s.fills, index, delta);
      if (key === "strokes" && s.strokes) s.strokes = moveItem(s.strokes, index, delta);
      if (key === "shadows" && s.shadows) s.shadows = moveItem(s.shadows, index, delta);
    });

  const orderTools = (key: "fills" | "strokes" | "shadows", name: "fill" | "stroke" | "shadow", index: number, count: number) =>
    count > 1 ? (
      <span className="lh-surface-order">
        <Tool label={t(`surface.${name}.up` as MessageKey, { n: index + 1 })} icon={ArrowUp} disabled={disabled || index >= count - 1} onClick={() => moveLayer(key, index, 1)} />
        <Tool label={t(`surface.${name}.down` as MessageKey, { n: index + 1 })} icon={ArrowDown} disabled={disabled || index <= 0} onClick={() => moveLayer(key, index, -1)} />
      </span>
    ) : null;

  /** The editor of one gradient; `target` finds it in the surface that is being edited. */
  const renderGradient = (of: "gradient" | "strokeGradient", itemId: string, target: (surface: NodeSurface) => Gradient | undefined, gradient: Gradient, n: number) => {
    const key = (name: string) => `surface.${of}.${name}` as MessageKey;
    const handled: GradientTarget = { nodeId: node.id.value, of: of === "gradient" ? "fill" : "stroke", id: itemId };
    const onCanvas = gradientEdit?.target?.nodeId === handled.nodeId && gradientEdit.target.of === handled.of && gradientEdit.target.id === handled.id;
    // What the HTML and React exporters really do with this fill (shared with their diagnostics).
    const angularDecision = of === "gradient" && !isText && gradient.kind === "angular" ? angularGradientExport(node) : null;
    const setGradient = (change: (g: Gradient) => string | void) =>
      edit((s) => {
        const hit = target(s);
        if (!hit) return t("surface.error.missing");
        return change(hit);
      });
    const geometryFields: Array<[string, number, (g: Gradient, v: number) => void]> =
      gradient.kind === "linear"
        ? [
            ["x0", gradient.x0, (g, v) => ((g as typeof gradient).x0 = v)],
            ["y0", gradient.y0, (g, v) => ((g as typeof gradient).y0 = v)],
            ["x1", gradient.x1, (g, v) => ((g as typeof gradient).x1 = v)],
            ["y1", gradient.y1, (g, v) => ((g as typeof gradient).y1 = v)],
          ]
        : gradient.kind === "radial"
          ? [
              ["cx", gradient.cx, (g, v) => ((g as typeof gradient).cx = v)],
              ["cy", gradient.cy, (g, v) => ((g as typeof gradient).cy = v)],
              ["r", gradient.r, (g, v) => ((g as typeof gradient).r = v)],
            ]
          : [
              ["cx", gradient.cx, (g, v) => ((g as typeof gradient).cx = v)],
              ["cy", gradient.cy, (g, v) => ((g as typeof gradient).cy = v)],
              ["rotation", gradient.rotation, (g, v) => ((g as typeof gradient).rotation = v)],
            ];
    return (
      <div className="lh-surface-gradient">
        <div className="lh-surface-actions">
          {gradientEdit ? (
            <button type="button" className="lh-inspector-button" disabled={disabled} aria-pressed={onCanvas} aria-label={t(key("edit"), { n })} onClick={() => gradientEdit.setTarget(onCanvas ? null : handled)}>
              {t("gradient.editShort")}
            </button>
          ) : null}
          <button type="button" className="lh-inspector-button" disabled={disabled} aria-label={t(key("reverse"), { n })} onClick={() => setGradient((g) => void (g.stops = reverseGradient(g).stops))}>
            {t("gradient.reverseShort")}
          </button>
          {rotateGradient(gradient) ? (
            <button type="button" className="lh-inspector-button" disabled={disabled} aria-label={t(key("rotate"), { n })} onClick={() => setGradient((g) => void Object.assign(g, rotateGradient(g)))}>
              {t("gradient.rotateShort")}
            </button>
          ) : null}
        </div>
        <div className="lh-surface-cells">
          {geometryFields.map(([name, value, write]) => (
            <Cell key={name} short={name}>
              {numberField(
                t(key("param"), { n, name }),
                value,
                (s, v) => {
                  const hit = target(s);
                  if (hit) write(hit, v);
                },
                0.05,
              )}
            </Cell>
          ))}
        </div>
        <ul className="lh-surface-list" aria-label={t(key("stops"), { n })}>
          {gradient.stops.map((stop: GradientStop, stopIndex) => (
            <li key={stop.id} className="lh-surface-row">
              <span className="lh-surface-stop">
                {numberField(
                  t(key("stopOffset"), { n, stop: stopIndex + 1 }),
                  stop.offset,
                  (s, v) => {
                    const hit = target(s)?.stops.find((item) => item.id === stop.id);
                    if (hit) hit.offset = v;
                  },
                  0.05,
                  { min: 0, max: 1 },
                )}
              </span>
              <ColorField
                label={t(key("stopColor"), { n, stop: stopIndex + 1 })}
                alphaLabel={t(key("stopAlpha"), { n, stop: stopIndex + 1 })}
                color={stop.color}
                disabled={disabled}
                variables={variablesAt({ list: of === "gradient" ? "fills" : "strokes", item: itemId, stop: stop.id })}
                onChange={(color) =>
                  setGradient((g) => {
                    const hit = g.stops.find((item) => item.id === stop.id);
                    if (hit) hit.color = color;
                  })
                }
              />
              <Tool
                label={t(key("removeStop"), { n, stop: stopIndex + 1 })}
                icon={Minus}
                disabled={disabled}
                onClick={() =>
                  setGradient((g) => {
                    const removed = removeGradientStop(g, stop.id);
                    if (!removed.ok) return coreMessageText(removed.message);
                    g.stops = removed.gradient.stops;
                  })
                }
              />
              {variable({ list: of === "gradient" ? "fills" : "strokes", item: itemId, stop: stop.id }, "color", t(key("stopColor"), { n, stop: stopIndex + 1 }), stop.color_token, stop.color_opacity, (share) =>
                setGradient((g) => {
                  const hit = g.stops.find((item) => item.id === stop.id);
                  if (hit) takeShare(hit, share);
                }),
              )}
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="lh-inspector-button"
          disabled={disabled}
          aria-label={t(key("addStop"), { n })}
          onClick={() =>
            setGradient((g) => {
              g.stops = addGradientStop(g).stops;
            })
          }
        >
          {t(key("addStopShort"))}
        </button>
        {angularDecision ? (
          <p
            className="lh-inspector-hint"
            data-angular-export={angularDecision.exact ? "exact" : angularDecision.problem}
          >
            {angularDecision.exact
              ? t("surface.gradient.angularExportExact", { object: node.id.value })
              : angularDecision.problem === "unfixed-box"
                ? t("surface.gradient.angularExportUnfixed", { object: node.id.value })
                : t("surface.gradient.angularExportApprox", {
                    object: node.id.value,
                    width: String(angularDecision.size!.w),
                    height: String(angularDecision.size!.h),
                    error: String(angularDecision.maxAngleErrorDegrees),
                  })}
          </p>
        ) : null}
      </div>
    );
  };

  const fillKindLabel = (kind: FillKind): string => t(`surface.fill.kind.${kind}` as MessageKey);

  const renderFill = (fill: FillLayer, index: number) => {
    const n = index + 1;
    const kind = fillKindOf(fill.paint);
    const picture = fill.paint.kind === "image" ? assets.find((asset) => asset.sha256 === (fill.paint as { asset_ref: string }).asset_ref) : undefined;
    const imageHash = fill.paint.kind === "image" ? fill.paint.asset_ref : undefined;
    return (
      <li key={fill.id} className="lh-surface-item" data-fill-id={fill.id}>
        <div className="lh-surface-row">
          <Visible
            label={t("surface.fill.visible", { n })}
            checked={fill.visible}
            disabled={disabled}
            onChange={(visible) =>
              patchFill(fill.id, (f) => {
                f.visible = visible;
              })
            }
          />
          {fill.paint.kind === "solid" ? (
            <ColourField
              name={t("surface.fill.color", { n })}
              ariaLabel={t("surface.fill.color", { n })}
              alphaInCode
              value={fill.paint.color}
              disabled={disabled}
              variables={variablesAt({ list: "fills", item: fill.id })}
              onChange={(color) =>
                patchFill(fill.id, (f) => {
                  if (f.paint.kind === "solid") f.paint.color = color;
                })
              }
            />
          ) : null}
          {picture ? (
            <span className="lh-surface-preview">
              <img src={picture.url} alt="" />
              <span title={picture.id}>{picture.id}</span>
            </span>
          ) : fill.paint.kind === "image" ? (
            <span className="lh-inspector-hint lh-surface-preview">
              {t("surface.fill.imageInfo", { ref: fill.paint.asset_ref, status: fill.paint.status })}
            </span>
          ) : fill.paint.kind === "gradient" ? (
            <span className="lh-surface-preview">
              <span className="lh-surface-ramp" style={{ background: `linear-gradient(to right, ${rampOf(fill.paint.gradient)})` }} />
            </span>
          ) : null}
          <Cell unit="%">
            {numberField(
              t("surface.fill.opacity", { n }),
              Math.round(fill.opacity * 100),
              (s, v) => {
                const hit = s.fills?.find((item) => item.id === fill.id);
                if (hit) hit.opacity = v / 100;
              },
              undefined,
              { min: 0, max: 100 },
            )}
          </Cell>
          <Tool
            label={t("surface.fill.remove", { n })}
            icon={Minus}
            disabled={disabled}
            onClick={() =>
              edit((s) => {
                s.fills = (s.fills ?? []).filter((item) => item.id !== fill.id);
              })
            }
          />
          {fill.paint.kind === "solid"
            ? variable({ list: "fills", item: fill.id }, "color", t("surface.fill.color", { n }), fill.paint.color_token, fill.paint.color_opacity, (share) =>
                patchFill(fill.id, (f) => {
                  if (f.paint.kind === "solid") takeShare(f.paint, share);
                }),
              )
            : null}
        </div>
        <div className="lh-surface-row">
          <select
            className="lh-inspector-input"
            aria-label={t("surface.fill.kind", { n })}
            value={kind}
            disabled={disabled || kind === "image"}
            onChange={(event) => {
              const next = event.currentTarget.value as FillKind;
              patchFill(fill.id, (f) => {
                if (next === "image") {
                  // D06: an image fill starts from the first stored image; the asset picker changes it.
                  const first = assets.find((a) => a.mime_type.startsWith("image/"));
                  if (!first) return t("surface.error.noImageAsset");
                  f.paint = { kind: "image", asset_ref: first.sha256, status: "ok" };
                  return;
                }
                f.paint = convertFillPaint(f.paint, next);
              });
            }}
          >
            {(["solid", "linear", "radial", "angular", "image"] as const).map((option) => (
              <option key={option} value={option}>
                {fillKindLabel(option)}
              </option>
            ))}
          </select>
          {fill.paint.kind === "image" ? (
            <select
              className="lh-inspector-input"
              aria-label={t("surface.fill.chooseAsset", { n })}
              value={((ref) => (assets.some((a) => a.sha256 === ref) ? ref : ""))(fill.paint.asset_ref)}
              disabled={disabled}
              onChange={(event) => {
                const sha = event.currentTarget.value;
                patchFill(fill.id, (f) => {
                  const asset = assets.find((a) => a.sha256 === sha);
                  if (!asset) return t("surface.error.assetMissing");
                  if (!asset.mime_type.startsWith("image/")) return t("surface.error.assetNotImage");
                  if (f.paint.kind !== "image") return t("surface.error.missing");
                  // A new asset keeps how the fill is scaled.
                  f.paint = {
                    kind: "image",
                    asset_ref: asset.sha256,
                    status: "ok",
                    ...(f.paint.scale_mode !== undefined ? { scale_mode: f.paint.scale_mode } : {}),
                    ...(f.paint.tile_scale !== undefined ? { tile_scale: f.paint.tile_scale } : {}),
                  };
                });
              }}
            >
              <option value="" disabled hidden>
                {t("surface.fill.chooseAssetPlaceholder")}
              </option>
              <AssetOptions document={document} assets={assets} />
            </select>
          ) : null}
          {fill.paint.kind === "image" ? (
            <select
              className="lh-inspector-input"
              aria-label={t("surface.fill.scaleMode", { n })}
              value={fill.paint.scale_mode ?? "fill"}
              disabled={disabled}
              data-testid={`fill-scale-mode-${fill.id}`}
              onChange={(event) => {
                const mode = event.currentTarget.value as ImageScaleMode;
                patchFill(fill.id, (f) => {
                  if (f.paint.kind !== "image") return t("surface.error.missing");
                  // "fill" is what an absent mode means: store nothing, so the document keeps its old bytes.
                  if (mode === "fill") delete f.paint.scale_mode;
                  else f.paint.scale_mode = mode;
                  if (mode !== "tile") delete f.paint.tile_scale;
                });
              }}
            >
              {IMAGE_SCALE_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`surface.fill.scaleMode.${mode}`)}
                </option>
              ))}
            </select>
          ) : null}
          {fill.paint.kind === "image" && fill.paint.scale_mode === "tile" ? (
            <NumberField
              label={t("surface.fill.tileScale", { n })}
              value={fill.paint.tile_scale ?? 1}
              step={0.25}
              disabled={disabled}
              onInvalid={invalidNumber}
              onCommit={(next) =>
                edit((s) => {
                  const paint = s.fills?.find((item) => item.id === fill.id)?.paint;
                  if (!paint || paint.kind !== "image") return t("surface.error.missing");
                  if (!Number.isFinite(next) || next < MIN_TILE_SCALE || next > MAX_TILE_SCALE) {
                    return t("surface.error.tileScale", { min: String(MIN_TILE_SCALE), max: String(MAX_TILE_SCALE) });
                  }
                  if (next === 1) delete paint.tile_scale;
                  else paint.tile_scale = next;
                })
              }
            />
          ) : null}
          {fill.paint.kind === "image" && fill.paint.status === "broken" ? (
            <>
              <span className="lh-inspector-hint">
                {t("surface.fill.repairRef", { ref: fill.paint.repair_ref ?? "" })}
              </span>
              <button
                type="button"
                className="lh-inspector-button"
                disabled={disabled}
                aria-label={t("surface.fill.replaceImage", { n })}
                onClick={() =>
                  patchFill(fill.id, (f) => {
                    if (f.paint.kind !== "image" || f.paint.status !== "broken") {
                      return t("surface.error.missing");
                    }
                    f.paint = { kind: "image", asset_ref: f.paint.repair_ref ?? "", status: "ok" };
                  })
                }
              >
                {t("surface.fill.replaceImageShort")}
              </button>
            </>
          ) : null}
          <BlendSelect
            label={t("surface.fill.blend", { n })}
            value={fill.blend}
            disabled={disabled}
            onChange={(mode) =>
              patchFill(fill.id, (f) => {
                f.blend = mode;
              })
            }
          />
          {copy ? <Tool label={t("copyLook.fill", { n })} icon={Copy} disabled={disabled} onClick={() => copy({ kind: "fill", id: fill.id })} /> : null}
          {orderTools("fills", "fill", index, fills.length)}
        </div>
        {imageHash && assetBytes?.[imageHash] && (
          <GifInspector
            document={document}
            hash={imageHash}
            bytes={assetBytes[imageHash]}
            playing={(document.animated_pictures ?? []).includes(imageHash)}
            disabled={disabled}
            onToggle={(playing) =>
              apply({ ok: true, batch: { expected_revision: document.manifest.revision, operations: [playing ? { kind: "SetAnimatedPictures" as const, add: [imageHash] } : { kind: "SetAnimatedPictures" as const, remove: [imageHash] }] } })
            }
          />
        )}
        {fill.paint.kind === "gradient"
          ? renderGradient(
              "gradient",
              fill.id,
              (next) => {
                const paint = next.fills?.find((item) => item.id === fill.id)?.paint;
                return paint?.kind === "gradient" ? paint.gradient : undefined;
              },
              fill.paint.gradient,
              n,
            )
          : null}
      </li>
    );
  };

  const setStrokePaint = (id: string, next: FillKind) =>
    patchStroke(id, (item) => {
      if (next === "solid") {
        if (item.paint?.kind === "gradient") item.color = collapseGradientToSolid(item.paint.gradient).color;
        delete item.paint;
      } else if (next === "image") {
        const first = assets.find((asset) => asset.mime_type.startsWith("image/"));
        if (!first) return t("surface.error.noImageAsset");
        item.paint = { kind: "image", asset_ref: first.sha256, status: "ok" };
      } else {
        item.paint = convertFillPaint(item.paint ?? { kind: "solid", color: item.color }, next) as StrokePaint;
      }
    });

  const renderStroke = (stroke: StrokeLayer, index: number) => {
    const n = index + 1;
    const paint = stroke.paint;
    const picture = paint?.kind === "image" ? assets.find((asset) => asset.sha256 === paint.asset_ref) : undefined;
    return (
      <li key={stroke.id} className="lh-surface-item" data-stroke-id={stroke.id}>
        <div className="lh-surface-row">
          <Visible
            label={t("surface.stroke.visible", { n })}
            checked={stroke.visible}
            disabled={disabled}
            onChange={(visible) =>
              patchStroke(stroke.id, (item) => {
                item.visible = visible;
              })
            }
          />
          {paint === undefined ? (
          <ColorField
            label={t("surface.stroke.color", { n })}
            alphaLabel={t("surface.stroke.colorAlpha", { n })}
            color={stroke.color}
            disabled={disabled}
            variables={variablesAt({ list: "strokes", item: stroke.id })}
            onChange={(color) =>
              patchStroke(stroke.id, (item) => {
                item.color = color;
              })
            }
          />
          ) : paint.kind === "gradient" ? (
            <span className="lh-surface-preview">
              <span className="lh-surface-ramp" style={{ background: `linear-gradient(to right, ${rampOf(paint.gradient)})` }} />
            </span>
          ) : picture ? (
            <span className="lh-surface-preview">
              <img src={picture.url} alt="" />
              <span title={picture.id}>{picture.id}</span>
            </span>
          ) : (
            <span className="lh-inspector-hint lh-surface-preview">{t("surface.fill.imageInfo", { ref: paint.asset_ref, status: paint.status })}</span>
          )}
          <Tool
            label={t("surface.stroke.remove", { n })}
            icon={Minus}
            disabled={disabled}
            onClick={() =>
              edit((s) => {
                s.strokes = (s.strokes ?? []).filter((item) => item.id !== stroke.id);
              })
            }
          />
          {paint === undefined
            ? variable({ list: "strokes", item: stroke.id }, "color", t("surface.stroke.color", { n }), stroke.color_token, stroke.color_opacity, (share) =>
                patchStroke(stroke.id, (item) => takeShare(item, share)),
              )
            : null}
        </div>
        <div className="lh-surface-row">
          <Cell short={t("surface.stroke.thicknessShort")} className="lh-surface-cell--fixed">
            {numberField(t("surface.stroke.thickness", { n }), stroke.thickness, (s, v) => {
              const hit = s.strokes?.find((item) => item.id === stroke.id);
              if (hit) hit.thickness = v;
            }, undefined, { min: 0 })}
          </Cell>
          <select
            className="lh-inspector-input"
            title={t("surface.stroke.align", { n })}
            aria-label={t("surface.stroke.align", { n })}
            value={stroke.align}
            disabled={disabled}
            onChange={(event) => {
              const value = event.currentTarget.value as StrokeLayer["align"];
              patchStroke(stroke.id, (item) => {
                item.align = value;
              });
            }}
          >
            {(["inner", "center", "outer"] as const).map((value) => (
              <option key={value} value={value}>
                {t(`surface.stroke.align.${value}` as MessageKey)}
              </option>
            ))}
          </select>
          {variable({ list: "strokes", item: stroke.id }, "width", t("surface.stroke.thickness", { n }), stroke.width_token)}
        </div>
        <div className="lh-surface-row">
          <select
            className="lh-inspector-input"
            title={t("surface.stroke.paint", { n })}
            aria-label={t("surface.stroke.paint", { n })}
            value={paint === undefined ? "solid" : paint.kind === "image" ? "image" : paint.gradient.kind}
            disabled={disabled}
            onChange={(event) => setStrokePaint(stroke.id, event.currentTarget.value as FillKind)}
          >
            {(["solid", "linear", "radial", "angular", "image"] as const).map((option) => (
              <option key={option} value={option}>
                {fillKindLabel(option)}
              </option>
            ))}
          </select>
          {paint?.kind === "image" ? (
            <>
              <select
                className="lh-inspector-input"
                aria-label={t("surface.stroke.chooseAsset", { n })}
                value={picture ? paint.asset_ref : ""}
                disabled={disabled}
                onChange={(event) => {
                  const sha = event.currentTarget.value;
                  patchStroke(stroke.id, (item) => {
                    if (item.paint?.kind !== "image") return t("surface.error.missing");
                    item.paint = { ...item.paint, asset_ref: sha, status: "ok" };
                  });
                }}
              >
                <option value="" disabled hidden>
                  {t("surface.fill.chooseAssetPlaceholder")}
                </option>
                <AssetOptions document={document} assets={assets} />
              </select>
              <select
                className="lh-inspector-input"
                aria-label={t("surface.stroke.scaleMode", { n })}
                value={paint.scale_mode ?? "fill"}
                disabled={disabled}
                onChange={(event) => {
                  const mode = event.currentTarget.value as ImageScaleMode;
                  patchStroke(stroke.id, (item) => {
                    if (item.paint?.kind !== "image") return t("surface.error.missing");
                    if (mode === "fill") delete item.paint.scale_mode;
                    else item.paint.scale_mode = mode;
                    if (mode !== "tile") delete item.paint.tile_scale;
                  });
                }}
              >
                {IMAGE_SCALE_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(`surface.fill.scaleMode.${mode}`)}
                  </option>
                ))}
              </select>
            </>
          ) : null}
          {copy ? <Tool label={t("copyLook.stroke", { n })} icon={Copy} disabled={disabled} onClick={() => copy({ kind: "stroke", id: stroke.id })} /> : null}
          {orderTools("strokes", "stroke", index, strokes.length)}
        </div>
        {paint?.kind === "gradient"
          ? renderGradient(
              "strokeGradient",
              stroke.id,
              (next) => {
                const hit = next.strokes?.find((item) => item.id === stroke.id)?.paint;
                return hit?.kind === "gradient" ? hit.gradient : undefined;
              },
              paint.gradient,
              n,
            )
          : null}
        {openRun ? (
          <div className="lh-surface-row lh-stroke-heads">
            {(["start_head", "end_head"] as const).map((end) => (
              <Cell key={end} short={t(end === "start_head" ? "surface.stroke.startShort" : "surface.stroke.endShort")}>
                <select
                  className="lh-inspector-input"
                  aria-label={t(end === "start_head" ? "surface.stroke.startHead" : "surface.stroke.endHead", { n })}
                  value={stroke[end] ?? ""}
                  disabled={disabled}
                  onChange={(event) => {
                    const head = event.currentTarget.value as StrokeHead | "";
                    patchStroke(stroke.id, (item) => {
                      if (head) item[end] = head;
                      else delete item[end];
                    });
                  }}
                >
                  <option value="">{t("surface.stroke.head.none")}</option>
                  {STROKE_HEADS.map((head) => (
                    <option key={head} value={head}>
                      {t(`surface.stroke.head.${head}` as MessageKey)}
                    </option>
                  ))}
                </select>
              </Cell>
            ))}
          </div>
        ) : null}
        {boxed ? (
          <StrokeSides
            label={t("surface.stroke.sides", { n })}
            short={t("surface.stroke.sidesShort")}
            sideLabel={(side) => t(`surface.stroke.side.${side}` as MessageKey, { n })}
            state={(side) => stroke.sides?.includes(side) ?? true}
            disabled={(side) => disabled || (stroke.sides?.length === 1 && stroke.sides[0] === side)}
            onToggle={(side, on) =>
              patchStroke(stroke.id, (item) => {
                const next = toggledSide(item.sides, side, on);
                if (next) item.sides = next;
                else delete item.sides;
              })
            }
          />
        ) : null}
        <details className="lh-surface-more">
          <summary>{t("surface.more")}</summary>
        <div className="lh-surface-row">
          <select
            className="lh-inspector-input"
            title={t("surface.stroke.cap", { n })}
            aria-label={t("surface.stroke.cap", { n })}
            value={stroke.cap}
            disabled={disabled}
            onChange={(event) => {
              const value = event.currentTarget.value as StrokeLayer["cap"];
              patchStroke(stroke.id, (item) => {
                item.cap = value;
              });
            }}
          >
            {(["butt", "round", "square"] as const).map((value) => (
              <option key={value} value={value}>
                {t(`surface.stroke.cap.${value}` as MessageKey)}
              </option>
            ))}
          </select>
          <select
            className="lh-inspector-input"
            title={t("surface.stroke.join", { n })}
            aria-label={t("surface.stroke.join", { n })}
            value={stroke.join}
            disabled={disabled}
            onChange={(event) => {
              const value = event.currentTarget.value as StrokeLayer["join"];
              patchStroke(stroke.id, (item) => {
                item.join = value;
              });
            }}
          >
            {(["miter", "round", "bevel"] as const).map((value) => (
              <option key={value} value={value}>
                {t(`surface.stroke.join.${value}` as MessageKey)}
              </option>
            ))}
          </select>
          {isText ? null : (
          <Cell short={t("surface.stroke.dashShort")}>
          <DashField
            label={t("surface.stroke.dash", { n })}
            value={stroke.dash}
            disabled={disabled}
            onInvalid={invalidNumber}
            onCommit={(dash) =>
              patchStroke(stroke.id, (item) => {
                item.dash = dash;
                if (dash.length === 0) delete item.dash_fit;
              })
            }
          />
          </Cell>
          )}
        </div>
        {boxed && stroke.dash.length > 0 ? (
          <label className="lh-surface-check">
            <input
              type="checkbox"
              checked={stroke.dash_fit === "corners"}
              disabled={disabled}
              aria-label={t("surface.stroke.dashFit", { n })}
              onChange={(event) => {
                const fit = event.currentTarget.checked;
                patchStroke(stroke.id, (item) => {
                  if (fit) item.dash_fit = "corners";
                  else delete item.dash_fit;
                });
              }}
            />
            {t("surface.stroke.dashFitShort")}
          </label>
        ) : null}
        </details>
      </li>
    );
  };

  const renderShadow = (shadow: ShadowEffect, index: number) => {
    const n = index + 1;
    const field = (key: "blur" | "spread" | "offset_x" | "offset_y") =>
      numberField(t(`surface.shadow.${key}` as MessageKey, { n }), shadow[key], (s, v) => {
        const hit = s.shadows?.find((item) => item.id === shadow.id);
        if (hit) hit[key] = v;
      }, undefined, key === "blur" || key === "spread" ? { min: 0 } : undefined);
    return (
      <li key={shadow.id} className="lh-surface-item" data-shadow-id={shadow.id}>
        <div className="lh-surface-row">
          <Visible
            label={t("surface.shadow.visible", { n })}
            checked={shadow.visible}
            disabled={disabled}
            onChange={(visible) =>
              patchShadow(shadow.id, (item) => {
                item.visible = visible;
              })
            }
          />
          <ColorField
            label={t("surface.shadow.color", { n })}
            alphaLabel={t("surface.shadow.colorAlpha", { n })}
            color={shadow.color}
            disabled={disabled}
            variables={variablesAt({ list: "shadows", item: shadow.id })}
            onChange={(color) =>
              patchShadow(shadow.id, (item) => {
                item.color = color;
              })
            }
          />
          <Tool
            label={t("surface.shadow.remove", { n })}
            icon={Minus}
            disabled={disabled}
            onClick={() =>
              edit((s) => {
                s.shadows = (s.shadows ?? []).filter((item) => item.id !== shadow.id);
              })
            }
          />
          {variable({ list: "shadows", item: shadow.id }, "color", t("surface.shadow.color", { n }), shadow.color_token, shadow.color_opacity, (share) =>
            patchShadow(shadow.id, (item) => takeShare(item, share)),
          )}
        </div>
        <div className="lh-surface-row">
          <select
            className="lh-inspector-input"
            aria-label={t("surface.shadow.kind", { n })}
            value={shadow.kind}
            disabled={disabled}
            onChange={(event) => {
              const value = event.currentTarget.value as ShadowEffect["kind"];
              patchShadow(shadow.id, (item) => {
                item.kind = value;
                if (value === "inner") delete item.behind;
              });
            }}
          >
            <option value="outer">{t("surface.shadow.outer")}</option>
            <option value="inner">{t("surface.shadow.inner")}</option>
          </select>
          {copy ? <Tool label={t("copyLook.shadow", { n })} icon={Copy} disabled={disabled} onClick={() => copy({ kind: "shadow", id: shadow.id })} /> : null}
          {orderTools("shadows", "shadow", index, shadows.length)}
        </div>
        {shadow.kind === "outer" && boxShadows ? (
          <label className="lh-surface-check">
            <input
              type="checkbox"
              checked={shadow.behind === true}
              disabled={disabled}
              aria-label={t("surface.shadow.behind", { n })}
              onChange={(event) => {
                const behind = event.currentTarget.checked;
                patchShadow(shadow.id, (item) => {
                  if (behind) item.behind = true;
                  else delete item.behind;
                });
              }}
            />
            {t("surface.shadow.behindShort")}
          </label>
        ) : null}
        <div className="lh-surface-cells">
          {(
            [
              ["offset_x", "surface.shadow.xShort"],
              ["offset_y", "surface.shadow.yShort"],
              ["blur", "surface.shadow.blurShort"],
              ["spread", "surface.shadow.spreadShort"],
            ] as const
          )
            .filter(([key]) => key !== "spread" || !isText)
            .map(([key, short]) => (
            <Cell key={key} short={t(short)}>
              {field(key)}
            </Cell>
          ))}
        </div>
      </li>
    );
  };

  const addShadow = (kind: "outer" | "inner") =>
    edit((s) => {
      s.shadows = [...(s.shadows ?? []), newShadow(s.shadows ?? [], kind)];
    });

  const blendMode = surface.blend?.mode ?? "normal";
  // A layer with layers inside mixes as one picture.
  const holdsLayers = node.kind === "frame" || node.kind === "group" || node.kind === "instance" || node.children.length > 0;
  const cornerLabels: Array<[0 | 1 | 2 | 3, MessageKey]> = [
    [0, "surface.corners.tl"],
    [1, "surface.corners.tr"],
    [3, "surface.corners.bl"],
    [2, "surface.corners.br"],
  ];

  const uniform = corners.radii.every((radius) => radius === corners.radii[0]);
  // Four numbers only where they differ, or when asked for this layer.
  const [askedCorners, setAskedCorners] = React.useState<{ node: string; each: boolean } | null>(null);
  const eachCorner = askedCorners?.node === node.id.value ? askedCorners.each : !uniform || corners.smooth > 0 || !corner;
  const addFill = () =>
    edit((s) => {
      const list = s.fills ?? [];
      const next = newSolidFill(list);
      // The first item starts with the colour under it, so the picture changes only when the user changes something.
      if (list.length === 0 && base?.colour) next.paint = { kind: "solid", color: { ...base.colour } };
      // Over a picture, a shade that lets it show.
      if (list.length === 0 && isPicture) Object.assign(next, { opacity: 0.3, paint: { kind: "solid", color: { r: 0, g: 0, b: 0, a: 255 } } });
      s.fills = [...list, next];
    });

  if (part === "rare") {
    return (
      <>
        {node.kind === "group" || node.kind === "instance" ? null : (
        <InspectorSection id="blur" title={t("surface.blur")} open={Boolean(surface.blur)}>
          <fieldset className="lh-surface-group" disabled={disabled} aria-label={t("surface.blur")}>
            <BlurRows
              surface={surface}
              behindToo={!isText}
              disabled={disabled}
              onInvalid={invalidNumber}
              onChange={(blurs) => edit((s) => setBlurs(s, blurs))}
              onCopy={copy ? (index) => copy({ kind: "blur", index }) : undefined}
            />
            {surface.blur ? copyAll({ kind: "blurs" }, "copyLook.allBlurs") : null}
          </fieldset>
        </InspectorSection>
        )}

        <InspectorSection id="blend" title={t("surface.blend")} open={blendMode !== "normal" || surface.blend?.isolated === true}>
          <fieldset className="lh-surface-group" disabled={disabled} aria-label={t("surface.blend")}>
          <div className="lh-surface-row">
            <BlendSelect
              label={t("surface.blend.mode")}
              value={blendMode}
              disabled={disabled}
              onChange={(mode) => edit((s) => setLayerBlend(node, s, mode))}
            />
            {isText || isPicture || node.kind === "instance" ? null : (
            <label className="lh-surface-check">
              <input
                type="checkbox"
                checked={surface.blend?.isolated ?? false}
                aria-label={t("surface.blend.isolated")}
                onChange={(event) => {
                  const isolated = event.currentTarget.checked;
                  edit((s) => {
                    s.blend = { mode: s.blend?.mode ?? "normal", isolated };
                  });
                }}
              />
              {t("surface.blend.isolated")}
            </label>
            )}
          </div>
          {holdsLayers ? <p className="lh-inspector-hint">{t("surface.blend.asOne")}</p> : null}
        </fieldset>
        </InspectorSection>
      </>
    );
  }

  return (
    <section className="lh-surface" aria-label={t("surface.section")}>
      {supportsCorners && !override ? (
        <InspectorSection
          id="corners"
          title={t("surface.corners")}
          open
          note={uniform ? corners.radii[0] || undefined : corners.radii.join(" · ")}
        >
          <fieldset className="lh-surface-group" disabled={disabled} aria-label={t("surface.corners")}>
            {corner ? (
              <div className="lh-surface-row">
                {corner.radius}
                <button
                  type="button"
                  className="lh-inspector-button lh-inspector-button--icon"
                  title={t("surface.corners.each")}
                  aria-label={t("surface.corners.each")}
                  aria-pressed={eachCorner}
                  onClick={() => setAskedCorners({ node: node.id.value, each: !eachCorner })}
                >
                  <SquareRoundCorner size={15} aria-hidden="true" />
                </button>
              </div>
            ) : null}
            {corner?.token}
            {eachCorner ? (
            <>
            <div className="lh-surface-cells">
              {cornerLabels.map(([index, key]) => (
                <Cell key={index} short={<CornerIcon corner={index} />}>
                  <NumberField
                    label={t(key)}
                    value={corners.radii[index]}
                    min={0}
                    disabled={disabled}
                    onInvalid={invalidNumber}
                    onCommit={(value) => editRadii(setAuthoredCorner(corners, index, value))}
                  />
                </Cell>
              ))}
            </div>
            <div className="lh-surface-row">
              <label className="lh-surface-check">
                <input
                  type="checkbox"
                  checked={corners.proportion_lock}
                  aria-label={t("surface.corners.linked")}
                  onChange={(event) => {
                    const linked = event.currentTarget.checked;
                    edit((s) => {
                      const first = corners.radii[0];
                      s.corners = {
                        ...corners,
                        proportion_lock: linked,
                        radii: linked ? [first, first, first, first] : corners.radii,
                      };
                    });
                  }}
                />
                {t("surface.corners.linked")}
              </label>
            </div>
            <div className="lh-surface-row">
              <Cell short={t("surface.corners.smoothShort")}>
                {numberField(
                  t("surface.corners.smooth"),
                  corners.smooth,
                  (s, v) => {
                    s.corners = { ...corners, smooth: v };
                  },
                  0.1,
                  { min: 0, max: 1 },
                )}
              </Cell>
              {surface.corners || boundCorners ? (
                <button type="button" className="lh-inspector-button lh-surface-quiet" onClick={() => editRadii(null)}>
                  {t("surface.corners.reset")}
                </button>
              ) : null}
            </div>
            </>
            ) : null}
          </fieldset>
          {copy && corners.radii.some((radius) => radius > 0) ? (
            <button type="button" className="lh-inspector-button lh-surface-quiet" onClick={() => copy({ kind: "corners" })}>
              {t("copyLook.corners")}
            </button>
          ) : null}
        </InspectorSection>
      ) : null}

      <InspectorSection
        id="fills"
        title={t("surface.fills.heading")}
        open
        note={fills.length > 1 ? fills.length : undefined}
        add={{ label: t("surface.fills.add"), disabled: disabled || Boolean(override?.listsOff?.fills), onAdd: addFill }}
      >
        {override?.hints?.fills ? <p id={override.hints.fills.id} className="lh-inspector-hint" {...(override.hints.fills.spoken ? { role: "status" } : {})}>{override.hints.fills.text}</p> : null}
        {fills.length > 0 ? (
          <fieldset className={override?.listsOff?.fills ? "lh-surface-group lh-surface-off" : "lh-surface-group"} disabled={disabled || Boolean(override?.listsOff?.fills)} aria-label={t("surface.fills")} {...(override?.hints?.fills ? { "aria-describedby": override.hints.fills.id } : {})}>
            {isText ? <p className="lh-inspector-hint">{t("surface.onText")}</p> : null}
            {isPicture && surface.on_content ? <p className="lh-inspector-hint">{t("surface.overPicture")}</p> : null}
            <ul className="lh-surface-list" aria-label={t("surface.fills")}>
              {fills
                .map((fill, index) => ({ fill, index }))
                .reverse()
                .map(({ fill, index }) => renderFill(fill, index))}
            </ul>
            {copyAll({ kind: "fills" }, "copyLook.allFills")}
          </fieldset>
        ) : null}
        {fills.length === 0 || (base?.colour?.a ?? 0) > 0 ? base?.field : null}
        {override?.listNotes?.fills}
      </InspectorSection>

      <InspectorSection
        id="strokes"
        title={t("surface.strokes.heading")}
        open={strokes.length > 0}
        note={strokes.length > 1 ? strokes.length : undefined}
        add={{
          label: t("surface.strokes.add"),
          disabled: disabled || Boolean(override?.listsOff?.strokes),
          onAdd: () =>
            edit((s) => {
              s.strokes = [...(s.strokes ?? []), newStroke(s.strokes ?? [])];
            }),
        }}
      >
        {override?.hints?.strokes ? <p id={override.hints.strokes.id} className="lh-inspector-hint" {...(override.hints.strokes.spoken ? { role: "status" } : {})}>{override.hints.strokes.text}</p> : null}
        <fieldset className={override?.listsOff?.strokes ? "lh-surface-group lh-surface-off" : "lh-surface-group"} disabled={disabled || Boolean(override?.listsOff?.strokes)} aria-label={t("surface.strokes")} {...(override?.hints?.strokes ? { "aria-describedby": override.hints.strokes.id } : {})}>
          {hasPath && !override ? (
            <label className="lh-surface-check">
              <input
                type="checkbox"
                checked={surface.path_open === true}
                disabled={disabled}
                aria-label={t("surface.pathOpen")}
                onChange={(event) => {
                  const open = event.currentTarget.checked;
                  edit((s) => {
                    if (open) s.path_open = true;
                    else {
                      delete s.path_open;
                      // A path that was broken has its two ends on one spot: no longer open means closed again.
                      if (s.curves) s.curves = writeRuns(closeGaps(readRuns(s.curves)));
                    }
                  });
                }}
              />
              {t("surface.pathOpen")}
            </label>
          ) : null}
          {strokes.length === 0 ? <p className="lh-inspector-hint">{t("surface.strokes.empty")}</p> : null}
          <ul className="lh-surface-list" aria-label={t("surface.strokes")}>
            {strokes
              .map((stroke, index) => ({ stroke, index }))
              .reverse()
              .map(({ stroke, index }) => renderStroke(stroke, index))}
          </ul>
          {strokes.length > 0 ? copyAll({ kind: "strokes" }, "copyLook.allStrokes") : null}
        </fieldset>
        {override?.listNotes?.strokes}
      </InspectorSection>

      <InspectorSection
        id="shadows"
        title={t("surface.shadows")}
        open={shadows.length > 0}
        note={shadows.length > 1 ? shadows.length : undefined}
        add={{ label: t("surface.shadows.addOuter"), disabled: disabled || Boolean(override?.listsOff?.shadows), onAdd: () => addShadow("outer") }}
      >
        {override?.hints?.shadows ? <p id={override.hints.shadows.id} className="lh-inspector-hint" {...(override.hints.shadows.spoken ? { role: "status" } : {})}>{override.hints.shadows.text}</p> : null}
        <fieldset className={override?.listsOff?.shadows ? "lh-surface-group lh-surface-off" : "lh-surface-group"} disabled={disabled || Boolean(override?.listsOff?.shadows)} aria-label={t("surface.shadows")} {...(override?.hints?.shadows ? { "aria-describedby": override.hints.shadows.id } : {})}>
          {shadows.length === 0 ? <p className="lh-inspector-hint">{t("surface.shadows.empty")}</p> : null}
          <ul className="lh-surface-list" aria-label={t("surface.shadows")}>
            {shadows
              .map((shadow, index) => ({ shadow, index }))
              .reverse()
              .map(({ shadow, index }) => renderShadow(shadow, index))}
          </ul>
          <button type="button" className="lh-inspector-button lh-surface-quiet" onClick={() => addShadow("inner")}>
            {t("surface.shadows.addInner")}
          </button>
          {shadows.length > 0 ? copyAll({ kind: "shadows" }, "copyLook.allShadows") : null}
        </fieldset>
        {override?.listNotes?.shadows}
      </InspectorSection>
      {surface.mask && !override ? (
        <InspectorSection id="mask" title={t("surface.mask")} open={true}>
          <fieldset className="lh-surface-group" disabled={disabled} aria-label={t("surface.mask")}>
          <div className="lh-surface-row">
            <select
              className="lh-inspector-input"
              aria-label={t("surface.mask.kind")}
              value={surface.mask.kind}
              onChange={(event) => {
                const kind = event.currentTarget.value === "vector" ? "vector" : "alpha";
                edit((s) => {
                  if (s.mask) s.mask = { ...s.mask, kind };
                });
              }}
            >
              <option value="alpha">{t("surface.mask.alpha")}</option>
              <option value="vector">{t("surface.mask.vector")}</option>
            </select>
            <span>{t("surface.mask.layer", { id: surface.mask.mask_id })}</span>
          </div>
        </fieldset>
      </InspectorSection>
      ) : null}
    </section>
  );
};

interface DashFieldProps {
  label: string;
  value: readonly number[];
  disabled: boolean;
  onInvalid: (reason?: NumberFieldInvalidReason, limits?: NumberLimits) => void;
  onCommit: (dash: number[]) => boolean;
}

const DashField: React.FC<DashFieldProps> = ({ label, value, disabled, onInvalid, onCommit }) => {
  const { locale } = useI18n();
  const committed = formatDash(value, locale);
  const [draft, setDraft] = useStateOf(committed, committed);
  const [invalid, setInvalid] = useStateOf(committed, false);
  const commit = () => {
    const parsed = parseDash(draft, locale);
    if (parsed === null) {
      setInvalid(true);
      onInvalid();
      return;
    }
    if (parsed.some((length) => length < 0)) {
      setInvalid(true);
      onInvalid("range", { min: 0 });
      return;
    }
    if (formatDash(parsed, locale) === committed) {
      setInvalid(false);
      return;
    }
    setInvalid(!onCommit(parsed));
  };
  return (
    <input
      className="lh-inspector-input lh-surface-number"
      type="text"
      aria-label={label}
      aria-invalid={invalid || undefined}
      value={draft}
      data-idle={draft === committed ? "" : undefined}
      disabled={disabled}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
      }}
    />
  );
};
