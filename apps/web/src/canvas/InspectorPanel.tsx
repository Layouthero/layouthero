import * as React from "react";
import { useSaid } from "../components/saidAt.ts";
import { useFocusKept } from "../components/useFocusKept.ts";
import { useHeldWhilePressed } from "../components/useHeldWhilePressed.ts";
import { layerKindText } from "../i18n/layerKind.ts";
import { ALargeSmall, AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalJustifyCenter, AlignHorizontalJustifyEnd, AlignHorizontalJustifyStart, AlignHorizontalSpaceAround, AlignHorizontalSpaceBetween, AlignStartHorizontal, AlignStartVertical, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, AlignVerticalSpaceAround, AlignVerticalSpaceBetween, ArrowDown, ArrowDownToLine, ArrowRight, ArrowUp, ArrowUpToLine, Columns3, Rows3, Eye, EyeOff, LayoutGrid, Lock, LockOpen, Minus, MoveHorizontal, MoveVertical, SquareDashed, SquareRoundCorner, StretchVertical, Trash2, Unlink, WrapText, Copy } from "lucide-react";
import { formatLocaleNumber } from "../i18n/format.ts";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import { mainLayerHidden,
  MAX_FRAME_LAYOUT_GRIDS,
  MAX_SQUARE_GRID_SIZE,
  MIN_SQUARE_GRID_SIZE,
  linksTo,
  MAX_COORDINATE,
  MAX_GRID_COLUMNS,
  MAX_GRID_ROWS,
  gridRowsUsed,
  PINNED_FONT_ID,
  drawnFace,
  styleFamilyName,
  analyzeNodeLayoutDiagnostics,
  computeColumnGridMetrics,
  effectiveArtworkTheme,
  isAnchored,
  parseId,
  resolveNodeLayout,
  resolveNodePaint,
  scopeAllows,
  resolveNodeCorners,
  resolveNodeRadius,
  resolveNodeTypography,
  resolveToken,
  setLayoutItemBatch,
  alignContentField,
  reverseField,
  stackingField,
  distributionField,
  layoutAxes,
  withLayoutAxes,
  type Alignment,
  type AlignContent,
  type ApplyResult,
  type BaselineGrid,
  type CommandResult,
  type CrossAlignment,
  type Distribution,
  type Document,
  type FrameLayoutGrid,
  type Geometry,
  type Layout,
  type Node as LayerNode,
  type Page,
  type Padding,
  type Paint,
  type PreviewResult,
  type SizeRel,
  type SizeRelOf,
  type SizeMode,
  type TextBody,
  type TokenBindingProperty,
  type Rgba,
} from "@layouthero/core";
import type { CanvasBatch, SceneBox } from "./types.ts";
import { DEFAULT_TEXT_FONT_SIZE } from "./frameCommand.ts";
import {
  deleteNodeCommand,
  fixedSide,
  typedPinnedOperations,
  moveNodeOrderCommand,
  setFlagCommand,
  setLayoutCommand,
  setStyleCommand,
  updateNodeCommand,
  type NodeCommandResult,
} from "./nodeCommand.ts";
import { bindNodeTokenCommand } from "./tokenCommand.ts";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { SelectionValuesRequestContext, SelectionValuesSection } from "./SelectionValuesSection.tsx";
import { IconSection } from "./IconSection.tsx";
import { ShapeSection, hasShapeSection } from "./ShapeInspector.tsx";
import { MultiSelectionInspector } from "./MultiSelectionInspector.tsx";
import { ExportSection } from "../export/rows/ExportSection.tsx";
import type { ExportFiles } from "../export/rows/useRowExport.ts";
import { Button } from "../components/Button.tsx";
import { ArrangeControls, TurnButtons, type ArrangeHandler, type ArrangeTools } from "./ArrangeControls.tsx";
import { RepeatFields } from "./RepeatFields.tsx";
import { gapInLines, type TidyBox } from "./tidy.ts";
import { turnedBounds } from "./turnedBox.ts";
import { IconChoice, type IconChoiceItem } from "./IconChoice.tsx";
import { InspectorSection } from "./InspectorSection.tsx";
import { VariableFields } from "./VariableFields.tsx";
import { BoundNote } from "./BoundNote.tsx";
import { bindFieldCommand, tokensForField } from "./variableEdits.ts";
import { ComponentPropertiesSection, ComponentSourceSection, VariantLayersSection } from "./ComponentSource.tsx";
import { InstanceMayChangeSection } from "./InstanceMayChange.tsx";
import { SlotSourceSection } from "./SlotSourceSection.tsx";
import { LayerCode } from "./LayerCode.tsx";
import { NodeKindIcon, pictureKind } from "./NodeKindIcon.tsx";
import { shownSurface } from "./surfaceEdit.ts";
import { SurfaceInspector } from "./SurfaceInspector.tsx";
import { CopyLookContext } from "./copyLook.ts";
import { ClipContentField } from "./ClipContentField.tsx";
import { ElementField } from "./ElementField.tsx";
import { PageCanvasField } from "./PageCanvasField.tsx";
import { LanguageField } from "./LanguageField.tsx";
import { ReadingField } from "./ReadingField.tsx";
import { ModeFields } from "./ModeFields.tsx";
import { StyleFields } from "./StyleFields.tsx";
import { storedDocumentOf } from "./boundValues.ts";
import { LinkField } from "./LinkField.tsx";
import { DEFAULT_CORNERS, buildRadiiCommand } from "./surfaceEdit.ts";
import { ImageAdjustInspector } from "./ImageAdjustInspector.tsx";
import { PrototypeInspector } from "./PrototypeInspector.tsx";
import { PlacementInspector } from "./PlacementInspector.tsx";
import { GridTracksInspector, childrenOf } from "./GridTracksInspector.tsx";
import { setTrackCount, trackLimit, trackList } from "./gridTrackEdits.ts";
import { GridCellInspector } from "./GridCellInspector.tsx";
import { LayoutItemInspector } from "./LayoutItemInspector.tsx";
import { WidthRangesSection } from "./WidthRangesSection.tsx";
import { inspectedDocument, retargetBatch } from "./widthRetarget.ts";
import { WidthTextContext } from "./widthTextContext.ts";
import type { AssetPixelDecoder } from "./assetPixels.ts";
import { VectorInspector } from "./VectorInspector.tsx";
import type { RendererDiagnostic } from "@layouthero/renderer";
import { TextParagraphFields } from "./TextParagraphFields.tsx";
import { TextStyleResetSection } from "./TextStyleResetSection.tsx";
import { withoutRunStyles } from "./textParagraphCommand.ts";
import { ProjectFontNotice } from "./ProjectFontNotice.tsx";
import { OpacityField } from "./OpacityField.tsx";
import { TextCompositionInspector } from "./TextCompositionInspector.tsx";
import { layersOfSelection, selectionBlock, topmostIds } from "./selection.ts";
import { shownPage } from "./drawnRange.ts";
import { ownSidesOfSelection, resetOwnSizeCommand } from "./componentCommand.ts";
import { nextLayoutGridId, validateLayoutGridForFrame } from "./layoutGrid.ts";
import { GridCard, GRID_KINDS, NewFrameGrids, type GridKind } from "./GridFields.tsx";
import { ChosenGuide, GuideSection } from "./GuideFields.tsx";
import type { GuideRef } from "./guideEdit.ts";
import { setViewPreferences, useViewPreferences } from "./viewPreferences.ts";
import {
  computeFrameBaselinePositions,
  evaluateBaselineFontStatus,
  validateBaselineGridForFrame,
} from "./baselineGrid.ts";
import { graphemeDeletionForKey } from "../editor/grapheme.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { layoutDiagnosticText } from "../i18n/engineMessages.ts";
import { coreMessageText } from "../i18n/coreMessages.ts";
import { ColourField } from "../components/ColourField.tsx";
import { colorOffers } from "./colorMatch.ts";
import { NumberField } from "../components/NumberField.tsx";
import { SignToggle } from "../components/SignToggle.tsx";
import { numberProblem } from "../components/numberProblem.ts";
import { useStateOf } from "../components/useStateOf.ts";
import { GeometryNumberField, SpacingNumberField } from "./GeometryNumberField.tsx";
import { isLaidOut, shownGeometry, sizedAs } from "./shownGeometry.ts";
import { percentGives, percentRoom, percentThatKeeps } from "./percentByHand.ts";
import type { Asset } from "../components/AssetPanel.tsx";
import { GifInspector } from "./GifInspector.tsx";

export interface InspectorPanelProps {
  document: Document;
  pageId: string;
  selection: readonly string[];
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onSelectionChange: (ids: string[]) => void;
  onStatus?: (message: string) => void;
  projectedNodes?: readonly SceneBox[] | null;
  /** Renderer diagnostics of the active scene; the text inspector shows its missing-glyph entries. */
  rendererDiagnostics?: readonly RendererDiagnostic[];
  /** Project assets (Assets panel data); image fills choose from these. */
  assets?: readonly Asset[];
  /** Stored bytes by SHA-256, so a moving picture can say how many frames it holds. */
  assetBytes?: Readonly<Record<string, Uint8Array>>;
  /** Pixel decoder for the image-adjust preview (D06); defaults to the browser decoder. */
  decodeAssetPixels?: AssetPixelDecoder;
  /** Gives an image layer another picture from the computer. */
  onReplacePicture?: (nodeId: string, file: File) => Promise<{ ok: boolean; error?: string }>;
  onReplaceInstancePicture?: (instanceId: string, key: string, file: File) => Promise<{ ok: boolean; error?: string }>;
  /** V5-F14: the stored files of the design, for the export of one row. Without it there is no "Export" part. */
  exportFiles?: ExportFiles;
  /** M6-10.04: align / distribute / rotate; the canvas runs it against the engine scene. */
  onArrange?: ArrangeHandler;
  /** Selects the instances of a component; for another page, opens that page. */
  onSelectInstances?: (pageId: string, ids: string[]) => void;
  /** V5-F08: the chosen layer the others are aligned to; none: the selection. */
  alignTo?: string | null;
  onAlignToChange?: (id: string | null) => void;
  /** V5-F08: the chosen layer closes around its content, or fills the layer it is in. */
  onFitFill?: (how: "fit" | "fill") => void;
  /** V5-F08: the chosen layer repeated into columns and rows. */
  onRepeat?: (columns: number, rows: number, gap: number) => void;
  onArrangeByLinks?: () => void;
  /** V5-F08: the guide chosen on the canvas. */
  guide?: GuideRef | null;
  onGuideChange?: (guide: GuideRef | null) => void;
}

interface InspectorStatus {
  text: string;
  isError: boolean;
}

function toHex(paint: Paint): string | null {
  if (paint.kind !== "solid") return null;
  return (
    "#" +
    [paint.r, paint.g, paint.b]
      .map((value) => value.toString(16).padStart(2, "0"))
      .join("")
  );
}

function isImeComposingEvent(
  event: React.KeyboardEvent<HTMLElement>,
  composingRef: React.RefObject<boolean>,
): boolean {
  return composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229;
}

/** New layers get this as their largest size; from here up it is no limit a person set. */
const NO_LIMIT = 10_000;

/** What the form for a new grid starts with, for each kind. */
const NEW_GRID: Record<GridKind, { count: string; margin: string; gutter: string; size: string }> = {
  columns: { count: "12", margin: "60", gutter: "12", size: "8" },
  rows: { count: "4", margin: "0", gutter: "16", size: "8" },
  square: { count: "12", margin: "60", gutter: "12", size: "8" },
};

/** Says that guides or grids are hidden on this computer, and shows them. */
function HiddenHelps() {
  const { t } = useI18n();
  const { gridsHidden, guidesHidden } = useViewPreferences();
  return (
    <>
      {guidesHidden ? (
        <p className="lh-inspector-hint">
          {t("inspector.guides.hidden")}{" "}
          <button type="button" className="lh-inspector-button" onClick={() => setViewPreferences({ guidesHidden: false })}>
            {t("inspector.guides.show")}
          </button>
        </p>
      ) : null}
      {gridsHidden ? (
        <p className="lh-inspector-hint">
          {t("inspector.grid.allHidden")}{" "}
          <button type="button" className="lh-inspector-button" onClick={() => setViewPreferences({ gridsHidden: false })}>
            {t("inspector.grid.showAll")}
          </button>
        </p>
      ) : null}
    </>
  );
}

/** V5-F08: what the arrange tools of several layers show: the layers, and the spacing when they are one line. */
function arrangeTools(
  page: Page,
  selection: readonly string[],
  sceneNodes: readonly SceneBox[] | null | undefined,
  alignTo: string | null,
  onAlignTo: (id: string | null) => void,
): ArrangeTools {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const scene = new Map((sceneNodes ?? []).map((box) => [box.id, box]));
  const layers = topmostIds(page, selection).flatMap((id) => byId.get(id) ?? []);
  // The spacing is that of each parent's layers among themselves.
  const groups = new Map<string | null, TidyBox[]>();
  for (const node of layers.filter((item) => !isLaidOut(page, item) && !isAnchored(item))) {
    const parent = node.parent_id?.value ?? null;
    const box = { id: node.id.value, ...turnedBounds(scene.get(node.id.value) ?? node.geometry) };
    const group = groups.get(parent);
    if (group) group.push(box);
    else groups.set(parent, [box]);
  }
  return {
    alignTo,
    layers: layers.map((node) => ({ id: node.id.value, name: node.name })),
    onAlignTo,
    line: gapInLines([...groups.values()]),
  };
}

type InspectorTab = "design" | "prototype" | "code";
const TABS: readonly InspectorTab[] = ["design", "prototype", "code"];

const InspectorBody: React.FC<InspectorPanelProps & Pick<WidthTargetProps, "rangeBoxes"> & { tab: InspectorTab; editsRange?: boolean; ranges?: React.ReactNode; rareRanges?: React.ReactNode }> = ({
  tab,
  document,
  pageId,
  selection,
  onCommand,
  onPreview,
  onSelectionChange,
  onStatus,
  projectedNodes,
  rangeBoxes,
  rendererDiagnostics,
  assets,
  assetBytes,
  decodeAssetPixels,
  onReplacePicture,
  onReplaceInstancePicture,
  onArrange,
  onSelectInstances,
  alignTo,
  onAlignToChange,
  onFitFill,
  onRepeat,
  onArrangeByLinks,
  guide,
  onGuideChange,
  exportFiles,
  editsRange = false,
  ranges,
  rareRanges,
}) => {
  const askCopy = React.useContext(CopyLookContext);
  const page = document.manifest.pages.find((item) => item.id.value === pageId) ?? null;
  const idPrefix = React.useId();
  const { t, locale } = useI18n();
  // While a width range is shown, W and H are those of the layer at that width.
  const sizeNodes = React.useMemo(() => sizedAs(projectedNodes, rangeBoxes), [projectedNodes, rangeBoxes]);
  // Derived synchronously: a mirrored state lagged one or two renders behind `selection`, so a fast edit could
  // target the previous layer (or the new one with the previous layer's draft).
  const nodeId: string | null = selection.length === 1 ? selection[0]! : null;

  const [status, setStatus] = useSaid<InspectorStatus | null>(null, null, document.manifest.revision);
  // It stands above the fields: it neither comes nor goes under a pressed pointer.
  const said = useHeldWhilePressed(status, nodeId);
  const reportError = React.useCallback(
    (message: string) => {
      setStatus({ text: message, isError: true });
      onStatus?.(message);
    },
    [onStatus],
  );
  const reportInfo = React.useCallback(
    (message: string) => {
      setStatus({ text: message, isError: false });
      onStatus?.(message);
    },
    [onStatus],
  );

  const node = nodeId && page ? page.nodes.find((item) => item.id.value === nodeId) ?? null : null;
  const asShown = page ? shownPage(document, page, sizeNodes) : null;
  const shownNode = node ? asShown?.nodes.find((item) => item.id.value === node.id.value) ?? node : null;
  const block = node && nodeId && asShown ? selectionBlock(asShown, nodeId) : null;
  const editable = Boolean(block?.ok);
  const isShapely = node
    ? node.kind === "frame" || node.kind === "rect" || node.kind === "ellipse" || node.kind === "text"
    : false;
  const isText = node?.kind === "text";

  const committedName = node?.name ?? "";
  const committedCharacters = isText ? (node.text?.characters ?? "") : "";
  const committedFontSize = isText ? (node.text?.font_size ?? DEFAULT_TEXT_FONT_SIZE) : DEFAULT_TEXT_FONT_SIZE;
  const committedFontId =
    isText && node.text?.font_id && node.text.font_id.length > 0 ? node.text.font_id : PINNED_FONT_ID;

  const [draftName, setDraftName] = React.useState(committedName);
  const nameComposingRef = React.useRef(false);
  const lastCommittedNameRef = React.useRef(committedName);
  const nameInputRef = React.useRef<HTMLInputElement>(null);
  const pendingNameSelectionRef = React.useRef<{ start: number; end: number } | null>(null);

  const [draftText, setDraftText] = React.useState(committedCharacters);
  const [textComposing, setTextComposing] = React.useState(false);
  const textComposingRef = React.useRef(false);
  const lastCommittedTextRef = React.useRef(committedCharacters);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const pendingTextSelectionRef = React.useRef<{ start: number; end: number } | null>(null);

  // Drafts belong to the layer and to the value they were typed over. When either changes, drop them in the same render
  // (before anything is committed to the DOM) so the fields never show one layer's values while targeting another. An
  // effect would come too late: it can run after the first letters are in a field that has just appeared, and take them.
  const [draftOf, setDraftOf] = React.useState({ nodeId, name: committedName, text: committedCharacters });
  const otherLayer = draftOf.nodeId !== nodeId;
  const otherName = otherLayer || draftOf.name !== committedName;
  const otherText = otherLayer || draftOf.text !== committedCharacters;
  if (otherName || otherText) setDraftOf({ nodeId, name: committedName, text: committedCharacters });
  if (otherName) {
    setDraftName(committedName);
    lastCommittedNameRef.current = committedName;
  }
  if (otherText) {
    setDraftText(committedCharacters);
    setTextComposing(false);
    textComposingRef.current = false;
    lastCommittedTextRef.current = committedCharacters;
  }
  if (otherLayer) {
    nameComposingRef.current = false;
  }

  const [gridDraft, setGridDraft] = React.useState<{
    count: string;
    margin: string;
    gutter: string;
    kind: GridKind;
    size: string;
    error: string | null;
  }>({ ...NEW_GRID.columns, kind: "columns", error: null });

  const baseline = node?.baseline_grid;
  const baselineToken = baseline?.typography_token_id?.value ?? "";
  const [baselineDraft, setBaselineDraft] = useStateOf<{
    offset: string;
    step: string;
    visible: boolean;
    tokenId: string;
    error: string | null;
  }>(JSON.stringify([nodeId, baseline?.offset, baseline?.step, baseline?.visible, baselineToken]), {
    offset: formatLocaleNumber(baseline?.offset ?? 4, locale),
    step: formatLocaleNumber(baseline?.step ?? 8, locale),
    visible: baseline?.visible ?? true,
    tokenId: baselineToken,
    error: null,
  });

  React.useEffect(() => {
    setGridDraft((prev) => ({ ...prev, error: null }));
  }, [nodeId, node?.geometry.width]);

  React.useEffect(() => {
    setStatus(null);
  }, [nodeId]);

  React.useEffect(() => {
    const pending = pendingNameSelectionRef.current;
    const input = nameInputRef.current;
    if (!pending || !input) return;
    pendingNameSelectionRef.current = null;
    try {
      input.setSelectionRange(pending.start, pending.end);
    } catch {
      // Some test environments do not implement selection ranges.
    }
  }, [draftName]);

  React.useEffect(() => {
    const pending = pendingTextSelectionRef.current;
    const textarea = textareaRef.current;
    if (!pending || !textarea) return;
    pendingTextSelectionRef.current = null;
    try {
      textarea.setSelectionRange(pending.start, pending.end);
    } catch {
      // Some test environments do not implement selection ranges.
    }
  }, [draftText]);

  const parent = node
    ? node.parent_id === null
      ? null
      : page?.nodes.find((item) => item.id.value === node.parent_id!.value) ?? null
    : null;
  const container = parent ? parent.children : page ? page.ordered_root_ids : [];
  const currentIndex = nodeId ? container.findIndex((item) => item.value === nodeId) : -1;
  const lastIndex = container.length - 1;

  const apply = React.useCallback(
    (built: NodeCommandResult): boolean => {
      if (!built.ok) {
        reportError(built.message);
        return false;
      }
      if (built.batch.operations.length === 0) return true;
      if (onPreview) {
        const preview = onPreview(built.batch);
        if (!preview.ok) {
          reportError(preview.error.message);
          return false;
        }
      }
      const applied = onCommand(built.batch);
      if (!applied.ok) {
        reportError(applied.error.message);
        return false;
      }
      setStatus(null);
      return true;
    },
    [onCommand, onPreview, reportError],
  );

  const commitName = React.useCallback(
    (nextName: string) => {
      if (!nodeId || !editable || nameComposingRef.current) return;
      if (nextName === lastCommittedNameRef.current) return;
      const ok = apply(updateNodeCommand({ document, pageId, id: nodeId, patch: { name: nextName } }));
      if (ok) {
        lastCommittedNameRef.current = nextName;
      }
    },
    [apply, document, editable, nodeId, pageId],
  );

  const buildTextBody = React.useCallback(
    (characters: string, fontSize: number, fontId = committedFontId): TextBody => ({
      ...(node?.text ?? {}),
      characters,
      font_size: fontSize,
      font_id: fontId,
    }),
    [committedFontId, node],
  );

  const commitTextCharacters = React.useCallback(
    (nextChars: string) => {
      if (!node || node.kind !== "text" || !nodeId || !editable) return;
      if (textComposingRef.current) return;
      if (nextChars === lastCommittedTextRef.current) return;
      const ok = apply(
        updateNodeCommand({
          document,
          pageId,
          id: nodeId,
          patch: { text: buildTextBody(nextChars, committedFontSize) },
        }),
      );
      if (ok) lastCommittedTextRef.current = nextChars;
    },
    [apply, buildTextBody, committedFontSize, document, editable, node, nodeId, pageId],
  );

  const commitFontSize = React.useCallback(
    (parsed: number): boolean => {
      if (!node || node.kind !== "text" || !nodeId || !editable) return false;
      if (!Number.isFinite(parsed) || parsed <= 0) {
        reportError(t("inspector.error.fontSize"));
        return false;
      }
      // The size in the document, and nothing kept beside it: this also runs while the number is held and only drawn, and
      // the last value drawn must still be stored when it is let go.
      if (parsed === committedFontSize) {
        setStatus(null);
        return true;
      }
      const charsToUse = textComposingRef.current ? lastCommittedTextRef.current : draftText;
      return apply(
        updateNodeCommand({
          document,
          pageId,
          id: nodeId,
          // The size of the layer is then the size of all its letters.
          // Ranges move with an edit of the characters only when the body brings them unchanged.
          patch: {
            text: charsToUse === node.text?.characters ? withoutRunStyles(buildTextBody(charsToUse, parsed), ["font_size"]) : buildTextBody(charsToUse, parsed),
          },
        }),
      );
    },
    [apply, buildTextBody, committedFontSize, document, draftText, editable, node, nodeId, pageId, reportError, t],
  );

  const commitGeometry = React.useCallback(
    (field: keyof Geometry, value: number): boolean => {
      if (node!.placement && field !== "rotation") {
        return apply({ ok: true, batch: { expected_revision: document.manifest.revision, operations: typedPinnedOperations(page!, node!, projectedNodes, field, () => value) } });
      }
      const built = updateNodeCommand({
        document,
        pageId,
        id: nodeId!,
        patch: { geometry: { ...node!.geometry, [field]: value }, ...fixedSide(node!, field) },
      });
      // A typed number is a plain size: the percent on that axis goes with it.
      const axis = field === "width" ? "width" : field === "height" ? "height" : null;
      if (built.ok && axis && node!.size_rel?.[axis]) {
        const rest: SizeRel = {};
        if (axis !== "width" && node!.size_rel.width) rest.width = node!.size_rel.width;
        if (axis !== "height" && node!.size_rel.height) rest.height = node!.size_rel.height;
        built.batch.operations.push({
          kind: "SetLayoutItem",
          id: { value: nodeId! },
          set: { size_rel: Object.keys(rest).length > 0 ? rest : null },
        });
      }
      return apply(built);
    },
    [apply, document, node, nodeId, page, pageId, projectedNodes],
  );

  // UX08: scrub preview runs the engine dry-run (no history, no document change).
  const previewGeometry = React.useCallback(
    (field: keyof Geometry, value: number | null): void => {
      if (value === null || !onPreview || !node || !nodeId) return;
      if (node.placement && field !== "rotation") {
        const operations = typedPinnedOperations(page!, node, projectedNodes, field, () => value);
        if (operations.length > 0) onPreview({ expected_revision: document.manifest.revision, operations });
        return;
      }
      const built = updateNodeCommand({
        document,
        pageId,
        id: nodeId,
        patch: { geometry: { ...node.geometry, [field]: value }, ...fixedSide(node, field) },
      });
      if (built.ok && built.batch.operations.length > 0) onPreview(built.batch);
    },
    [document, node, nodeId, onPreview, page, pageId, projectedNodes],
  );

  /** A gap or padding that a token says is let go by `withHandDetach`, where every edit passes, after the width range. */
  const commitLayout = React.useCallback(
    (nextLayout: Layout): boolean => {
      if (!nodeId || !editable) return false;
      return apply(setLayoutCommand({ document, pageId, id: nodeId, layout: nextLayout, drawn: sizeNodes, ranged: Boolean(rangeBoxes) }));
    },
    [apply, document, editable, nodeId, pageId, rangeBoxes, sizeNodes],
  );

  /** The gap and padding as they are drawn, where a token may say otherwise than the layer. */
  const drawnLayout = React.useCallback(
    () => (node && node.layout.kind !== "none" ? (resolveNodeLayout(document, node, effectiveArtworkTheme(document)) as Exclude<Layout, { kind: "none" }>) : null),
    [document, node],
  );

  // A question about one layer as it is now: gone once another layer is chosen or anything changes, an undo too.
  const [askedGrid, setAskedGrid] = React.useState<{ layout: Layout; of: string } | null>(null);
  const gridAskedOf = `${pageId} ${nodeId} ${document.manifest.revision}`;
  if (askedGrid && askedGrid.of !== gridAskedOf) setAskedGrid(null);
  const pendingGrid = askedGrid?.of === gridAskedOf ? askedGrid.layout : null;
  const layoutKindRef = React.useRef<HTMLDivElement>(null);
  /** Takes the question away and goes back to the button that asked. */
  const closeGridQuestion = () => {
    setAskedGrid(null);
    layoutKindRef.current?.querySelector<HTMLInputElement>('input[value="grid"]')?.focus();
  };
  const setLayoutKind = React.useCallback(
    (kind: Layout["kind"]) => {
      if (!node) return;
      if (kind === "none") {
        setAskedGrid(null);
        commitLayout({ kind: "none" });
        return;
      }
      const baseGap = node.layout.kind === "none" ? 8 : node.layout.gap;
      const basePadding =
        node.layout.kind === "none"
          ? { top: 8, right: 8, bottom: 8, left: 8 }
          : { ...node.layout.padding };
      const baseAlign = node.layout.kind === "none" ? "start" : node.layout.align;
      const baseDistribution = distributionField(node.layout);
      const baseRowGap =
        node.layout.kind === "wrap" || node.layout.kind === "grid"
          ? node.layout.row_gap
          : baseGap;
      const baseColumns = node.layout.kind === "grid" ? node.layout.columns : 2;
      const kept = { ...reverseField(node.layout as { reverse?: unknown }), ...stackingField(node.layout as { stacking?: unknown }), ...((node.layout.kind === "row" || node.layout.kind === "wrap") && node.layout.baseline === true ? { baseline: true as const } : {}) };

      if (kind === "wrap") {
        commitLayout({
          kind: "wrap",
          gap: baseGap,
          row_gap: baseRowGap,
          padding: basePadding,
          align: baseAlign,
          ...baseDistribution,
          ...(node.layout.kind === "wrap" ? alignContentField(node.layout) : {}),
          ...kept,
        });
        return;
      }
      if (kind === "grid") {
        const clamped: Layout = {
          kind: "grid",
          columns: baseColumns,
          gap: Math.max(0, baseGap),
          row_gap: Math.max(0, baseRowGap),
          padding: basePadding,
          align: baseAlign,
          ...stackingField(node.layout as { stacking?: unknown }),
          ...((node.layout.kind === "row" || node.layout.kind === "wrap") && node.layout.baseline === true ? { baseline: true as const } : {}),
        };
        // A grid refuses a negative gap: say before, and let Undo bring it back.
        if (node.layout.kind !== "grid" && (baseGap < 0 || baseRowGap < 0)) {
          setAskedGrid({ layout: clamped, of: gridAskedOf });
          return;
        }
        commitLayout(clamped);
        return;
      }
      commitLayout({
        kind,
        gap: baseGap,
        padding: basePadding,
        align: baseAlign,
        ...baseDistribution,
        ...kept,
      });
    },
    [commitLayout, gridAskedOf, node],
  );

  const setLayoutGap = React.useCallback(
    (parsed: number): boolean => {
      if (!node || node.layout.kind === "none") return false;
      // A grid refuses a negative gap, and a gap that follows a token stays zero or more.
      const floor = node.layout.kind === "grid" || node.token_bindings?.gap ? 0 : -1000;
      if (!Number.isFinite(parsed) || parsed < floor || parsed > MAX_COORDINATE) {
        reportError(t("inspector.error.gapRange", { min: floor, max: MAX_COORDINATE }));
        return false;
      }
      return commitLayout({ ...node.layout, gap: parsed });
    },
    [commitLayout, node, reportError, t],
  );

  const setLayoutRowGap = React.useCallback(
    (parsed: number): boolean => {
      if (!node || (node.layout.kind !== "wrap" && node.layout.kind !== "grid")) return false;
      const floor = node.layout.kind === "grid" ? 0 : -1000;
      if (!Number.isFinite(parsed) || parsed < floor || parsed > MAX_COORDINATE) {
        reportError(t("inspector.error.gapRange", { min: floor, max: MAX_COORDINATE }));
        return false;
      }
      return commitLayout({ ...node.layout, row_gap: parsed });
    },
    [commitLayout, node, reportError, t],
  );

  const setLayoutColumns = React.useCallback(
    (parsed: number): boolean => {
      if (!node || node.layout.kind !== "grid") return false;
      if (
        !Number.isFinite(parsed) ||
        !Number.isInteger(parsed) ||
        parsed < 1 ||
        parsed > MAX_GRID_COLUMNS
      ) {
        reportError(t("inspector.error.columns", { max: MAX_GRID_COLUMNS }));
        return false;
      }
      // A sized grid has one track for each column, so the list follows the number.
      const layers = node.children.flatMap((id) => page?.nodes.find((item) => item.id.value === id.value) ?? []);
      const next = setTrackCount(node.layout, "column", layers, parsed);
      return next ? commitLayout(next) : true;
    },
    [commitLayout, node, page, reportError, t],
  );

  const setLayoutRows = React.useCallback(
    (parsed: number): boolean => {
      if (!node || node.layout.kind !== "grid") return false;
      const layers = childrenOf(document, node);
      const used = gridRowsUsed(layers, node.layout.columns);
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > MAX_GRID_ROWS) {
        reportError(t("gridTracks.invalidRows", { max: trackLimit("row") }));
        return false;
      }
      if (parsed < used) {
        reportError(t("gridTracks.rowsFilled", { count: used }));
        return false;
      }
      const next = setTrackCount(node.layout, "row", layers, parsed);
      return next ? commitLayout(next) : true;
    },
    [commitLayout, document, node, reportError, t],
  );

  const setLayoutPadding = React.useCallback(
    (side: keyof Padding, parsed: number): boolean => {
      if (!node || node.layout.kind === "none") return false;
      if (!Number.isFinite(parsed) || parsed < 0) {
        reportError(t("inspector.error.padding"));
        return false;
      }
      const drawn = drawnLayout()!;
      const same = parsed === node.layout.padding[side] && parsed === drawn.padding[side];
      // Without its token the other sides stay as they are drawn.
      const others = node.token_bindings?.padding && !same ? drawn.padding : node.layout.padding;
      return commitLayout({ ...node.layout, padding: { ...others, [side]: parsed } });
    },
    [commitLayout, drawnLayout, node, reportError, t],
  );

  const setLayoutAlign = React.useCallback(
    (align: Alignment) => {
      if (!node || node.layout.kind === "none") return;
      commitLayout({ ...node.layout, align });
    },
    [commitLayout, node],
  );

  /** Along the main axis or across it; the other axis stays where it is. */
  const setLayoutAxis = React.useCallback(
    (change: { main?: Distribution; cross?: CrossAlignment }) => {
      if (!node || node.layout.kind === "none" || node.layout.kind === "grid") return;
      const next = withLayoutAxes(node.layout, change);
      if (change.cross !== undefined && "baseline" in next && next.baseline === true) {
        const { baseline: _baseline, ...withoutBaseline } = next as typeof next & { baseline?: true };
        commitLayout(withoutBaseline as typeof next);
        return;
      }
      commitLayout(next);
    },
    [commitLayout, node],
  );

  const setLayoutAlignContent = React.useCallback(
    (value: AlignContent) => {
      if (!node || node.layout.kind !== "wrap") return;
      const next = { ...node.layout };
      if (value === "start") delete next.align_content;
      else next.align_content = value;
      commitLayout(next);
    },
    [commitLayout, node],
  );

  const setLayoutReverse = React.useCallback(
    (on: boolean) => {
      if (!node || node.layout.kind === "grid" || node.layout.kind === "none") return;
      const next = { ...node.layout };
      if (on) next.reverse = true;
      else delete next.reverse;
      commitLayout(next);
    },
    [commitLayout, node],
  );

  const setLayoutStacking = React.useCallback(
    (on: boolean) => {
      if (!node || node.layout.kind === "none") return;
      const next = { ...node.layout };
      if (on) next.stacking = "first_on_top";
      else delete next.stacking;
      commitLayout(next);
    },
    [commitLayout, node],
  );

  const setLayoutStrokes = React.useCallback(
    (on: boolean) => {
      if (!node || node.layout.kind === "none") return;
      const next = { ...node.layout };
      if (on) next.strokes_take_space = true;
      else delete next.strokes_take_space;
      commitLayout(next);
    },
    [commitLayout, node],
  );

  const setSizeModeAxis = React.useCallback(
    (axis: 0 | 1, mode: SizeMode) => {
      if (!node || !nodeId || !editable) return;
      const next: [SizeMode, SizeMode] =
        axis === 0 ? [mode, node.size_mode[1]] : [node.size_mode[0], mode];
      const key = axis === 0 ? "width" : "height";
      // Fixed holds the size that the percent gives now, not the one that was stored before it.
      const held = mode === "fixed" && page && percentGives(node, key) ? { geometry: { ...node.geometry, [key]: shownGeometry(page, node, sizeNodes)[key] } } : {};
      const built = updateNodeCommand({
        document,
        pageId,
        id: nodeId,
        patch: { size_mode: next, ...held },
      });
      // A plain mode takes the axis back from a percent.
      if (built.ok && node.size_rel?.[key]) {
        const rest: SizeRel = {};
        if (key !== "width" && node.size_rel.width) rest.width = node.size_rel.width;
        if (key !== "height" && node.size_rel.height) rest.height = node.size_rel.height;
        built.batch.operations.push({
          kind: "SetLayoutItem",
          id: { value: nodeId },
          set: { size_rel: Object.keys(rest).length > 0 ? rest : null },
        });
      }
      apply(built);
    },
    [apply, document, editable, node, nodeId, page, pageId, sizeNodes],
  );

  /** A percent of the parent or the main frame, on one axis (`layout.item.1` `size_rel`). */
  const setSizeRelAxis = React.useCallback(
    (axis: 0 | 1, of: SizeRelOf, percent: number) => {
      if (!node || !nodeId || !editable) return;
      const key = axis === 0 ? "width" : "height";
      const next: SizeRel = { ...(node.size_rel ?? {}) };
      next[key] = { percent, of };
      apply({ ok: true, batch: setLayoutItemBatch(document, { value: nodeId }, { size_rel: next }) });
    },
    [apply, document, editable, node, nodeId],
  );

  const setBoundValue = React.useCallback(
    (kind: "min" | "max", axis: 0 | 1, parsed: number): boolean => {
      if (!node || !nodeId || !editable) return false;
      if (!Number.isFinite(parsed) || parsed < 0) {
        reportError(t("inspector.error.bounds"));
        return false;
      }
      const next: [number, number] =
        axis === 0 ? [parsed, node[kind][1]] : [node[kind][0], parsed];
      return apply(
        updateNodeCommand({
          document,
          pageId,
          id: nodeId,
          patch: kind === "min" ? { min: next } : { max: next },
        }),
      );
    },
    [apply, document, editable, node, nodeId, pageId, reportError, t],
  );

  const commitPaint = React.useCallback(
    (paint: Paint): boolean => {
      // Letters with a color of their own take the new one of the layer too.
      const letters = node?.kind === "text" && node.text && paint.kind === "solid" ? withoutRunStyles(node.text, ["color"]) : node?.text;
      const recolour: CanvasBatch["operations"] = letters && letters !== node?.text ? [{ kind: "UpdateNode", id: { value: nodeId! }, patch: { text: letters } }] : [];
      const detach: CanvasBatch["operations"] = node?.token_bindings?.fill ? [{ kind: "BindToken", node_id: { value: nodeId! }, property: "fill", token_id: null }] : [];
      if (recolour.length > 0 || detach.length > 0) {
        const operations: CanvasBatch["operations"] = [...recolour, ...detach, { kind: "SetStyle", id: { value: nodeId! }, paint }];
        const ok = apply({ ok: true, batch: { expected_revision: document.manifest.revision, operations } });
        if (ok && detach.length > 0) reportInfo(t("inspector.detachedToken"));
        return ok;
      }
      return apply(setStyleCommand({ document, id: nodeId!, paint }));
    },
    [apply, document, node, nodeId, reportInfo, t],
  );

  const setFill = ({ r, g, b, a }: Rgba): void => {
    if (node) commitPaint({ kind: "solid", r, g, b, a });
  };

  /** The plain fill goes away together with its token: one undo step. */
  const removeFill = (): void => {
    if (!node) return;
    const operations: CanvasBatch["operations"] = [{ kind: "UpdateNode", id: node.id, patch: { paint: { kind: "none" } } }];
    if (node.token_bindings?.fill) operations.unshift({ kind: "BindToken", node_id: node.id, property: "fill", token_id: null });
    apply({ ok: true, batch: { expected_revision: document.manifest.revision, operations } });
  };

  const bindPropertyToken = React.useCallback(
    (property: TokenBindingProperty, tokenId: string | null, overrideKey?: string | null) => {
      if (!nodeId) return;
      const built = bindNodeTokenCommand({
        document,
        pageId,
        nodeId,
        property,
        tokenId: tokenId && tokenId.length > 0 ? tokenId : null,
        overrideKey,
      });
      if (!built.ok) {
        reportError(built.message);
        return;
      }
      apply({ ok: true, batch: built.batch });
    },
    [apply, document, nodeId, pageId, reportError],
  );

  const bindField = React.useCallback(
    (property: TokenBindingProperty, tokenId: string | null) => {
      if (!nodeId) return;
      const built = bindFieldCommand({ document, pageId, nodeIds: [nodeId], property, tokenId });
      if (!built.ok) reportError(built.message);
      else apply(built);
    },
    [apply, document, nodeId, pageId, reportError],
  );

  const setBoolean = React.useCallback(
    (field: "locked" | "visible", value: boolean) => {
      apply(setFlagCommand({ document, pageId, ids: [nodeId!], field, value, sceneNodes: sizeNodes }));
    },
    [apply, document, pageId, nodeId, sizeNodes],
  );

  const reorder = React.useCallback(
    (nextIndex: number) => {
      apply(moveNodeOrderCommand({ document, pageId, id: nodeId!, newIndex: nextIndex }));
    },
    [apply, document, pageId, nodeId],
  );

  const remove = React.useCallback(() => {
    const built = deleteNodeCommand({ document, pageId, id: nodeId! });
    if (!built.ok) {
      reportError(built.message);
      return;
    }
    const applied = onCommand(built.batch);
    if (!applied.ok) {
      reportError(applied.error.message);
      return;
    }
    onSelectionChange([]);
    const pointing = linksTo(document, [nodeId!]).length;
    reportInfo(pointing > 0 ? `${t("inspector.removedLayer", { name: node!.name })} ${t("link.deletedCount", { count: pointing })}` : t("inspector.removedLayer", { name: node!.name }));
  }, [document, pageId, nodeId, onCommand, onSelectionChange, reportError, reportInfo, node, t]);

  const widthText = React.useContext(WidthTextContext);
  if (!page) return <p role="alert">{t("inspector.pageMismatch")}</p>;
  if (selection.length === 0) {
    return (
      <>
        <div className="lh-inspector-empty">
          <p data-selection-ids="">{t("inspector.noSelection")}</p>
          <p className="lh-inspector-empty-hint">{t(tab === "design" ? "inspector.empty.hint" : `inspector.empty.${tab}`)}</p>
        </div>
        {tab === "design" ? (
          <>
            <ChosenGuide document={document} page={page} apply={apply} chosen={guide ?? null} onChoose={onGuideChange ?? (() => {})} scene={projectedNodes} />
            <PageCanvasField document={document} page={page} apply={apply} />
            <LanguageField document={document} page={page} apply={apply} />
            <ModeFields document={document} page={page} disabled={false} idPrefix={idPrefix} apply={apply} />
            <HiddenHelps />
            <GuideSection owner={null} document={document} page={page} apply={apply} chosen={guide ?? null} onChoose={onGuideChange ?? (() => {})} scene={projectedNodes} />
          </>
        ) : null}
        {status?.isError ? (
          <p className="lh-inspector-status lh-inspector-status--error" role="alert">
            {status.text}
          </p>
        ) : null}
      </>
    );
  }
  if (selection.length > 1 && tab !== "design") {
    return (
      <div className="lh-inspector-empty">
        <p data-selection-ids={selection.join(" ")}>{t("multi.count", { count: selection.length })}</p>
        <p className="lh-inspector-empty-hint">{t("inspector.oneLayer")}</p>
      </div>
    );
  }
  if (selection.length > 1) {
    const chosen = new Set(selection);
    const chosenNodes = layersOfSelection(page, selection);
    return (
      <>
        <SlotSourceSection nodeIds={selection} disabled={false} />
        <MultiSelectionInspector
          document={document}
          pageId={pageId}
          selection={selection}
          onSelectionChange={onSelectionChange}
          projectedNodes={sizeNodes}
          onCommand={onCommand}
          onPreview={onPreview}
          onStatus={onStatus}
          // Several layers have no one block of their own: the variants wait when one of the layers is held.
          lead={<VariantLayersSection selection={selection} disabled={!page || !selection.every((id) => selectionBlock(asShown!, id).ok)} />}
          arrange={
            onArrange ? (fields) => (
              <ArrangeControls
                key={selection.join(" ")}
                revision={document.manifest.revision}
                onArrange={onArrange}
                count={selection.length}
                tools={onAlignToChange ? arrangeTools(page, selection, projectedNodes, alignTo ?? null, onAlignToChange) : undefined}
                blocked={page.nodes.filter((item) => chosen.has(item.id.value)).every((item) => isLaidOut(page, item)) ? t("inspector.placedByLayout") : null}
              >
                {fields}
              </ArrangeControls>
            ) : undefined
          }
        />
        <LayoutItemInspector
          document={document}
          nodes={selection.flatMap((id) => page.nodes.find((item) => item.id.value === id) ?? [])}
          disabled={false}
          apply={(built) => {
            if (!built.ok) { reportError(built.message); return false; }
            if (onPreview) { const preview = onPreview(built.batch); if (!preview.ok) { reportError(preview.error.message); return false; } }
            const applied = onCommand(built.batch);
            if (!applied.ok) { reportError(applied.error.message); return false; }
            setStatus(null);
            return true;
          }}
          onInvalid={reportError}
          onInfo={reportInfo}
        />
        {exportFiles ? (
          <ExportSection
            key={selection.join(" ")}
            document={document}
            pageId={pageId}
            nodes={chosenNodes}
            disabled={chosenNodes.some((item) => item.locked)}
            apply={apply}
            files={exportFiles}
          />
        ) : null}
      </>
    );
  }
  if (!node || !nodeId) {
    return (
      <p data-selection-ids={selection.join(" ")}>{t("inspector.missingSelection")}</p>
    );
  }

  const artworkTheme = effectiveArtworkTheme(document);
  const resolvedPaint = node ? resolveNodePaint(document, node, artworkTheme) : { kind: "none" as const };
  const resolvedTypo = node ? resolveNodeTypography(document, node, artworkTheme) : null;
  const resolvedLayout = node ? resolveNodeLayout(document, node, artworkTheme) : null;
  const resolvedRadius = node ? resolveNodeRadius(document, node, artworkTheme) : null;
  const hex = toHex(resolvedPaint);
  const disabled = !editable;
  // Also hidden while the main layer of a copy is.
  const hiddenNow = !shownNode!.visible || mainLayerHidden(document, node);
  const textDirty = draftText !== lastCommittedTextRef.current;

  const colorTokens = document.tokens.filter((t) => t.kind.kind === "color");
  // A color that may not be used as a fill is not offered; the one that is used already stays in the list.
  const fillTokens = colorTokens.filter((t) => t.id.value === node?.token_bindings?.fill?.value || scopeAllows(t, "fill"));
  const typoTokens = document.tokens.filter((t) => t.kind.kind === "typography");
  const spacingTokens = tokensForField(document.tokens, "gap", [node?.token_bindings?.gap?.value]);
  const paddingTokens = tokensForField(document.tokens, "padding", [node?.token_bindings?.padding?.value]);
  const radiusTokens = tokensForField(document.tokens, "radius", [node?.token_bindings?.radius?.value]);
  const fillBindingId = node.token_bindings?.fill?.value ?? "";
  const fillToken = document.tokens.find((token) => token.id.value === fillBindingId);
  const outsideFill = fillToken && !scopeAllows(fillToken, "fill") ? fillToken.name : null;
  const fillTokenResolution = fillBindingId
    ? resolveToken(document.tokens, { value: fillBindingId }, artworkTheme)
    : null;
  const layoutDiagnostics = analyzeNodeLayoutDiagnostics(
    document,
    pageId,
    nodeId,
    projectedNodes,
  );

  const inputs = {
    disabled,
    onRevert: () => setStatus(null),
  };

  const shown = shownGeometry(page!, node, sizeNodes);
  const laidOut = isLaidOut(page!, node);
  // Every layer that the canvas moves and resizes as one box has its exact numbers here.
  const geometryFields = (turned: boolean) =>
        ([
          ["x", "inspector.x", "X"],
          ["y", "inspector.y", "Y"],
          ["width", "inspector.width", "W"],
          ["height", "inspector.height", "H"],
          ["rotation", "inspector.rotation", "∠"],
        ] as const).filter(([field]) => (field === "rotation") === turned).map(([field, labelKey, short]) => {
          // A size that follows the parent or the content looks like the place that a layout gives; a typed number makes it fixed.
          // A percent axis follows its basis the same way, and shows the drawn size (dashed, not stored).
          const relAxis = field === "width" ? node.size_rel?.width : field === "height" ? node.size_rel?.height : undefined;
          const mode = relAxis ? "percent" : field === "width" ? sizeModeOf(0) : field === "height" ? sizeModeOf(1) : "fixed";
          const follows = mode === "fixed" ? undefined : t("inspector.sizeFollows", { mode: t(`inspector.sizeMode.${mode}`) });
          return (
          <div className="lh-inspector-field" data-short={short} data-unit={field === "rotation" ? "°" : undefined} title={follows} key={field}>
            <GeometryNumberField
              key={`${nodeId}-${field}`}
              // A live number comes from the canvas, which is not at the width of a range.
              pageId={rangeBoxes && (field === "width" || field === "height") ? null : pageId}
              nodeIds={[nodeId!]}
              field={field}
              id={`${idPrefix}-${field}`}
              className="lh-inspector-input"
              label={t(labelKey)}
              stored={[node.geometry[field]]}
              value={shown[field]}
              resting={shown[field]}
              readOnly={laidOut && (field === "x" || field === "y")}
              description={laidOut && (field === "x" || field === "y") ? t("inspector.placedByLayout") : follows}
              max={MAX_COORDINATE}
              data={{ "data-geometry-field": field, ...(follows ? { "data-size-follows": mode } : {}) }}
              {...inputs}
              onCommit={(value) => commitGeometry(field, value)}
              onPreview={(value) => previewGeometry(field, value)}
              onInvalid={(reason) =>
                reportError(
                  reason === "ambiguous" ? t("inspector.error.ambiguous") : t("inspector.error.geometry"),
                )
              }
            />
          </div>
          );
        });
  // Only a text and an auto layout have a content to be as large as. An instance decides whether it fills; the rest is the component's.
  const template = node.kind === "instance" ? document.components?.find((item) => item.id.value === node.component_ref?.value) : undefined;
  const source = template?.nodes.find((item) => item.id.value === template.root_node_id.value);
  const hasContent = (item: LayerNode) => item.kind === "text" || (item.kind !== "instance" && item.layout.kind !== "none");
  const sizeModeOf = (axis: 0 | 1): SizeMode => {
    const own = node.size_mode[axis];
    const base = source?.size_mode[axis];
    return base === undefined || base === "fill" || own === "fill" ? own : base;
  };
  const modeRefusal = (axis: 0 | 1, mode: SizeMode): string | null => {
    const base = source?.size_mode[axis];
    if (base !== undefined && base !== "fill" && mode !== "fill" && mode !== base) return t("inspector.sizeMode.component");
    return mode === "hug" && !hasContent(source ?? node) ? t("inspector.sizeMode.noContent") : null;
  };
  const sizeModes = [
    [0, "size-mode-x", t("inspector.modeW"), MoveHorizontal],
    [1, "size-mode-y", t("inspector.modeH"), MoveVertical],
  ] as const;
  const turn: ArrangeHandler = (action) => {
    const result = onArrange?.(action);
    if (result && !result.ok) reportError(result.message);
    return result;
  };
  const orderSteps = [
    ["inspector.moveToBack", ArrowDownToLine, 0],
    ["inspector.moveBack", ArrowDown, Math.max(0, currentIndex - 1)],
    ["inspector.moveForward", ArrowUp, Math.min(lastIndex, currentIndex + 1)],
    ["inspector.moveToFront", ArrowUpToLine, lastIndex],
  ] as const;
  const order = (
    <div className="lh-inspector-row lh-inspector-row--choice" role="group" aria-label={t("inspector.heading.order")}>
      <span className="lh-inspector-row-label" aria-hidden="true">{t("inspector.heading.order")}</span>
      <div className="lh-inspector-actions lh-inspector-order" dir="ltr">
        {orderSteps.map(([key, Icon, to]) => (
          <button
            key={key}
            type="button"
            className="lh-inspector-button lh-inspector-button--icon"
            disabled={disabled || to === currentIndex}
            onClick={() => reorder(to)}
            title={t(key)}
          >
            <Icon size={15} aria-hidden="true" />
            <span className="lh-sr-only">{t(key)}</span>
          </button>
        ))}
      </div>
    </div>
  );
  // A side of the instance's own size: the button takes it back, and the hint says what a size that
  // nothing inside follows is for. A locked layer shows neither.
  const ownSides = node.kind === "instance" ? ownSidesOfSelection(document, pageId, [nodeId!], sizeNodes) : null;
  const ownSizeStatic =
    ownSides !== null && source?.layout.kind === "none" &&
    !source.children.some((childId) => template?.nodes.some((child) => child.id.value === childId.value && child.placement));
  // V5-F08: what a double click on a side does, as buttons.
  const fits = Boolean(onFitFill) && node.kind !== "instance" && (node.kind === "text" || node.layout.kind !== "none" || node.children.length > 0);
  const fills = Boolean(onFitFill) && node.parent_id !== null;
  const repeats = Boolean(onRepeat) && !laidOut;
  // Repeat is for every layer a layout does not place; the size buttons for the layers that have a position and a size here.
  const sizeButtons = (isShapely || node.kind === "image" || node.kind === "instance") && (fits || fills);
  const positionAndSize = (
    <InspectorSection id="position" title={t("inspector.geometryGroup")} open>
      {onArrange ? (
        <ArrangeControls
          key={node.id.value}
          revision={document.manifest.revision}
          onArrange={onArrange}
          count={1}
          blocked={laidOut ? t("inspector.placedByLayout") : isAnchored(node) ? t("arrange.pinned") : node.parent_id ? null : t("arrange.needFrame")}
        />
      ) : null}
      <div className="lh-inspector-grid" dir="ltr" data-project-geometry="true">
        {geometryFields(false)}
        {ownSides ? (
          <button
            type="button"
            className="lh-inspector-button lh-surface-quiet lh-inspector-reset-size"
            disabled={disabled}
            title={t(ownSides[0] && ownSides[1] ? "inspector.resetSizeBoth" : ownSides[0] ? "inspector.resetSizeWidth" : "inspector.resetSizeHeight")}
            aria-label={t("inspector.resetSize")}
            onClick={() => {
              if (apply(resetOwnSizeCommand({ sceneNodes: sizeNodes, document, pageId, nodeIds: [nodeId!] }))) reportInfo(t("inspector.resetSizeDone"));
            }}
          >
            {t("inspector.resetSize")}
          </button>
        ) : null}
        <BoundNote document={document} node={node} properties={["width", "height"]} />
        {isShapely || node.kind === "image" || node.kind === "instance"
          ? sizeModes.map(([axis, id, label, Icon]) => {
              const rel = node.size_rel?.[axis === 0 ? "width" : "height"];
              const mainFrame = (() => {
                let current: LayerNode | undefined = parent ?? undefined;
                while (current?.parent_id) current = page?.nodes.find((item) => item.id.value === current!.parent_id!.value) ?? current;
                return current;
              })();
              const contentSize = (of: SizeRelOf) => {
                const basis = of === "parent" ? parent : mainFrame;
                return basis ? percentRoom(document, page, node, basis, of, axis, sizeNodes) : null;
              };
              const percentField = rel ? (
                <div className="lh-size-percent">
                  <div className="lh-inspector-field" data-short="%" title={t("sizeRel.percent")}>
                  <NumberField
                    key={`${nodeId}-size-rel-${id}`}
                    id={`${idPrefix}-size-rel-${id}`}
                    ariaLabel={t("sizeRel.percent")}
                    data={{ "data-testid": `size-rel-${id === "size-mode-x" ? "width" : "height"}` }}
                    className="lh-inspector-input"
                    value={rel.percent}
                    min={0}
                    max={1000}
                    disabled={disabled}
                    onCommit={(value) => { setSizeRelAxis(axis, rel.of, value); return true; }}
                    onInvalid={(reason) => reportError(numberProblem(t, reason, { min: 0, max: 1000 }))}
                    onRevert={() => setStatus(null)}
                  />
                  </div>
                  <p className="lh-inspector-hint">{t("sizeRel.pixels", { pixels: String(Math.round((rel.percent / 100) * (contentSize(rel.of) ?? 0))) })}</p>
                </div>
              ) : null;
              return (
                <div key={id}>
                  <div className="lh-inspector-field" data-short="" title={label}>
                    <Icon size={14} aria-hidden="true" />
                    <label htmlFor={`${idPrefix}-${id}`}>{label}</label>
                    <select
                      id={`${idPrefix}-${id}`}
                      className="lh-inspector-input"
                      value={rel ? rel.of === "parent" ? "percent-parent" : "percent-main" : sizeModeOf(axis)}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        if (value.startsWith("percent-")) {
                          const of: SizeRelOf = value === "percent-parent" ? "parent" : "main_frame";
                          const side = axis === 0 ? "width" : "height";
                          const room = contentSize(of);
                          setSizeRelAxis(axis, of, rel?.of === of ? rel.percent : page ? percentThatKeeps(shownGeometry(page, node, sizeNodes)[side], room) : 50);
                        } else {
                          setSizeModeAxis(axis, value as SizeMode);
                        }
                      }}
                      disabled={disabled}
                    >
                      {(["fixed", "fill", "hug"] as const).map((mode) => {
                        const refusal = mode === sizeModeOf(axis) && !rel ? null : modeRefusal(axis, mode);
                        const name = t(`inspector.sizeMode.${mode}`);
                        return <option key={mode} value={mode} disabled={refusal !== null}>{refusal ? `${name} (${refusal})` : name}</option>;
                      })}
                      <option value="percent-parent" disabled={parent?.size_mode[axis] === "hug"}>
                        {t("sizeRel.percentParent")}{parent?.size_mode[axis] === "hug" ? ` (${t("sizeRel.hugParent")})` : ""}
                      </option>
                      <option value="percent-main" disabled={mainFrame?.size_mode[axis] === "hug"}>
                        {t("sizeRel.percentMain")}{mainFrame?.size_mode[axis] === "hug" ? ` (${t("sizeRel.hugMain")})` : ""}
                      </option>
                    </select>
                  </div>
                  {percentField}
                </div>
              );
            })
          : null}
        {parent?.layout.kind === "row" || parent?.layout.kind === "column" ? (() => {
          const mainAxis = parent.layout.kind === "column" ? 1 : 0;
          const siblings = parent.children.flatMap((childId) => page?.nodes.find((item) => item.id.value === childId.value) ?? []);
          const percents = siblings.flatMap((sibling) => { const rel = sibling.size_rel?.[mainAxis === 0 ? "width" : "height"]; return rel?.of === "parent" ? [rel.percent] : []; });
          if (percents.length < 2) return null;
          const room = percentRoom(document, page, parent, parent, "parent", mainAxis, sizeNodes);
          const used = (percents.reduce((sum, percent) => sum + percent, 0) / 100) * room + (percents.length - 1) * parent.layout.gap;
          return used > room ? <p className="lh-inspector-hint" data-testid="size-rel-overflow">{t("sizeRel.overflow")}</p> : null;
        })() : null}
        {geometryFields(true)}
        {onArrange ? <TurnButtons onArrange={turn} disabled={disabled} /> : null}
      </div>
      {ownSizeStatic ? <p className="lh-inspector-hint">{t("inspector.ownSizeStatic")}</p> : null}
      {laidOut ? <p className="lh-inspector-hint">{t("inspector.placedByLayout")}</p> : null}
      {order}
    </InspectorSection>
  );

  const selectionLine = (
    <p className="lh-inspector-selection lh-sr-only">{t("inspector.selected", { name: node.name, kind: layerKindText(t, node.kind) })}</p>
  );
  // V5-F09: an icon is a drawing, which has no corners to round.
  const hasCorners = (node.kind === "frame" || node.kind === "rect") && !node.surface?.drawing_box && !node.shape;
  // A token gives the corners it is drawn with; a number typed here replaces the token.
  const corners = resolveNodeCorners(document, node, artworkTheme) ?? node.surface?.corners ?? DEFAULT_CORNERS;
  const oneRadius = corners.radii.every((radius) => radius === corners.radii[0]) ? corners.radii[0] : null;
  const commitRadius = (radius: number): boolean => {
    const ok = apply(buildRadiiCommand(document, node, corners, [radius, radius, radius, radius]));
    if (ok && node.token_bindings?.radius) reportInfo(t("inspector.detachedToken"));
    return ok;
  };
  const cornerFields = hasCorners
    ? {
        radius: (
          <div className="lh-inspector-field" data-short="" dir="ltr" title={t("inspector.radius")}>
            <SquareRoundCorner size={14} aria-hidden="true" />
            <NumberField
              key={`${nodeId}-radius`}
              id={`${idPrefix}-radius`}
              className="lh-inspector-input"
              label={t("inspector.radius")}
              value={oneRadius}
              mixedPlaceholder={t("inspector.radiusMixed")}
              min={0}
              max={MAX_COORDINATE}
              {...inputs}
              onCommit={commitRadius}
              onInvalid={(reason) => reportError(numberProblem(t, reason, { min: 0, max: MAX_COORDINATE }))}
            />
          </div>
        ),
        token:
          radiusTokens.length > 0 ? (
            <>
              <div className="lh-inspector-row">
                <label htmlFor={`${idPrefix}-radius-token`}>{t("inspector.radiusToken")}</label>
                <select
                  id={`${idPrefix}-radius-token`}
                  className="lh-inspector-input"
                  value={node.token_bindings?.radius?.value ?? ""}
                  disabled={disabled}
                  onChange={(e) => bindPropertyToken("radius", e.currentTarget.value || null)}
                >
                  <option value="">{t("inspector.noRadius")}</option>
                  {radiusTokens.map((t) => (
                    <option key={t.id.value} value={t.id.value}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              {resolvedRadius !== null && (
                <p className="lh-inspector-hint">{t("inspector.effectiveRadius", { radius: resolvedRadius })}</p>
              )}
            </>
          ) : null,
      }
    : undefined;
  // V5-F09: an icon is one drawing in one color.
  const fillName = node.icon ? t("icons.color") : t("inspector.fill");
  const plainFill = (
    <>
      <div className="lh-surface-row" data-plain-fill="true">
        <label className="lh-sr-only" htmlFor={`${idPrefix}-color`}>{fillName}</label>
        <ColourField
          id={`${idPrefix}-color`}
          name={fillName}
          value={resolvedPaint.kind === "solid" ? resolvedPaint : null}
          disabled={disabled}
          alphaLabel={t("inspector.opacity")}
          onChange={setFill}
          variables={{ offers: () => colorOffers(document, "fill"), onUse: (tokenId) => bindPropertyToken("fill", tokenId) }}
        />
        {node.kind !== "text" && resolvedPaint.kind !== "none" ? (
          <button type="button" className="lh-inspector-button lh-inspector-button--icon lh-surface-tool" title={t("inspector.removeFill")} disabled={disabled} onClick={removeFill}>
            <Minus size={15} aria-hidden="true" />
            <span className="lh-sr-only">{t("inspector.removeFill")}</span>
          </button>
        ) : null}
        {askCopy && resolvedPaint.kind === "solid" ? (
          <button type="button" className="lh-inspector-button lh-inspector-button--icon lh-surface-tool" aria-label={t("copyLook.paint")} title={t("copyLook.paint")} disabled={disabled} onClick={() => askCopy(node.id.value, { kind: "paint" })}>
            <Copy size={15} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {hex === null && resolvedPaint.kind !== "none" && (
        <p className="lh-inspector-hint">{t("inspector.unsupportedFill")}</p>
      )}
      {fillTokens.length > 0 && (
        <>
          <div className="lh-inspector-row">
            <label htmlFor={`${idPrefix}-fill-token`}>{t("inspector.colorToken")}</label>
            <span className="lh-inspector-token-row">
              <select
                id={`${idPrefix}-fill-token`}
                className="lh-inspector-input"
                title={colorTokens.find((token) => token.id.value === fillBindingId)?.name}
                value={fillBindingId}
                disabled={disabled}
                onChange={(e) => bindPropertyToken("fill", e.currentTarget.value || null)}
              >
                <option value="">{t("inspector.localValue")}</option>
                {fillTokens.map((t) => (
                  <option key={t.id.value} value={t.id.value}>
                    {t.name}
                  </option>
                ))}
              </select>
              {fillBindingId && (
                <span className="lh-surface-cell lh-fill-share" data-unit="%">
                  <NumberField
                    key={`${node.id.value}-fill-share`}
                    id={`${idPrefix}-fill-share`}
                    ariaLabel={t("inspector.fillShare")}
                    className="lh-inspector-input lh-surface-number"
                    value={Math.round((node.fill_color_opacity ?? 1) * 100)}
                    disabled={disabled}
                    onCommit={(next) => {
                      if (next < 0 || next > 100) {
                        reportError(t("surface.error.number"));
                        return false;
                      }
                      return apply({ ok: true, batch: { expected_revision: document.manifest.revision, operations: [{ kind: "UpdateNode", id: node.id, patch: { fill_color_opacity: next === 100 ? null : next / 100 } }] } });
                    }}
                    onInvalid={() => reportError(t("surface.error.number"))}
                  />
                </span>
              )}
              {fillBindingId && (
                <button
                  type="button"
                  className="lh-inspector-button lh-inspector-button--icon lh-surface-tool"
                  title={t("inspector.detach")}
                  disabled={disabled}
                  onClick={() => bindPropertyToken("fill", null)}
                >
                  <Unlink size={14} aria-hidden="true" />
                  <span className="lh-sr-only">{t("inspector.detach")}</span>
                </button>
              )}
            </span>
          </div>
          {outsideFill && (
            <p className="lh-library-warning" role="status">
              {t("surface.token.outside", { name: outsideFill })}
            </p>
          )}
          {/* The color itself stands in the field above; a token that takes it from another one says from which. */}
          {fillTokenResolution?.ok && fillTokenResolution.value.alias_trail.length > 1 && (
            <p className="lh-inspector-hint">
              {t("inspector.alias", { alias: fillTokenResolution.value.alias_trail.slice(1).map((id) => colorTokens.find((token) => token.id.value === id.value)?.name ?? id.value).join(" → ") })}
            </p>
          )}
        </>
      )}
    </>
  );
  const statusLine = said ? (
    <p
      // What went well is seen in the field itself; a screen reader hears it.
      className={said.isError ? "lh-inspector-status lh-inspector-status--error" : "lh-sr-only"}
      role={said.isError ? "alert" : "status"}
    >
      {said.text}
    </p>
  ) : null;

  // The layer has the same line at the top of every tab, so its name stays where it is.
  const header = (
    <div className="lh-inspector-layer">
      <NodeKindIcon kind={pictureKind(node)} />
      <label className="lh-sr-only" htmlFor={`${idPrefix}-name`}>{t("inspector.name")}</label>
      <input
        ref={nameInputRef}
        id={`${idPrefix}-name`}
        className="lh-inspector-input"
        value={draftName}
        data-idle={draftName === node.name ? "" : undefined}
        onCompositionStart={() => {
          nameComposingRef.current = true;
        }}
        onCompositionUpdate={() => {
          nameComposingRef.current = true;
        }}
        onCompositionEnd={(event) => {
          nameComposingRef.current = false;
          const next = event.currentTarget.value;
          setDraftName(next);
          commitName(next);
        }}
        onChange={(event) => {
          const next = event.currentTarget.value;
          setDraftName(next);
          if (!nameComposingRef.current && !(event.nativeEvent as InputEvent)?.isComposing) {
            commitName(next);
          }
        }}
        onKeyDown={(event) => {
          if (isImeComposingEvent(event, nameComposingRef)) {
            if (event.key === "Escape") event.stopPropagation();
            return;
          }
          if (event.key === "Backspace" || event.key === "Delete") {
            const target = event.currentTarget;
            const next = graphemeDeletionForKey(
              event.key,
              target.value,
              target.selectionStart,
              target.selectionEnd,
            );
            if (next && next.changed) {
              event.preventDefault();
              setDraftName(next.value);
              commitName(next.value);
              pendingNameSelectionRef.current = { start: next.selectionStart, end: next.selectionEnd };
            }
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            commitName(event.currentTarget.value);
          } else if (event.key === "Escape" && draftName !== committedName) {
            event.preventDefault();
            event.stopPropagation();
            setDraftName(committedName);
            lastCommittedNameRef.current = committedName;
            setStatus(null);
          }
        }}
        onBlur={(event) => {
          if (!nameComposingRef.current) {
            commitName(event.currentTarget.value);
          }
        }}
        disabled={disabled}
        aria-disabled={disabled || undefined}
      />
      <label className="lh-inspector-flag" title={t("inspector.locked")} data-on={node.locked || undefined}>
        <input type="checkbox" checked={node.locked} onChange={() => setBoolean("locked", !node.locked)} disabled={disabled} />
        {node.locked ? <Lock size={15} aria-hidden="true" /> : <LockOpen size={15} aria-hidden="true" />}
        <span className="lh-sr-only">{t("inspector.locked")}</span>
      </label>
      <label className="lh-inspector-flag" title={t("inspector.hidden")} data-on={hiddenNow || undefined}>
        <input type="checkbox" checked={hiddenNow} onChange={() => setBoolean("visible", hiddenNow)} disabled={disabled} />
        {hiddenNow ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
        <span className="lh-sr-only">{t("inspector.hidden")}</span>
      </label>
      <button type="button" className="lh-inspector-button lh-inspector-button--icon lh-inspector-remove" title={t("inspector.removeLayer")} disabled={disabled} onClick={remove}>
        <Trash2 size={15} aria-hidden="true" />
        <span className="lh-sr-only">{t("inspector.removeLayer")}</span>
      </button>
    </div>
  );

  if (tab === "code") return <LayerCode document={document} node={node} header={header} status={statusLine} />;
  if (tab === "prototype") {
    return (
      <div className="lh-inspector" data-selection-id={node.id.value} data-selection-ids={node.id.value}>
        {selectionLine}
        {header}
        <PrototypeInspector document={document} page={page} node={node} disabled={disabled} apply={apply} onArrange={onArrangeByLinks} />
        {statusLine}
      </div>
    );
  }

  // Icons of the alignment follow the axis across the layers.
  const upright = node.layout.kind !== "column";
  const acrossItems: IconChoiceItem<CrossAlignment>[] = [
    { value: "start", label: t("inspector.align.start"), icon: upright ? AlignStartHorizontal : AlignStartVertical },
    { value: "center", label: t("inspector.align.center"), icon: upright ? AlignCenterHorizontal : AlignCenterVertical },
    { value: "end", label: t("inspector.align.end"), icon: upright ? AlignEndHorizontal : AlignEndVertical },
  ];
  const hasSurface = node.kind === "frame" || node.kind === "rect" || node.kind === "ellipse";
  const hasBounds = node.min.some((value) => value > 0) || node.max.some((value) => value < NO_LIMIT);
  // What few layers have shares one part, that says what the layer has of it.
  const rare: Array<[boolean, MessageKey]> = [
    [Boolean(shownSurface(node).blur), "surface.blur"],
    [(shownSurface(node).blend?.mode ?? "normal") !== "normal" || shownSurface(node).blend?.isolated === true, "surface.blend"],
    [hasBounds, "inspector.boundsGroup"],
    [(node.layout_grids ?? []).length > 0, "inspector.gridsGroup"],
    [Boolean(node.baseline_grid), "inspector.baselineGroup"],
  ];
  return (
    <div className="lh-inspector" data-selection-id={node.id.value} data-selection-ids={node.id.value}>
      {selectionLine}
      {header}
      {statusLine}
      {ranges}
      <ComponentSourceSection nodeId={nodeId} />
      <VariantLayersSection selection={selection} disabled={disabled} />
      <ComponentPropertiesSection nodeId={nodeId} disabled={disabled} />
      <InstanceMayChangeSection nodeId={nodeId} disabled={disabled} />
      <SlotSourceSection nodeIds={selection} disabled={disabled} />
      {isText ? (
        <InspectorSection id="text" title={t("inspector.heading.text")} open>
          <ProjectFontNotice node={node} diagnostics={rendererDiagnostics} />
          <TextParagraphFields
            sceneNodes={sizeNodes}
            key={`${nodeId}-paragraph`}
            document={document}
            pageId={pageId}
            nodes={[node]}
            disabled={disabled}
            apply={apply}
            onError={reportError}
            sizeField={
              <div className="lh-inspector-field" data-short="" title={t("inspector.fontSize")}>
                <ALargeSmall size={15} aria-hidden="true" />
                <NumberField
                  key={`${nodeId}-text-size`}
                  id={`${idPrefix}-text-size`}
                  label={t("inspector.fontSize")}
                  value={resolvedTypo?.font_size ?? committedFontSize}
                  readOnly={resolvedTypo != null && widthText === null}
                  min={1}
                  max={MAX_COORDINATE}
                  step={1}
                  disabled={disabled}
                  onCommit={commitFontSize}
                  onInvalid={() => reportError(t("inspector.error.fontSize"))}
                  onRevert={() => setStatus(null)}
                />
              </div>
            }
          />
          <div className="lh-inspector-field">
            <label className="lh-sr-only" htmlFor={`${idPrefix}-text-content`}>{t("inspector.textContent")}</label>
            <textarea
              ref={textareaRef}
              id={`${idPrefix}-text-content`}
              className="lh-inspector-textarea"
              rows={3}
              value={draftText}
              placeholder={t("inspector.textPlaceholder")}
              onCompositionStart={() => {
                textComposingRef.current = true;
                setTextComposing(true);
              }}
              onCompositionUpdate={() => {
                textComposingRef.current = true;
              }}
              onCompositionEnd={(event) => {
                textComposingRef.current = false;
                setTextComposing(false);
                const next = event.currentTarget.value;
                setDraftText(next);
                if (globalThis.document?.activeElement !== event.currentTarget) {
                  commitTextCharacters(next);
                }
              }}
              onChange={(event) => {
                setDraftText(event.currentTarget.value);
              }}
              onKeyDown={(event) => {
                if (isImeComposingEvent(event, textComposingRef)) {
                  if (event.key === "Escape") event.stopPropagation();
                  return;
                }
                if (event.key === "Backspace" || event.key === "Delete") {
                  const target = event.currentTarget;
                  const next = graphemeDeletionForKey(
                    event.key,
                    target.value,
                    target.selectionStart,
                    target.selectionEnd,
                  );
                  if (next && next.changed) {
                    event.preventDefault();
                    setDraftText(next.value);
                    pendingTextSelectionRef.current = { start: next.selectionStart, end: next.selectionEnd };
                  }
                  return;
                }
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  commitTextCharacters(event.currentTarget.value);
                } else if (event.key === "Escape" && draftText !== committedCharacters) {
                  event.preventDefault();
                  event.stopPropagation();
                  setDraftText(committedCharacters);
                  lastCommittedTextRef.current = committedCharacters;
                  setStatus(null);
                }
              }}
              onBlur={(event) => {
                if (!textComposingRef.current) {
                  commitTextCharacters(event.currentTarget.value);
                }
              }}
              disabled={disabled}
              aria-disabled={disabled || undefined}
            />
            {textDirty || draftText !== committedCharacters ? <div className="lh-inspector-text-actions">
              <button
                type="button"
                className="lh-inspector-button"
                disabled={disabled || textComposing || !textDirty}
                onClick={() => commitTextCharacters(draftText)}
              >
                {t("inspector.applyText")}
              </button>
              <button
                type="button"
                className="lh-inspector-button"
                disabled={disabled || textComposing || draftText === committedCharacters}
                onClick={() => {
                  setDraftText(committedCharacters);
                  lastCommittedTextRef.current = committedCharacters;
                  setStatus(null);
                }}
              >
                {t("inspector.undo")}
              </button>
            </div> : null}
            <BoundNote document={document} node={node} properties={["characters"]} />
          </div>
          {node.text == null ? (
            <p className="lh-inspector-hint">
              {t("inspector.noTextHint")}
            </p>
          ) : null}
          {!drawnFace(node.text, resolvedTypo, document.fonts) ? (
            <div className="lh-inspector-text-actions">
              <p className="lh-inspector-status lh-inspector-status--error" role="alert">
                {t("inspector.unsupportedFontAlert", { fontId: committedFontId })}
              </p>
              <button
                type="button"
                className="lh-inspector-button"
                disabled={disabled}
                onClick={() => {
                  const ok = apply(
                    updateNodeCommand({
                      document,
                      pageId,
                      id: nodeId,
                      patch: { text: buildTextBody(committedCharacters, committedFontSize, PINNED_FONT_ID) },
                    }),
                  );
                  if (ok) setStatus(null);
                }}
              >
                {t("inspector.useFont", { font: "Inter" })}
              </button>
            </div>
          ) : null}
          {typoTokens.length > 0 && (
            <>
              <div className="lh-inspector-row">
              <label htmlFor={`${idPrefix}-typo-token`}>{t("inspector.typoToken")}</label>
              <select
                id={`${idPrefix}-typo-token`}
                className="lh-inspector-input"
                value={node.token_bindings?.typography?.value ?? ""}
                disabled={disabled}
                onChange={(e) => bindPropertyToken("typography", e.currentTarget.value || null)}
              >
                <option value="">{t("inspector.customTextStyle")}</option>
                {typoTokens.map((t) => (
                  <option key={t.id.value} value={t.id.value}>
                    {t.name}
                  </option>
                ))}
              </select>
              </div>
              {resolvedTypo && (
                <p className="lh-inspector-hint">
                  {t("inspector.tokenStyle", {
                    family: styleFamilyName(resolvedTypo.font_family, document.fonts),
                    size: resolvedTypo.font_size,
                    lineHeight: resolvedTypo.line_height,
                    weight: resolvedTypo.font_weight,
                  })}
                </p>
              )}
            </>
          )}
          {(() => {
            const stored = storedDocumentOf(document);
            const storedNode = [...stored.manifest.pages, ...stored.components].flatMap((holder) => holder.nodes).find((item) => item.id.value === nodeId);
            const storedPage = stored.manifest.pages.find((item) => item.id.value === pageId);
            return storedNode && storedPage ? (
              <TextStyleResetSection
                document={stored}
                node={storedNode}
                pageNodes={storedPage.nodes}
                disabled={disabled}
                apply={(batch, message) => {
                  const ok = apply({ ok: true, batch });
                  if (ok) reportInfo(message);
                  return ok;
                }}
              />
            ) : null;
          })()}
        </InspectorSection>
      ) : null}
      {node.kind === "instance" ? (
        <ComponentInstanceInspector
          document={document}
          pageId={pageId}
          node={node}
          disabled={disabled}
          onCommand={onCommand}
          onPreview={onPreview}
          onError={reportError}
          onInfo={reportInfo}
          assets={assets}
          {...(onReplaceInstancePicture ? { onReplaceInstancePicture } : {})}
          onSelectInstances={onSelectInstances}
        />
      ) : null}
      {isShapely || node.kind === "image" || node.kind === "instance" ? (
        positionAndSize
      ) : (
        <>
          <p className="lh-inspector-hint">{t("inspector.unsupportedLayer")}</p>
          {order}
        </>
      )}
      <LayoutItemInspector document={document} nodes={[node]} disabled={disabled} apply={apply} onInvalid={reportError} onInfo={reportInfo} />
      <SelectionValuesSection document={document} pageId={pageId} selection={selection} sceneNodes={sizeNodes} onCommand={onCommand} onPreview={onPreview} onStatus={onStatus} onSelectionChange={onSelectionChange} />
      <IconSection document={document} nodes={[node]} disabled={disabled} apply={(batch) => apply({ ok: true, batch })} onError={reportError} onInfo={reportInfo} withColor={false} />
      {hasShapeSection(node) ? (
        <ShapeSection document={document} node={node} size={shown} editsRange={editsRange} disabled={disabled} apply={(batch) => apply({ ok: true, batch })} onError={reportError} />
      ) : null}
      <InspectorSection id="appearance" title={t("inspector.heading.appearance")} open>
        <OpacityField document={document} pageId={pageId} sceneNodes={sizeNodes} nodes={[node]} disabled={disabled} apply={apply} onError={reportError} />
        {node.kind === "frame" ? <ClipContentField document={document} frames={[node]} disabled={disabled} apply={apply} /> : null}
      </InspectorSection>
      {isShapely && (node.kind === "frame" || node.kind === "group" || node.layout.kind !== "none") ? (
        <InspectorSection
          id="layout"
          title={t("inspector.autoLayout")}
          open
        >
          <div
            ref={layoutKindRef}
            style={{ display: "contents" }}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !pendingGrid) return;
              event.preventDefault();
              event.stopPropagation();
              closeGridQuestion();
            }}
          >
            <IconChoice
              label={t("inspector.layoutKind")}
              value={node.layout.kind}
              disabled={disabled}
              onChange={setLayoutKind}
              items={[
                { value: "none", label: t("inspector.layout.none"), icon: SquareDashed },
                { value: "row", label: t("inspector.layout.row"), icon: ArrowRight },
                { value: "column", label: t("inspector.layout.column"), icon: ArrowDown },
                { value: "wrap", label: t("inspector.layout.wrap"), icon: WrapText },
                { value: "grid", label: t("inspector.layout.grid"), icon: LayoutGrid },
              ]}
            />
            {/* Under the kinds, so the button that asked stays under the pointer. */}
            {pendingGrid ? (
              <p className="lh-inspector-hint" role="alert" data-testid="layout-kind-grid-warning">
                {node.layout.kind !== "grid" && node.layout.kind !== "none" && node.layout.gap < 0 ? t("inspector.gridGapWarning", { gap: String(node.layout.gap) }) : ""}
                {node.layout.kind === "wrap" && node.layout.row_gap < 0 ? t("inspector.gridRowGapWarning", { gap: String(node.layout.row_gap) }) : ""}
                <button type="button" className="lh-inspector-button" data-testid="layout-kind-grid-confirm" onClick={() => { const next = pendingGrid; closeGridQuestion(); commitLayout(next); }}>{t("inspector.layout.grid")}</button>
                <button type="button" className="lh-inspector-button" data-testid="layout-kind-grid-cancel" autoFocus onClick={closeGridQuestion}>{t("sections.cancel")}</button>
              </p>
            ) : null}
          </div>
          {node.layout.kind !== "none" && (
            <>
              {node.layout.kind === "grid" ? (
              <IconChoice
                label={t("inspector.align")}
                value={node.layout.align}
                disabled={disabled}
                onChange={setLayoutAlign}
                items={[...acrossItems, { value: "justify", label: t("inspector.align.justify"), icon: StretchVertical }]}
              />
              ) : (
              <>
              <IconChoice
                label={t("inspector.distribute")}
                value={layoutAxes(node.layout).main}
                disabled={disabled}
                onChange={(main) => setLayoutAxis({ main })}
                items={[
                  { value: "start", label: t("inspector.align.start"), icon: upright ? AlignHorizontalJustifyStart : AlignVerticalJustifyStart },
                  { value: "center", label: t("inspector.align.center"), icon: upright ? AlignHorizontalJustifyCenter : AlignVerticalJustifyCenter },
                  { value: "end", label: t("inspector.align.end"), icon: upright ? AlignHorizontalJustifyEnd : AlignVerticalJustifyEnd },
                  { value: "between", label: t("inspector.distribute.between"), icon: upright ? AlignHorizontalSpaceBetween : AlignVerticalSpaceBetween },
                  { value: "around", label: t("inspector.distribute.around"), icon: upright ? AlignHorizontalSpaceAround : AlignVerticalSpaceAround },
                  { value: "evenly", label: t("inspector.distribute.evenly"), icon: upright ? AlignHorizontalSpaceBetween : AlignVerticalSpaceBetween },
                ]}
              />
              <IconChoice
                label={t("inspector.align")}
                value={(node.layout.kind === "row" || node.layout.kind === "wrap") && node.layout.baseline === true ? "baseline" : layoutAxes(node.layout).cross}
                disabled={disabled}
                onChange={(cross) => {
                  if (cross === "baseline") {
                    if (node.layout.kind === "row" || node.layout.kind === "wrap") commitLayout({ ...node.layout, baseline: true });
                    return;
                  }
                  setLayoutAxis({ cross: cross as CrossAlignment });
                }}
                items={[...acrossItems, ...((node.layout.kind === "row" || node.layout.kind === "wrap") ? [{ value: "baseline", label: t("inspector.baseline"), icon: AlignVerticalJustifyStart }] : [])]}
              />
              {node.layout.kind === "wrap" ? (
                <IconChoice
                  label={t("inspector.rows")}
                  value={node.layout.align_content ?? "start"}
                  disabled={disabled || node.size_mode[1] === "hug"}
                  onChange={setLayoutAlignContent}
                  items={[
                    { value: "start", label: t("inspector.align.start"), icon: AlignVerticalJustifyStart },
                    { value: "center", label: t("inspector.align.center"), icon: AlignVerticalJustifyCenter },
                    { value: "end", label: t("inspector.align.end"), icon: AlignVerticalJustifyEnd },
                    { value: "between", label: t("inspector.distribute.between"), icon: AlignVerticalSpaceBetween },
                    { value: "around", label: t("inspector.distribute.around"), icon: AlignVerticalSpaceAround },
                    { value: "evenly", label: t("inspector.distribute.evenly"), icon: AlignVerticalSpaceBetween },
                  ]}
                />
              ) : null}
              </>
              )}
              {node.layout.kind === "grid" && (() => {
                const layers = childrenOf(document, node);
                const rows = trackList(node.layout, "row", layers);
                return (
                  <>
                    <div className="lh-inspector-grid">
                      <div className="lh-inspector-field lh-inspector-field--icon-label">
                        <label htmlFor={`${idPrefix}-layout-columns`}>
                          <Columns3 size={14} aria-hidden="true" />
                          {t("inspector.columns")}
                        </label>
                        <NumberField
                          key={`${nodeId}-layout-columns`}
                          id={`${idPrefix}-layout-columns`}
                          ariaLabel={t("inspector.columns")}
                          min={1}
                          max={MAX_GRID_COLUMNS}
                          integer
                          value={node.layout.columns}
                          onCommit={(value) => setLayoutColumns(value)}
                          onInvalid={() => reportError(t("inspector.error.columns", { max: MAX_GRID_COLUMNS }))}
                          onRevert={() => setStatus(null)}
                          disabled={disabled}
                        />
                      </div>
                      <div className="lh-inspector-field lh-inspector-field--icon-label">
                        <label htmlFor={`${idPrefix}-layout-rows`}>
                          <Rows3 size={14} aria-hidden="true" />
                          {t("gridTracks.rowCount")}
                        </label>
                        <NumberField
                          key={`${nodeId}-layout-rows`}
                          id={`${idPrefix}-layout-rows`}
                          ariaLabel={t("gridTracks.rowCountName")}
                          min={0}
                          max={MAX_GRID_ROWS}
                          integer
                          value={rows.length}
                          onCommit={(value) => setLayoutRows(value)}
                          onInvalid={() => reportError(t("gridTracks.invalidRows", { max: trackLimit("row") }))}
                          onRevert={() => setStatus(null)}
                          disabled={disabled}
                        />
                      </div>
                    </div>
                    <GridTracksInspector document={document} node={node} disabled={disabled} apply={apply} onInfo={reportInfo} onInvalid={reportError} />
                  </>
                );
              })()}
              <div className="lh-inspector-row lh-inspector-row--choice lh-inspector-row--parts">
                <span className="lh-inspector-row-label" aria-hidden="true">{t("inspector.gap")}</span>
                <div className="lh-inspector-grid">
              <div className="lh-inspector-field" data-short="" title={t("inspector.gap")}>
                {node.layout.kind === "column" ? <MoveVertical size={14} aria-hidden="true" /> : <MoveHorizontal size={14} aria-hidden="true" />}
                <div className="lh-sign-field">
                <SpacingNumberField
                  key={`${nodeId}-layout-gap`}
                  pageId={pageId}
                  nodeId={nodeId!}
                  of={(layout) => layout.gap}
                  id={`${idPrefix}-layout-gap`}
                  label={t("inspector.gap")}
                  min={node.layout.kind === "grid" || node.token_bindings?.gap ? 0 : -1000}
                  max={MAX_COORDINATE}
                  value={drawnLayout()!.gap}
                  onCommit={(value) => setLayoutGap(value)}
                  onInvalid={() => reportError(t("inspector.error.gapRange", { min: node.layout.kind === "grid" || node.token_bindings?.gap ? 0 : -1000, max: MAX_COORDINATE }))}
                  onRevert={() => setStatus(null)}
                  disabled={disabled}
                />
                {node.layout.kind !== "grid" && !node.token_bindings?.gap ? <SignToggle value={drawnLayout()!.gap} disabled={disabled} ariaLabel={t("inspector.changeSign", { name: t("inspector.gap") })} testId="layout-gap-sign" onToggle={(value) => setLayoutGap(value)} /> : null}
                </div>
              </div>
              {(node.layout.kind === "wrap" || node.layout.kind === "grid") && (
              <div className="lh-inspector-field" data-short="" title={t("inspector.rowGap")}>
                <MoveVertical size={14} aria-hidden="true" />
                <div className="lh-sign-field">
                <SpacingNumberField
                  key={`${nodeId}-layout-row-gap`}
                  pageId={pageId}
                  nodeId={nodeId!}
                  of={(layout) => ("row_gap" in layout ? layout.row_gap : 0)}
                  id={`${idPrefix}-layout-row-gap`}
                  label={t("inspector.rowGap")}
                  min={node.layout.kind === "grid" ? 0 : -1000}
                  max={MAX_COORDINATE}
                  value={node.layout.row_gap}
                  onCommit={(value) => setLayoutRowGap(value)}
                  onInvalid={() => reportError(t("inspector.error.gapRange", { min: node.layout.kind === "grid" ? 0 : -1000, max: MAX_COORDINATE }))}
                  onRevert={() => setStatus(null)}
                  disabled={disabled}
                />
                {node.layout.kind !== "grid" ? <SignToggle value={node.layout.row_gap} disabled={disabled} ariaLabel={t("inspector.changeSign", { name: t("inspector.rowGap") })} testId="layout-row-gap-sign" onToggle={(value) => setLayoutRowGap(value)} /> : null}
                </div>
              </div>
              )}
                </div>
              </div>
              <div className="lh-inspector-row lh-inspector-row--choice lh-inspector-row--parts">
                <span className="lh-inspector-row-label" aria-hidden="true">{t("inspector.padding")}</span>
                <div className="lh-inspector-grid">
                {([
                  ["top", "inspector.padTop", "↑"],
                  ["right", "inspector.padRight", "→"],
                  ["bottom", "inspector.padBottom", "↓"],
                  ["left", "inspector.padLeft", "←"],
                ] as const).map(([side, labelKey, short]) => (
                  <div className="lh-inspector-field" data-short={short} title={t(labelKey)} key={side}>
                    <SpacingNumberField
                      key={`${nodeId}-pad-${side}`}
                      pageId={pageId}
                      nodeId={nodeId!}
                      of={(layout) => layout.padding[side]}
                      id={`${idPrefix}-pad-${side}`}
                      label={t(labelKey)}
                      min={0}
                      max={MAX_COORDINATE}
                      value={drawnLayout()!.padding[side]}
                      onCommit={(value) => setLayoutPadding(side, value)}
                      onInvalid={() => reportError(t("inspector.error.padding"))}
                      onRevert={() => setStatus(null)}
                      disabled={disabled}
                    />
                  </div>
                ))}
                </div>
              </div>
              {node.layout.kind !== "grid" ? (
                <div className="lh-inspector-field lh-inspector-toggle">
                  <label>
                    <input type="checkbox" data-testid="layout-reverse" checked={node.layout.reverse === true} disabled={disabled} onChange={(event) => setLayoutReverse(event.currentTarget.checked)} />
                    {t("inspector.reverse")}
                  </label>
                </div>
              ) : null}
              <div className="lh-inspector-field lh-inspector-toggle">
                <label>
                  <input type="checkbox" data-testid="layout-stacking" checked={node.layout.stacking === "first_on_top"} disabled={disabled} onChange={(event) => setLayoutStacking(event.currentTarget.checked)} />
                  {t("inspector.firstOnTop")}
                </label>
              </div>
              <div className="lh-inspector-field lh-inspector-toggle">
                <label>
                  <input type="checkbox" data-testid="layout-strokes" checked={node.layout.strokes_take_space === true} disabled={disabled} onChange={(event) => setLayoutStrokes(event.currentTarget.checked)} />
                  {t("inspector.strokesTakeSpace")}
                </label>
              </div>
            </>
          )}
          {node.layout.kind !== "none" && (spacingTokens.length > 0 || paddingTokens.length > 0) && (
            <>
              <div className="lh-inspector-row">
              <label htmlFor={`${idPrefix}-gap-token`}>{t("inspector.gapToken")}</label>
              <select
                id={`${idPrefix}-gap-token`}
                className="lh-inspector-input"
                value={node.token_bindings?.gap?.value ?? ""}
                disabled={disabled}
                onChange={(e) => bindPropertyToken("gap", e.currentTarget.value || null)}
              >
                <option value="">{t("inspector.localGap", { gap: node.layout.gap })}</option>
                {spacingTokens.map((t) => (
                  <option key={t.id.value} value={t.id.value}>
                    {t.name}
                  </option>
                ))}
              </select>
              </div>
              <div className="lh-inspector-row">
              <label htmlFor={`${idPrefix}-pad-token`}>{t("inspector.padToken")}</label>
              <select
                id={`${idPrefix}-pad-token`}
                className="lh-inspector-input"
                value={node.token_bindings?.padding?.value ?? ""}
                disabled={disabled}
                onChange={(e) => bindPropertyToken("padding", e.currentTarget.value || null)}
              >
                <option value="">{t("inspector.localPadding")}</option>
                {paddingTokens.map((t) => (
                  <option key={t.id.value} value={t.id.value}>
                    {t.name}
                  </option>
                ))}
              </select>
              </div>
              {resolvedLayout && resolvedLayout.kind !== "none" && (
                <p className="lh-inspector-hint">
                  {t("inspector.effectiveLayout", { gap: resolvedLayout.gap })}
                  {resolvedLayout.kind === "wrap" || resolvedLayout.kind === "grid"
                    ? t("inspector.effectiveRowGap", { rowGap: resolvedLayout.row_gap })
                    : ""}
                  {resolvedLayout.kind === "grid"
                    ? t("inspector.effectiveColumns", { columns: resolvedLayout.columns })
                    : ""}
                  {t("inspector.effectivePadding", { top: resolvedLayout.padding.top })}
                </p>
              )}
            </>
          )}
        </InspectorSection>
      ) : null}
      {isShapely ? (
        <>
          {layoutDiagnostics.length > 0 && (
            <ul className="lh-inspector-diagnostics" aria-label={t("inspector.diagnosticsAria")}>
              {layoutDiagnostics.map((diag, idx) => (
                <li
                  key={`${diag.code}-${idx}`}
                  className="lh-inspector-status lh-inspector-status--error"
                  role="status"
                  data-diagnostic={diag.code}
                >
                  {layoutDiagnosticText(diag, locale)}
                </li>
              ))}
            </ul>
          )}
          {(hasSurface || isText) && (
            <SurfaceInspector
              document={document}
              node={node}
              disabled={disabled}
              assets={assets}
              assetBytes={assetBytes}
              apply={apply}
              onError={reportError}
              corner={cornerFields}
              base={{ colour: resolvedPaint.kind === "solid" ? { r: resolvedPaint.r, g: resolvedPaint.g, b: resolvedPaint.b, a: resolvedPaint.a } : null, field: plainFill }}
            />
          )}
        </>
      ) : null}
      {/* Saved styles set the paint, so they stand after Fill and Opacity, not above them. */}
      <StyleFields
        document={document}
        stored={storedDocumentOf(document)}
        nodes={[node]}
        disabled={disabled}
        idPrefix={idPrefix}
        apply={(operations, message) => {
          const ok = apply({ ok: true, batch: { expected_revision: document.manifest.revision, operations } });
          if (ok) reportInfo(message);
          return ok;
        }}
      />
      {!node.surface?.drawing_box && ((node.surface?.curves?.length ?? 0) > 0 || node.surface?.network) && (
        <VectorInspector
          document={document}
          node={node}
          disabled={disabled}
          apply={apply}
          onError={reportError}
        />
      )}
      {node.kind === "image" && (
        <SurfaceInspector document={document} node={node} disabled={disabled} assets={assets} assetBytes={assetBytes} apply={apply} onError={reportError} />
      )}
      {node.kind === "image" || node.kind === "group" || node.kind === "instance" ? (
        <SurfaceInspector part="rare" document={document} node={node} disabled={disabled} apply={apply} onError={reportError} />
      ) : null}
      {node.kind === "image" && (
        <ImageAdjustInspector
          document={document}
          node={node}
          disabled={disabled}
          apply={apply}
          onError={reportError}
          {...(node.asset_ref && assets?.find((asset) => asset.sha256 === node.asset_ref)
            ? { assetUrl: assets.find((asset) => asset.sha256 === node.asset_ref)!.url }
            : {})}
          {...(decodeAssetPixels ? { decodePixels: decodeAssetPixels } : {})}
          {...(onReplacePicture ? { onReplace: (file: File) => onReplacePicture(node.id.value, file) } : {})}
          moving={node.asset_ref && assetBytes?.[node.asset_ref] ? (
            <GifInspector
              document={document}
              hash={node.asset_ref}
              bytes={assetBytes[node.asset_ref]}
              playing={(document.animated_pictures ?? []).includes(node.asset_ref)}
              disabled={disabled}
              onToggle={(playing) =>
                apply({ ok: true, batch: { expected_revision: document.manifest.revision, operations: [playing ? { kind: "SetAnimatedPictures" as const, add: [node.asset_ref!] } : { kind: "SetAnimatedPictures" as const, remove: [node.asset_ref!] }] } })
              }
            />
          ) : null}
        />
      )}
      {isText && (
        <TextCompositionInspector
          document={document}
          node={node}
          disabled={disabled}
          apply={apply}
          diagnostics={rendererDiagnostics}
        />
      )}
      {/* Below the fields used most, and folded: they are on the first screen without scrolling. */}
      {sizeButtons || repeats ? (
        <InspectorSection id="repeat" title={t(!sizeButtons ? "repeat.heading" : repeats ? "fitFill.headingRepeat" : "fitFill.heading")} open={false}>
          {sizeButtons ? (
            <div className="lh-inspector-fit">
              {fits ? <Button variant="ghost" size="compact" disabled={disabled} onClick={() => onFitFill!("fit")}>{t("fitFill.fitContent")}</Button> : null}
              {fills ? <Button variant="ghost" size="compact" disabled={disabled} onClick={() => onFitFill!("fill")}>{t("fitFill.fillParent")}</Button> : null}
            </div>
          ) : null}
          {repeats ? <RepeatFields key={node.id.value} onRepeat={onRepeat!} disabled={disabled} /> : null}
        </InspectorSection>
      ) : null}
      <GridCellInspector document={document} node={node} disabled={disabled} apply={apply} onInfo={reportInfo} onInvalid={reportError} />
      <PlacementInspector document={document} node={node} disabled={disabled} apply={apply} onInvalid={reportError} projectedNodes={projectedNodes} />
      <ModeFields document={document} page={page} node={node} disabled={disabled} idPrefix={idPrefix} apply={apply} />
      <VariableFields
        document={document}
        nodes={[node]}
        without={["fill", "typography", "gap", "padding", "radius"]}
        disabled={disabled}
        idPrefix={idPrefix}
        onBind={bindField}
      />
      {/* What a layer is in the exported code and what a screen reader hears stand after its paint, before More. */}
      <ElementField key={`${nodeId}-element`} document={document} node={node} disabled={disabled} apply={apply} />
      <ReadingField key={`${nodeId}-reading`} document={document} node={node} disabled={disabled} apply={apply} />
      {/* A layer's link to the site, for one chosen layer. Several chosen layers show no Link section. */}
      <InspectorSection id="link" title={t("link.title")} open={Boolean(node.link)}>
        <LinkField
          key={`${nodeId}-link`}
          document={document}
          value={node.link ?? undefined}
          disabled={disabled}
          nodeId={node.id.value}
          onCommit={(value) =>
            apply({ ok: true, batch: { expected_revision: document.manifest.revision, operations: [{ kind: "UpdateNode", id: node.id, patch: { link: value ?? null } }] } })
          }
        />
      </InspectorSection>
      {node.kind === "frame" ? (
        <>
          <HiddenHelps />
          <GuideSection owner={node.id.value} document={document} page={page} apply={apply} chosen={guide ?? null} onChoose={onGuideChange ?? (() => {})} scene={projectedNodes} disabled={disabled} />
        </>
      ) : null}
      {isShapely ? (
        <InspectorSection id="more" title={t("inspector.more")} open={rare.some(([on]) => on)} note={rare.flatMap(([on, name]) => (on ? [t(name)] : [])).join(", ")}>
          {hasSurface || isText ? <SurfaceInspector part="rare" document={document} node={node} disabled={disabled} apply={apply} onError={reportError} /> : null}
          <InspectorSection id="bounds" title={t("inspector.boundsGroup")} open={hasBounds}>
            <div className="lh-inspector-grid">
              <div className="lh-inspector-field">
                <NumberField
                  key={`${nodeId}-min-w`}
                  id={`${idPrefix}-min-w`}
                  label={t("inspector.minW")}
                  value={node.min[0]}
                  min={0}
                  max={MAX_COORDINATE}
                  disabled={disabled}
                  onCommit={(value) => setBoundValue("min", 0, value)}
                  onInvalid={() => reportError(t("inspector.error.bounds"))}
                  onRevert={() => setStatus(null)}
                />
              </div>
              <div className="lh-inspector-field">
                <NumberField
                  key={`${nodeId}-max-w`}
                  id={`${idPrefix}-max-w`}
                  label={t("inspector.maxW")}
                  value={node.max[0]}
                  min={0}
                  max={MAX_COORDINATE}
                  disabled={disabled}
                  onCommit={(value) => setBoundValue("max", 0, value)}
                  onInvalid={() => reportError(t("inspector.error.bounds"))}
                  onRevert={() => setStatus(null)}
                />
              </div>
              <div className="lh-inspector-field">
                <NumberField
                  key={`${nodeId}-min-h`}
                  id={`${idPrefix}-min-h`}
                  label={t("inspector.minH")}
                  value={node.min[1]}
                  min={0}
                  max={MAX_COORDINATE}
                  disabled={disabled}
                  onCommit={(value) => setBoundValue("min", 1, value)}
                  onInvalid={() => reportError(t("inspector.error.bounds"))}
                  onRevert={() => setStatus(null)}
                />
              </div>
              <div className="lh-inspector-field">
                <NumberField
                  key={`${nodeId}-max-h`}
                  id={`${idPrefix}-max-h`}
                  label={t("inspector.maxH")}
                  value={node.max[1]}
                  min={0}
                  max={MAX_COORDINATE}
                  disabled={disabled}
                  onCommit={(value) => setBoundValue("max", 1, value)}
                  onInvalid={() => reportError(t("inspector.error.bounds"))}
                  onRevert={() => setStatus(null)}
                />
              </div>
            </div>
          </InspectorSection>
          {node.kind === "frame" ? (
            <>
              <InspectorSection
                id="grids"
                title={t("inspector.gridsGroup")}
                open={(node.layout_grids ?? []).length > 0}
                note={(node.layout_grids ?? []).length || undefined}
              >
                <section className="lh-inspector-grids" aria-label={t("inspector.gridsAria")}>
                  <p className="lh-inspector-hint">{t("inspector.guidesOnly")}</p>
                  {(node.layout_grids ?? []).map((grid, idx) => {
                    const save = (next: FrameLayoutGrid[]) =>
                      apply(updateNodeCommand({ document, pageId, id: nodeId!, patch: { layout_grids: next } }));
                    return (
                      <GridCard
                        key={grid.id.value}
                        grid={grid}
                        index={idx + 1}
                        frame={node.geometry}
                        disabled={disabled}
                        onChange={(next) => save((node.layout_grids ?? []).map((item) => (item.id.value === grid.id.value ? next : item)))}
                        onRemove={() => save((node.layout_grids ?? []).filter((item) => item.id.value !== grid.id.value))}
                      />
                    );
                  })}
                  <div className="lh-inspector-field">
                    <label htmlFor={`${idPrefix}-grid-kind`}>{t("inspector.grid.newKind")}</label>
                    <select
                      id={`${idPrefix}-grid-kind`}
                      className="lh-inspector-input"
                      value={gridDraft.kind}
                      disabled={disabled}
                      onChange={(event) => {
                        const kind = event.currentTarget.value as GridKind;
                        // Each kind starts from its own usual numbers.
                        setGridDraft((prev) => ({ ...prev, ...NEW_GRID[kind], kind, error: null }));
                      }}
                    >
                      {GRID_KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {t(`inspector.grid.kind.${kind}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {gridDraft.kind === "square" ? (
                    <div className="lh-inspector-field">
                      <label htmlFor={`${idPrefix}-grid-size`}>{t("inspector.grid.size")}</label>
                      <LocaleNumberInput
                        id={`${idPrefix}-grid-size`}
                        className="lh-inspector-input"
                        value={gridDraft.size}
                        onChange={(val) => setGridDraft((prev) => ({ ...prev, size: val, error: null }))}
                        disabled={disabled}
                      />
                    </div>
                  ) : (
                  <div className="lh-inspector-grid">
                    <div className="lh-inspector-field">
                      <label htmlFor={`${idPrefix}-grid-cols`}>{t(gridDraft.kind === "rows" ? "inspector.grid.rowCount" : "inspector.gridCount")}</label>
                      <LocaleNumberInput
                        id={`${idPrefix}-grid-cols`}
                        className="lh-inspector-input"
                        value={gridDraft.count}
                        onChange={(val) => setGridDraft((prev) => ({ ...prev, count: val, error: null }))}
                        disabled={disabled}
                      />
                    </div>
                    <div className="lh-inspector-field">
                      <label htmlFor={`${idPrefix}-grid-margin`}>{t("inspector.gridMargin")}</label>
                      <LocaleNumberInput
                        id={`${idPrefix}-grid-margin`}
                        className="lh-inspector-input"
                        value={gridDraft.margin}
                        onChange={(val) => setGridDraft((prev) => ({ ...prev, margin: val, error: null }))}
                        disabled={disabled}
                      />
                    </div>
                    <div className="lh-inspector-field">
                      <label htmlFor={`${idPrefix}-grid-gutter`}>{t(gridDraft.kind === "rows" ? "inspector.grid.rowGutter" : "inspector.gridGutter")}</label>
                      <LocaleNumberInput
                        id={`${idPrefix}-grid-gutter`}
                        className="lh-inspector-input"
                        value={gridDraft.gutter}
                        onChange={(val) => setGridDraft((prev) => ({ ...prev, gutter: val, error: null }))}
                        disabled={disabled}
                      />
                    </div>
                    <div className="lh-inspector-field">
                      <h3 className="lh-inspector-group-label lh-inspector-heading">{t(gridDraft.kind === "rows" ? "inspector.grid.rowPreview" : "inspector.gridPreview")}</h3>
                      <p className="lh-inspector-hint" data-testid="layout-grid-column-preview">
                        {(() => {
                          const rows = gridDraft.kind === "rows";
                          const count = numberDraft(gridDraft.count, locale);
                          const margin = numberDraft(gridDraft.margin, locale);
                          const gutter = numberDraft(gridDraft.gutter, locale);
                          const preview = computeColumnGridMetrics(rows ? node.geometry.height : node.geometry.width, { count, margin, gutter });
                          const each = Math.round(preview.columnWidth * 100) / 100;
                          return preview.ok
                            ? t(rows ? "inspector.grid.rowPreviewOk" : "inspector.gridPreviewOk", { width: each, height: each })
                            : t("inspector.gridPreviewError", { width: each });
                        })()}
                      </p>
                    </div>
                  </div>
                  )}
                  {gridDraft.error ? (
                    <p className="lh-inspector-status lh-inspector-status--error" role="alert">
                      {gridDraft.error}
                    </p>
                  ) : null}
                  <div className="lh-inspector-actions">
                    <button
                      type="button"
                      className="lh-inspector-button"
                      disabled={disabled || (node.layout_grids ?? []).length >= MAX_FRAME_LAYOUT_GRIDS}
                      onClick={() => {
                        const id = parseId(nextLayoutGridId(node.layout_grids));
                        let nextGrid: FrameLayoutGrid;
                        if (gridDraft.kind === "square") {
                          const size = numberDraft(gridDraft.size, locale);
                          if (!Number.isInteger(size) || size < MIN_SQUARE_GRID_SIZE || size > MAX_SQUARE_GRID_SIZE) {
                            setGridDraft((prev) => ({ ...prev, error: t("inspector.grid.sizeRange", { min: MIN_SQUARE_GRID_SIZE, max: MAX_SQUARE_GRID_SIZE }) }));
                            return;
                          }
                          nextGrid = { id, kind: "square", size, visible: true };
                        } else {
                          const count = numberDraft(gridDraft.count, locale);
                          const margin = numberDraft(gridDraft.margin, locale);
                          const gutter = numberDraft(gridDraft.gutter, locale);
                          const rows = gridDraft.kind === "rows";
                          const checked = validateLayoutGridForFrame(rows ? node.geometry.height : node.geometry.width, { count, margin, gutter });
                          if (!checked.ok) {
                            setGridDraft((prev) => ({ ...prev, error: rows ? t("inspector.grid.rowsDoNotFit") : coreMessageText(checked.message) }));
                            return;
                          }
                          nextGrid = { id, kind: gridDraft.kind, count, margin, gutter, visible: true };
                        }
                        const ok = apply(
                          updateNodeCommand({
                            document,
                            pageId,
                            id: nodeId!,
                            patch: { layout_grids: [...(node.layout_grids ?? []), nextGrid] },
                          }),
                        );
                        if (ok) {
                          setGridDraft((prev) => ({ ...prev, error: null }));
                        }
                      }}
                    >
                      {t("inspector.saveGrid")}
                    </button>
                  </div>
                  <NewFrameGrids grids={node.layout_grids ?? []} />
                </section>
              </InspectorSection>
              <InspectorSection id="baseline" title={t("inspector.baselineGroup")} open={Boolean(node.baseline_grid)}>
                <section className="lh-inspector-baseline" aria-label={t("inspector.baselineAria")}>
                  <p className="lh-inspector-hint">{t("inspector.guidesOnly")}</p>
                  {(() => {
                    const parsedOffset = numberDraft(baselineDraft.offset, locale);
                    const parsedStep = numberDraft(baselineDraft.step, locale);
                    const draftCheck = validateBaselineGridForFrame({
                      offset: parsedOffset,
                      step: parsedStep,
                    });
                    const previewPositions = draftCheck.ok
                      ? computeFrameBaselinePositions(node.geometry.height, {
                          offset: parsedOffset,
                          step: parsedStep,
                        })
                      : [];
                    const activeFontStatus = evaluateBaselineFontStatus(document, {
                      typography_token_id:
                        baselineDraft.tokenId.length > 0
                          ? parseId(baselineDraft.tokenId)
                          : node.baseline_grid?.typography_token_id ?? null,
                    });
                    const committedFontStatus = node.baseline_grid
                      ? evaluateBaselineFontStatus(document, node.baseline_grid)
                      : null;
                    const fallbackNotice = committedFontStatus?.isFallbackMeasurement
                      ? committedFontStatus
                      : activeFontStatus.isFallbackMeasurement
                        ? activeFontStatus
                        : null;
                    return (
                      <>
                        <div className="lh-inspector-grid">
                          <div className="lh-inspector-field">
                            <label htmlFor={`${idPrefix}-baseline-offset`}>{t("inspector.baselineOffset")}</label>
                            <LocaleNumberInput
                              id={`${idPrefix}-baseline-offset`}
                              className="lh-inspector-input"
                              value={baselineDraft.offset}
                              onChange={(val) => setBaselineDraft((prev) => ({ ...prev, offset: val, error: null }))}
                              disabled={disabled}
                            />
                          </div>
                          <div className="lh-inspector-field">
                            <label htmlFor={`${idPrefix}-baseline-step`}>{t("inspector.baselineStep")}</label>
                            <LocaleNumberInput
                              id={`${idPrefix}-baseline-step`}
                              className="lh-inspector-input"
                              value={baselineDraft.step}
                              onChange={(val) => setBaselineDraft((prev) => ({ ...prev, step: val, error: null }))}
                              disabled={disabled}
                            />
                          </div>
                          <div className="lh-inspector-field">
                            <label htmlFor={`${idPrefix}-baseline-token`}>{t("inspector.baselineToken")}</label>
                            <select
                              id={`${idPrefix}-baseline-token`}
                              className="lh-inspector-input"
                              value={baselineDraft.tokenId}
                              disabled={disabled}
                              onChange={(event) => {
                                const val = event.currentTarget.value;
                                setBaselineDraft((prev) => ({ ...prev, tokenId: val, error: null }));
                              }}
                            >
                              <option value="">{t("inspector.baselineNoToken")}</option>
                              {typoTokens.map((t) => (
                                <option key={t.id.value} value={t.id.value}>
                                  {t.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="lh-inspector-field lh-inspector-toggle">
                            <label>
                              <input
                                type="checkbox"
                                checked={baselineDraft.visible}
                                disabled={disabled}
                                onChange={(event) => {
                                  const checked = event.currentTarget.checked;
                                  setBaselineDraft((prev) => ({ ...prev, visible: checked }));
                                }}
                              />
                              {t("inspector.baselineShow")}
                            </label>
                          </div>
                        </div>
                        <p className="lh-inspector-hint" data-testid="baseline-grid-preview">
                          {previewPositions.length > 0
                            ? t("inspector.baselineGuides", { positions: previewPositions.slice(0, 6).join(", ") })
                            : t("inspector.baselineNoGuides")}
                        </p>
                        {fallbackNotice && (
                          <p
                            className="lh-inspector-status lh-inspector-status--error"
                            role="alert"
                            data-testid="baseline-fallback-indicator"
                          >
                            {t("inspector.baselineFallback", { reason: fallbackNotice.reason ?? "" })}
                          </p>
                        )}
                        {baselineDraft.error ? (
                          <p className="lh-inspector-status lh-inspector-status--error" role="alert">
                            {baselineDraft.error}
                          </p>
                        ) : null}
                        <div className="lh-inspector-actions">
                          <button
                            type="button"
                            className="lh-inspector-button"
                            disabled={disabled}
                            onClick={() => {
                              if (!draftCheck.ok) {
                                setBaselineDraft((prev) => ({ ...prev, error: draftCheck.message }));
                                return;
                              }
                              const nextBaseline: BaselineGrid = {
                                offset: parsedOffset,
                                step: parsedStep,
                                visible: baselineDraft.visible,
                                ...(baselineDraft.tokenId.length > 0
                                  ? { typography_token_id: parseId(baselineDraft.tokenId) }
                                  : {}),
                              };
                              const ok = apply(
                                updateNodeCommand({
                                  document,
                                  pageId,
                                  id: nodeId!,
                                  patch: { baseline_grid: nextBaseline },
                                }),
                              );
                              if (ok) {
                                setBaselineDraft((prev) => ({ ...prev, error: null }));
                              }
                            }}
                          >
                            {t("inspector.applyBaseline")}
                          </button>
                          {node.baseline_grid && (
                            <button
                              type="button"
                              className="lh-inspector-button lh-inspector-button--danger"
                              disabled={disabled}
                              onClick={() => {
                                apply(
                                  updateNodeCommand({
                                    document,
                                    pageId,
                                    id: nodeId!,
                                    patch: { baseline_grid: null },
                                  }),
                                );
                              }}
                            >
                              {t("inspector.removeBaseline")}
                            </button>
                          )}
                        </div>
                      </>
                    );
                  })()}
                </section>
              </InspectorSection>
            </>
          ) : null}
        </InspectorSection>
      ) : null}
      {exportFiles ? <ExportSection key={nodeId} document={document} pageId={pageId} nodes={[node]} disabled={disabled} apply={apply} files={exportFiles} /> : null}
      {rareRanges}
    </div>
  );
};

/** A host that shows the chosen range on the canvas controls the target and says when it does. */
export interface WidthTargetProps {
  widthRangeId?: string | null;
  onWidthRangeChange?: (rangeId: string | null) => void;
  /** Opens the window that arranges the screens of the project for a range. */
  onArrangeRange?: ((rangeId: string) => void) | undefined;
  rangeShown?: boolean;
  onShowRange?: (() => void) | undefined;
  /** The boxes of the screen as the view of the range draws it; null while no range is shown. */
  rangeBoxes?: readonly SceneBox[] | null;
}

/** The open tab stays for the next time the panel is shown (the drawer on a phone, a panel shown again). */
let lastTab: InspectorTab = "design";

/**
 * Keeps the place in the panel for each tab, also when nothing is selected for a moment. The part that scrolls
 * is the panel around the inspector.
 */
function useKeptScroll(tab: InspectorTab, selection: readonly string[]): React.RefObject<HTMLDivElement | null> {
  const ref = React.useRef<HTMLDivElement>(null);
  const kept = React.useRef<Partial<Record<InspectorTab, number>>>({});
  const empty = selection.length === 0;
  React.useLayoutEffect(() => {
    const scroller = ref.current?.closest<HTMLElement>(".lh-design-panel-scroll, .lh-drawer-content");
    if (!scroller || empty) return;
    const place = kept.current[tab] ?? 0;
    scroller.scrollTop = place;
    // A part of the panel can come a moment later. Until then it is too short for the place: the place waits for it,
    // unless the user does something in the panel first.
    let waiting = scroller.scrollTop < place - 1;
    const remember = () => {
      if (!waiting) kept.current[tab] = scroller.scrollTop;
    };
    const taken = () => {
      waiting = false;
    };
    const grown = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (!waiting) return;
      scroller.scrollTop = place;
      waiting = scroller.scrollTop < place - 1;
    });
    grown?.observe(ref.current!);
    scroller.addEventListener("scroll", remember, { passive: true });
    const acts = ["wheel", "pointerdown", "keydown"] as const;
    for (const act of acts) scroller.addEventListener(act, taken, { passive: true, capture: true });
    return () => {
      grown?.disconnect();
      scroller.removeEventListener("scroll", remember);
      for (const act of acts) scroller.removeEventListener(act, taken, { capture: true });
    };
  }, [tab, empty]);
  return ref;
}

/**
 * The inspector with its width-range target (`layout.width-overrides.1`): while a range is chosen
 * the fields show that range's values and layout edits are written as overrides of it.
 */
export const InspectorPanel: React.FC<InspectorPanelProps & WidthTargetProps> = (props) => {
  const { t } = useI18n();
  const { document, pageId, selection, onCommand, onPreview, projectedNodes, rangeShown, onShowRange } = props;
  const [local, setLocal] = React.useState<string | null>(null);
  const chosen = props.widthRangeId !== undefined ? props.widthRangeId : local;
  const setChosen = props.onWidthRangeChange ?? setLocal;
  // A deleted (or undone) range falls back to the base values.
  const rangeId = document.manifest.breakpoints?.some((r) => r.id.value === chosen) ? chosen : null;
  const shown = React.useMemo(() => inspectedDocument(document, rangeId), [document, rangeId]);
  const widthText = React.useMemo(() => {
    const range = document.manifest.breakpoints?.find((r) => r.id.value === rangeId);
    const nodes = document.manifest.pages.find((p) => p.id.value === pageId)?.nodes ?? [];
    return range ? { name: range.name, base: (id: string) => nodes.find((n) => n.id.value === id) } : null;
  }, [document, pageId, rangeId]);
  const selected =
    selection.length === 1
      ? (document.manifest.pages.find((p) => p.id.value === pageId)?.nodes.find((n) => n.id.value === selection[0]) ?? null)
      : null;
  const [tab, setTab] = React.useState<InspectorTab>(lastTab);
  const tabsId = React.useId();
  const tabRefs = React.useRef<Partial<Record<InspectorTab, HTMLButtonElement | null>>>({});
  const choose = (next: InspectorTab): void => {
    lastTab = next;
    setTab(next);
  };
  const valuesRequest = React.useContext(SelectionValuesRequestContext);
  React.useEffect(() => {
    if (!valuesRequest) return;
    lastTab = "design";
    setTab("design");
  }, [valuesRequest]);
  const panelRef = useKeptScroll(tab, selection);
  useFocusKept(panelRef);
  // A document with width ranges says first which one is edited; the list of the ranges is a setting used once.
  const hasRanges = (document.manifest.breakpoints?.length ?? 0) > 0;
  const [rangesOpen, setRangesOpen] = React.useState(false);
  const [addedRange, setAddedRange] = React.useState<string | null>(null);
  const ranges = (part: "target" | "manage") => (
    <WidthRangesSection
      part={part}
      document={document}
      pageId={pageId}
      node={selected}
      rangeId={rangeId}
      onRangeChange={setChosen}
      rangeShown={rangeShown ?? false}
      onShowRange={onShowRange}
      onArrange={props.onArrangeRange}
      added={addedRange}
      onAdded={setAddedRange}
      onCommand={onCommand}
      projectedNodes={projectedNodes}
      open={rangesOpen}
      onOpenChange={setRangesOpen}
    />
  );
  return (
    <>
      <div
        className="lh-design-panel-tabs lh-inspector-tabs"
        role="tablist"
        aria-label={t("inspector.tabs.aria")}
        onKeyDown={(event) => {
          const at = TABS.indexOf(tab);
          const next =
            event.key === "ArrowRight" ? TABS[(at + 1) % TABS.length]
            : event.key === "ArrowLeft" ? TABS[(at + TABS.length - 1) % TABS.length]
            : event.key === "Home" ? TABS[0]
            : event.key === "End" ? TABS[TABS.length - 1]
            : undefined;
          if (!next) return;
          event.preventDefault();
          choose(next);
          tabRefs.current[next]?.focus();
        }}
      >
        {TABS.map((item) => (
          <button
            key={item}
            ref={(element) => {
              tabRefs.current[item] = element;
            }}
            id={`${tabsId}-${item}`}
            type="button"
            role="tab"
            aria-selected={tab === item}
            aria-controls={`${tabsId}-panel`}
            tabIndex={tab === item ? 0 : -1}
            className={`lh-design-panel-tab ${tab === item ? "lh-design-panel-tab--active" : ""}`}
            onClick={() => choose(item)}
          >
            {t(`inspector.tabs.${item}`)}
          </button>
        ))}
      </div>
      <div ref={panelRef} id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-${tab}`} className="lh-inspector-panel">
        {tab === "design" && hasRanges && !selected ? ranges("target") : null}
        <WidthTextContext.Provider value={widthText}>
          <InspectorBody
            {...props}
            tab={tab}
            editsRange={rangeId !== null}
            rangeBoxes={rangeId ? props.rangeBoxes : null}
            ranges={hasRanges && selected ? ranges("target") : null}
            rareRanges={selected ? ranges("manage") : null}
            document={shown}
            onCommand={(batch) => onCommand(retargetBatch(document, batch, rangeId))}
            {...(onPreview ? { onPreview: (batch) => onPreview(retargetBatch(document, batch, rangeId)) } : {})}
          />
        </WidthTextContext.Provider>
        {tab === "design" && !selected ? ranges("manage") : null}
      </div>
    </>
  );
};
