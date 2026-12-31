import { VariableFields } from "./VariableFields.tsx";
import { StyleFields } from "./StyleFields.tsx";
import { storedDocumentOf } from "./boundValues.ts";
import { bindFieldCommand } from "./variableEdits.ts";
import * as React from "react";
import { useSaid } from "../components/saidAt.ts";
import { Minus } from "lucide-react";
import { effectiveArtworkTheme, MAX_COORDINATE } from "@layouthero/core";
import type {
  ApplyResult,
  CommandResult,
  Document,
  Node,
  Page,
  PreviewResult,
  StrokeSide,
} from "@layouthero/core";
import { fillColourOf, fillOperations } from "./fillCommand.ts";
import { hasSides, strokeOf, strokeOperations, type StrokeChange } from "./strokeCommand.ts";
import { StrokeSides } from "./StrokeSides.tsx";
import { ClipContentField } from "./ClipContentField.tsx";
import { MultiEffects } from "./MultiEffects.tsx";
import { effectOperations } from "./effectsCommand.ts";
import { Cell, Tool } from "./SurfaceInspector.tsx";
import { NumberField } from "../components/NumberField.tsx";
import { numberProblem } from "../components/numberProblem.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";
import {
  geometryFieldBlockReason,
  MULTI_GEOMETRY_FIELDS,
  supportsInspectorGeometry,
  updateNodesGeometryCommand,
  type MultiGeometryField,
  type NodeCommandResult,
} from "./nodeCommand.ts";
import { describeSelectionBlock, selectionBlock, type SelectBlockReason } from "./selection.ts";
import { splitChangeable, withLeftOut } from "./changeable.ts";
import { shownPage } from "./drawnRange.ts";
import { MultiTextContent } from "./MultiTextContent.tsx";
import { SmartSelectionContext } from "./useSmartSelection.ts";
import { TextParagraphFields } from "./TextParagraphFields.tsx";
import { translateCount, useI18n, type MessageKey } from "../i18n/index.ts";
import { ColourField } from "../components/ColourField.tsx";
import { hexOf } from "../components/colour.ts";
import { GeometryNumberField } from "./GeometryNumberField.tsx";
import { InspectorSection } from "./InspectorSection.tsx";
import { OpacityField } from "./OpacityField.tsx";
import { IconSection } from "./IconSection.tsx";
import { shownGeometry } from "./shownGeometry.ts";
import { ownSidesOfSelection, resetOwnSizeCommand } from "./componentCommand.ts";
import { SelectionValuesSection } from "./SelectionValuesSection.tsx";

/** How many layers the steps of an edit are about. */
const changedLayers = (operations: CanvasBatch["operations"]): number =>
  new Set(operations.map((operation, index) => ("id" in operation && operation.id ? operation.id.value : "node_id" in operation && operation.node_id ? operation.node_id.value : `step ${index}`))).size;

export interface MultiSelectionInspectorProps {
  document: Document;
  pageId: string;
  selection: readonly string[];
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onStatus?: (message: string) => void;
  /** The laid-out boxes of the page, for the sides and places that the canvas shows. */
  projectedNodes?: readonly SceneBox[] | null;
  /** Aligning, spreading and turning the layers together. */
  arrange?: ((fields: React.ReactNode) => React.ReactNode) | undefined;
  /** What the chosen layers are to the project: it stands above where they are and how they look. */
  lead?: React.ReactNode;
  onSelectionChange?: ((ids: string[]) => void) | undefined;
}

interface MultiSelectionStatus {
  text: string;
  isError: boolean;
}

interface MultiSelectionState {
  /** The layers an edit changes; all chosen ones when none of them can be changed. */
  nodes: Node[];
  missingId: string | null;
  blocked: { id: string; reason: SelectBlockReason; text: string } | null;
  /** Locked or hidden layers that edits leave as they are. */
  leftOut: number;
}

const FIELD_LABEL_KEYS = {
  x: "inspector.x",
  y: "inspector.y",
  width: "inspector.width",
  height: "inspector.height",
} as const;

const SHORT = { x: "X", y: "Y", width: "W", height: "H" } as const;

/** `shown` is the page as the canvas shows it: it answers what is held; the nodes handed on are those of `page`. */
function resolveSelection(page: Page | undefined, shown: Page | undefined, ids: readonly string[]): MultiSelectionState {
  const none = { nodes: [], blocked: null, leftOut: 0 };
  if (!page || !shown) return { ...none, missingId: ids[0] ?? null };
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const missingId = ids.find((id) => !byId.has(id));
  if (missingId !== undefined) return { ...none, missingId };
  const split = splitChangeable(shown, ids);
  if (split.ids.length > 0) return { ...none, nodes: split.ids.map((id) => byId.get(id)!), missingId: null, leftOut: split.leftOut.length };
  const [id] = split.leftOut;
  const block = id === undefined ? null : selectionBlock(shown, id);
  return {
    ...none,
    nodes: ids.map((item) => byId.get(item)!),
    missingId: null,
    blocked: id !== undefined && block && !block.ok ? { id, reason: block.reason, text: describeSelectionBlock(page, id, block.reason) } : null,
  };
}

export const MultiSelectionInspector: React.FC<MultiSelectionInspectorProps> = ({
  document,
  pageId,
  selection,
  onCommand,
  onPreview,
  onStatus,
  projectedNodes,
  arrange,
  lead,
  onSelectionChange,
}) => {
  const { t, locale } = useI18n();
  const smart = React.useContext(SmartSelectionContext);
  const idPrefix = React.useId();
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  const uniqueIds = React.useMemo(() => [...new Set(selection)], [selection]);
  const selectionKey = `${pageId}|${uniqueIds.join("|")}`;
  const [status, setStatus] = useSaid<MultiSelectionStatus | null>(null, null, document.manifest.revision);
  const [errorField, setErrorField] = React.useState<MultiGeometryField | null>(null);

  React.useEffect(() => {
    setStatus(null);
    setErrorField(null);
  }, [selectionKey]);

  const { nodes, missingId, blocked, leftOut } = React.useMemo(
    () => resolveSelection(page, page && shownPage(document, page, projectedNodes), uniqueIds),
    [document, page, projectedNodes, uniqueIds],
  );
  // What every edit here changes: locked and hidden layers stay as they are.
  const editIds = React.useMemo(() => nodes.map((node) => node.id.value), [nodes]);
  const enough = nodes.length > 1 || (nodes.length === 1 && leftOut > 0);
  const supportsGeometry =
    Boolean(page) &&
    !missingId &&
    enough &&
    nodes.every((node) => supportsInspectorGeometry(node.kind));

  const fieldState = (field: MultiGeometryField) => {
    const values = page ? nodes.map((node) => shownGeometry(page, node, projectedNodes)[field]) : [];
    const mixed = values.length > 1 && values.some((value) => value !== values[0]);
    const common = !mixed && values.length > 0 ? values[0]! : null;
    const layoutReason =
      supportsGeometry && page && !missingId && !blocked
        ? (nodes
            .map((node) => geometryFieldBlockReason(page, node, field))
            .find((reason): reason is string => reason !== null) ?? null)
        : null;
    // A place set by auto layout is only read here, as with one layer; it is not a field that is switched off.
    const disabled = !supportsGeometry || Boolean(missingId || blocked);
    return { mixed, common, layoutReason, disabled, fixed: disabled || layoutReason !== null };
  };
  const fieldStates = {
    x: fieldState("x"),
    y: fieldState("y"),
    width: fieldState("width"),
    height: fieldState("height"),
  };

  const reportError = (message: string, field: MultiGeometryField | null = null) => {
    setStatus({ text: message, isError: true });
    setErrorField(field);
    onStatus?.(message);
  };
  const reportInfo = (message: string) => {
    setStatus({ text: message, isError: false });
    setErrorField(null);
    onStatus?.(message);
  };
  const applyBuilt = (built: NodeCommandResult, label: string, field: MultiGeometryField | null = null): boolean => {
    if (!built.ok) {
      reportError(built.message, field);
      return false;
    }
    if (built.batch.operations.length === 0) {
      setErrorField(null);
      setStatus(null);
      return true;
    }
    if (onPreview) {
      const previewed = onPreview(built.batch);
      if (!previewed.ok) {
        reportError(previewed.error.message, field);
        return false;
      }
    }
    const applied = onCommand(built.batch);
    if (!applied.ok) {
      reportError(applied.error.message, field);
      return false;
    }
    // A layer can take two steps, such as letting go of a token before the new color.
    reportInfo(withLeftOut(locale, t("multi.changed", { field: label, count: changedLayers(built.batch.operations) }), leftOut));
    return true;
  };

  // V5-F09: an icon is one drawing in one color.
  const fillName = nodes.every((node) => node.icon) ? t("icons.color") : t("inspector.fill");
  /** One transaction: the same absolute value on every selected node. */
  const commitField = (field: MultiGeometryField, value: number): boolean => {
    if (fieldStates[field].fixed || !page) return false;
    return applyBuilt(
      updateNodesGeometryCommand({ document, pageId, ids: editIds, field, value, sceneNodes: projectedNodes }),
      t(FIELD_LABEL_KEYS[field]),
      field,
    );
  };

  /** One transaction: every node moves by `delta` from its OWN value, so mixed values stay mixed. */
  const stepField = (field: MultiGeometryField, delta: number): boolean => {
    if (fieldStates[field].fixed || !page) return false;
    return applyBuilt(
      updateNodesGeometryCommand({ document, pageId, ids: editIds, field, delta, shown: (node) => shownGeometry(page, node, projectedNodes)[field], sceneNodes: projectedNodes }),
      t(FIELD_LABEL_KEYS[field]),
      field,
    );
  };

  const theme = effectiveArtworkTheme(document);
  const fills = nodes.map((node) => fillColourOf(document, node, theme));
  const usable = enough && !missingId && !blocked;
  // A part stands for the layers that have such a value, and says so when not all of them do.
  const some = (count: number) => (count < nodes.length ? t("multi.some", { count, all: nodes.length }) : undefined);
  const own = fills.filter((fill) => fill !== undefined);
  const [firstFill] = own;
  const oneFill = firstFill && own.every((fill) => fill && hexOf(fill) === hexOf(firstFill)) ? firstFill : null;
  const strokes = nodes.map(strokeOf).filter((stroke) => stroke !== undefined);
  const drawn = strokes.filter((stroke) => stroke !== null);
  const [firstStroke] = drawn;
  const oneColour = firstStroke && drawn.every((stroke) => hexOf(stroke.color) === hexOf(firstStroke.color)) ? firstStroke.color : null;
  const oneWidth = firstStroke && drawn.every((stroke) => stroke.thickness === firstStroke.thickness) ? firstStroke.thickness : null;
  const sided = nodes.filter((node) => hasSides(node) && strokeOf(node));
  const sideState = (side: StrokeSide): boolean | "mixed" => {
    const on = sided.filter((node) => strokeOf(node)!.sides?.includes(side) ?? true).length;
    return on === sided.length ? true : on === 0 ? false : "mixed";
  };
  const frames = nodes.filter((node) => node.kind === "frame");
  const texts = nodes.filter((node) => node.kind === "text");
  const setStrokes = (change: StrokeChange, label: string) =>
    applyBuilt({ ok: true, batch: { expected_revision: document.manifest.revision, operations: strokeOperations(document, nodes, change) } }, label);

  const hasLayoutConstraint = supportsGeometry
    ? MULTI_GEOMETRY_FIELDS.some((field) => fieldStates[field].layoutReason !== null)
    : false;
  const ownSides = ownSidesOfSelection(document, pageId, selection, projectedNodes);
  const statusId = `${idPrefix}-multi-status`;

  const geometry = supportsGeometry ? (
    <>
      <div className="lh-inspector-grid" data-multi-geometry="true" dir="ltr" data-project-geometry="true">
        {MULTI_GEOMETRY_FIELDS.map((field) => {
        const label = t(FIELD_LABEL_KEYS[field]);
        const state = fieldStates[field];
        const inputId = `${idPrefix}-${field}`;
        const describedBy = [
          state.mixed ? `${idPrefix}-${field}-mixed` : null,
          state.layoutReason ? `${idPrefix}-${field}-layout` : null,
          status?.isError && errorField === field ? statusId : null,
        ]
          .filter((part): part is string => part !== null)
          .join(" ");
        return (
          <div className="lh-inspector-field" data-short={SHORT[field]} key={field}>
            <GeometryNumberField
              pageId={pageId}
              nodeIds={editIds}
              field={field}
              id={inputId}
              label={label}
              value={state.common}
              stored={nodes.map((node) => node.geometry[field])}
              max={MAX_COORDINATE}
              data={{ "data-geometry-field": field }}
              mixedPlaceholder={t("multi.mixed")}
              disabled={state.disabled}
              readOnly={state.layoutReason !== null}
              invalid={status?.isError && errorField === field}
              describedBy={describedBy.length > 0 ? describedBy : undefined}
              title={state.mixed ? t("multi.mixedDescription") : (state.layoutReason ?? undefined)}
              onCommit={(value) => commitField(field, value)}
              onDelta={(delta) => stepField(field, delta)}
              onInvalid={(reason) =>
                reportError(
                  reason === "ambiguous" ? t("inspector.error.ambiguous") : t("inspector.error.geometry"),
                  field,
                )
              }
              onRevert={() => {
                setErrorField(null);
                setStatus(null);
              }}
            />
            {state.mixed ? (
              <span id={`${idPrefix}-${field}-mixed`} className="lh-sr-only">
                {t("multi.mixedDescription")}
              </span>
            ) : null}
            {state.layoutReason ? (
              <span id={`${idPrefix}-${field}-layout`} className="lh-sr-only">
                {state.layoutReason}
              </span>
            ) : null}
          </div>
          );
        })}
      </div>
      {ownSides ? (
        <button
          type="button"
          className="lh-inspector-button lh-surface-quiet lh-inspector-reset-size"
          title={t(ownSides[0] && ownSides[1] ? "inspector.resetSizeBoth" : ownSides[0] ? "inspector.resetSizeWidth" : "inspector.resetSizeHeight")}
          aria-label={t("inspector.resetSize")}
          onClick={() => {
            if (applyBuilt(resetOwnSizeCommand({ sceneNodes: projectedNodes, document, pageId, nodeIds: selection }), t("inspector.resetSize"))) reportInfo(t("inspector.resetSizeDone"));
          }}
        >
          {t("inspector.resetSize")}
        </button>
      ) : null}
      {hasLayoutConstraint ? (
        <p className="lh-inspector-hint" data-layout-constraint="true">
          {t("inspector.placedByLayout")}
        </p>
      ) : null}
    </>
  ) : null;

  return (
    <div
      className="lh-inspector lh-inspector--multi"
      data-selection-ids={selection.join(" ")}
    >
      <p className="lh-inspector-layer-name">{t("multi.count", { count: selection.length })}</p>
      {missingId ? (
        <p className="lh-inspector-hint" data-selection-missing="true">
          {t("multi.missing")}
        </p>
      ) : null}
      {blocked ? (
        <p className="lh-inspector-hint" data-selection-block={blocked.reason}>
          {t("multi.blocked", { text: blocked.text })}
        </p>
      ) : null}
      {smart?.note ? (
        <p className="lh-inspector-hint" data-selection-note="true">
          {smart.note}
        </p>
      ) : null}
      {leftOut > 0 ? (
        <p className="lh-inspector-hint" data-selection-left-out={leftOut}>
          {translateCount(locale, "select.editsLeaveOut", leftOut)}
        </p>
      ) : null}
      {!missingId && !blocked && !supportsGeometry ? (
        <p className="lh-inspector-hint">{t("multi.noCommon")}</p>
      ) : null}
      {lead}
      <SelectionValuesSection document={document} pageId={pageId} selection={selection} sceneNodes={projectedNodes} onCommand={onCommand} onPreview={onPreview} onStatus={onStatus} onSelectionChange={onSelectionChange} />
      {supportsGeometry || arrange ? (
        <InspectorSection id="position" title={t("inspector.geometryGroup")} open>
          {arrange ? arrange(geometry) : geometry}
        </InspectorSection>
      ) : null}
      {usable ? (
        <IconSection document={document} nodes={nodes} disabled={false} apply={(batch) => applyBuilt({ ok: true, batch }, t("icons.heading"))} onError={reportError} onInfo={reportInfo} withColor={own.length === 0} />
      ) : null}
      {usable && texts.length > 0 ? (
        <InspectorSection id="text" title={t("inspector.heading.text")} open note={some(texts.length)}>
          {texts.length === nodes.length ? <MultiTextContent key={`words ${selectionKey}`} document={document} nodes={texts} idPrefix={idPrefix} apply={applyBuilt} /> : null}
          <TextParagraphFields
            sceneNodes={projectedNodes}
            key={selectionKey}
            document={document}
            pageId={pageId}
            nodes={texts}
            disabled={false}
            apply={applyBuilt}
            onError={reportError}
          />
        </InspectorSection>
      ) : null}
      {usable ? (
        <InspectorSection id="appearance" title={t("inspector.heading.appearance")} open>
          <OpacityField
            sceneNodes={projectedNodes}
            document={document}
            pageId={pageId}
            nodes={nodes}
            disabled={false}
            apply={(built) => applyBuilt(built, t("inspector.layerOpacity"))}
            onError={reportError}
          />
          {frames.length > 0 ? (
            <ClipContentField document={document} frames={frames} disabled={false} apply={(built) => applyBuilt(built, t("inspector.clipContent"))} />
          ) : null}
        </InspectorSection>
      ) : null}
      {usable ? (
        <StyleFields
          document={document}
          stored={storedDocumentOf(document)}
          nodes={nodes}
          disabled={false}
          idPrefix={idPrefix}
          apply={(operations, message) => {
            const ok = applyBuilt({ ok: true, batch: { expected_revision: document.manifest.revision, operations } }, t("styles.heading"));
            if (ok) reportInfo(message);
            return ok;
          }}
        />
      ) : null}
      {usable ? (
        <VariableFields
          document={document}
          nodes={nodes}
          without={["fill", "typography", "radius"]}
          disabled={false}
          idPrefix={idPrefix}
          onBind={(property, tokenId) => applyBuilt(bindFieldCommand({ document, pageId, nodeIds: editIds, property, tokenId }), t(`inspector.variables.field.${property}`))}
        />
      ) : null}
      {usable && own.length > 0 ? (
        <InspectorSection id="fills" title={t("surface.fills.heading")} open note={some(own.length)}>
          <div className="lh-inspector-row lh-inspector-row--wide" data-multi-fill="true">
            <label className="lh-sr-only" htmlFor={`${idPrefix}-fill`}>{fillName}</label>
            <ColourField
              id={`${idPrefix}-fill`}
              name={fillName}
              value={oneFill}
              placeholder={own.some(Boolean) ? t("multi.mixed") : undefined}
              mixed={own.some(Boolean)}
              onChange={(colour) =>
                applyBuilt(
                  { ok: true, batch: { expected_revision: document.manifest.revision, operations: fillOperations(document, nodes, colour, theme) } },
                  t("inspector.fill"),
                )
              }
            />
          </div>
        </InspectorSection>
      ) : null}
      {usable && strokes.length > 0 ? (
        <InspectorSection
          id="strokes"
          title={t("surface.strokes.heading")}
          open
        >
          {/* In the part, not as the plus of its heading: with several layers every control stands in a headed part. */}
          {drawn.length < strokes.length ? (
            <button type="button" className="lh-inspector-button" onClick={() => setStrokes({ kind: "add" }, t("surface.strokes.heading"))}>
              {t("multi.strokeAdd")}
            </button>
          ) : null}
          {drawn.length > 0 ? (
            <div data-multi-stroke="true" className="lh-surface-item">
              <div className="lh-surface-row">
                <ColourField
                  id={`${idPrefix}-stroke`}
                  name={t("multi.strokeColor")}
                  ariaLabel={t("multi.strokeColor")}
                  value={oneColour}
                  placeholder={t("multi.mixed")}
                  mixed
                  onChange={(color) => setStrokes({ kind: "color", color }, t("multi.strokeColor"))}
                />
                <Tool label={t("multi.strokeRemove")} icon={Minus} disabled={false} onClick={() => setStrokes({ kind: "remove" }, t("surface.strokes.heading"))} />
              </div>
              <div className="lh-surface-row">
                <Cell short={t("surface.stroke.thicknessShort")}>
                  <NumberField
                    id={`${idPrefix}-stroke-width`}
                    ariaLabel={t("multi.strokeWidth")}
                    className="lh-inspector-input lh-surface-number"
                    min={0}
                    max={MAX_COORDINATE}
                    value={oneWidth}
                    mixedPlaceholder={t("multi.mixed")}
                    onCommit={(thickness) => setStrokes({ kind: "thickness", thickness }, t("multi.strokeWidth"))}
                    onDelta={(delta) => setStrokes({ kind: "thicknessBy", delta }, t("multi.strokeWidth"))}
                    onInvalid={(reason) => reportError(numberProblem(t, reason, { min: 0, max: MAX_COORDINATE }))}
                  />
                </Cell>
                {some(drawn.length) ? <span className="lh-inspector-note">{some(drawn.length)}</span> : null}
              </div>
              {sided.length > 0 ? (
                <StrokeSides
                  label={t("multi.strokeSides")}
                  short={t("multi.strokeSides")}
                  sideLabel={(side) => t(`multi.strokeSide.${side}` as MessageKey)}
                  state={sideState}
                  disabled={(side) => sided.every((node) => strokeOf(node)!.sides?.length === 1 && strokeOf(node)!.sides![0] === side)}
                  onToggle={(side, on) => setStrokes({ kind: "side", side, on }, t("multi.strokeSides"))}
                />
              ) : null}
            </div>
          ) : null}
        </InspectorSection>
      ) : null}
      {usable ? (
        <MultiEffects
          nodes={nodes}
          some={some}
          onChange={(change, label) =>
            applyBuilt({ ok: true, batch: { expected_revision: document.manifest.revision, operations: effectOperations(document, nodes, change) } }, label)
          }
          onInvalid={(reason, limits) => reportError(numberProblem(t, reason, limits))}
        />
      ) : null}
      {status ? (
        <p
          id={statusId}
          className={
            status.isError ? "lh-inspector-status lh-inspector-status--error" : "lh-inspector-status"
          }
          role={status.isError ? "alert" : "status"}
        >
          {status.text}
        </p>
      ) : null}
    </div>
  );
};
