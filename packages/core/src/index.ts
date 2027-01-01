// LayoutHero document v1 schema — TypeScript canonical model.
// Framework-independent: no DOM, React, SDK, or network imports.
// `commands` first: `followingStore` extends its `DocumentStore`, and `commands` reads
// index values only inside functions, so the cycle resolves safely this way.
export { yieldTask } from "./yieldTask";
export * from "./commands";

import {
  checkLinkAction,
  checkTriggerAndDelay,
  linkActionFields,
  validatePrototypeRefs,
  validatePrototypeShape,
} from "./prototype";
import { normalizedPlacement, placementError, type Placement } from "./placement";
import { distributionError, distributionField, type Distribution } from "./distribution";
import { gridCellError, normalizedGridCell, type GridCell } from "./gridPlace";
import { alignContentError, alignContentField } from "./layoutSpace";
import { strokesTakeSpaceError, strokesTakeSpaceField } from "./strokeRoom";
import {
  normalizedStackOrder,
  reverseError,
  reverseField,
  stackOrderError,
  stackingError,
  stackingField,
} from "./layoutOrder";
import { gridSpanError, normalizedGridSpan, type GridSpan } from "./gridSpan";
import { layoutItemError, normalizedAlignSelf, normalizedKeepsSpace, normalizedMargin, normalizedSizeRel, type AlignSelf, type Margin, type SizeRel } from "./layoutItem";
import { normalizedOwnSize, ownSizeError, type OwnSize } from "./ownSize";
import { gridTrackFields, gridTracksError, type GridTrack } from "./gridTracks";
import { elementError, normalizedElement, type ElementSettings } from "./elements";
import { layerLinkError, normalizedLayerLink, type LayerLink } from "./links";
import { accessibilityError, languageError, normalizedAccessibility, type AccessibilitySettings } from "./reading";
import { normalizeSite, pageWebShapeError, readWirePageWeb, readWireSite, siteShapeError, wirePageWeb, type PageWeb, type SiteSettings } from "./siteSearch";
import type { TextAlign } from "./textParagraph";
import type { TextTrim, TextVerticalAlign, TextWrap } from "./textLayout";
import { MAX_LIST_ITEMS_PER_DOCUMENT, listItemsOf, type TextListItem } from "./textLists";
import { MAX_RUNS_PER_DOCUMENT, componentRunsIssue, nodeRunsIssue, runsOf, textRunsIssue, type StyledRange } from "./textRuns";
import { iconRecordError, type IconRef } from "./icons";
import {
  applyWidthOverride,
  breakpointsError,
  normalizedWidthOverrides,
  sortedBreakpoints,
  unknownRangeError,
  widthOverridesError,
  type BreakpointRange,
  type WidthOverride,
  type WidthOverrideSet,
} from "./widthOverrides";
import { normalizedSurface, surfaceGraphError, validateSurfaceRaw, type NodeSurface, type Rgba } from "./surface";
import { fillFactorError } from "./surfaceTokens";
import { shapeError, type LayerShape } from "./shapes";
import { canvasColorError, paintFieldsError } from "./paintFields";
import { MAX_SQUARE_GRID_SIZE, MIN_SQUARE_GRID_SIZE, guidesError, guidesToWire, type Guide } from "./guides";
import {
  exportPresetsError,
  exportRowsError,
  normalizedExportPresets,
  normalizedExportRows,
  type ExportPreset,
  type ExportRow,
} from "./exportSettings";
import type { DeepReadonly, DocumentSnapshot } from "./snapshot";
import {
  validateComponents,
  swapCycleIssue,
  validateDocumentSlots,
  validateVariantTokens,
  type ComponentProperty,
  type ComponentSlot,
  type ComponentVariant,
  type VariantAxis,
} from "./components";
import type { CodeConsistencyMapping, ComponentDeprecation, DocumentLibrary } from "./library";
import { projectFontsError, type ProjectFont } from "./projectFonts";
import { scriptFontsError, type ScriptFonts, type TextLanguage } from "./scriptFonts";
import { animatedPicturesError } from "./animatedPictures";
import {
  isTokenTier,
  validateTokensAndBindings,
  isTokenBindingProperty,
  TOKEN_BINDING_PROPERTIES,
  type ArtworkTheme,
  type TokenBindings,
  type TokenModes,
  type TokenTier,
} from "./tokens";
import { validateTokenLibrary, type TokenCollection, type TokenScope } from "./tokenLibrary";
import { styleShapeError, validateStyles, type SavedStyle } from "./styles";
import { modeListShapeError, modeMapShapeError, modeValuesShapeError, validateModes, type ModeMap, type ModeValue } from "./modes";
import { componentSetsIssue, type ComponentSet } from "./componentSets";
import { readComponentWords } from "./componentDescription";
import { isSlotId } from "./slots";
import {
  computeRequiredFeatures,
  createNewerFormatNotice,
  declaredInDocument,
  inspectRawDocumentForNewerFormat,
  listUnsupportedFeatures,
  normalizeLegacyV0DocumentRaw,
  readRequiredFeatures,
} from "./migrations";

export type FormatVersion = 1;

export const FORMAT_VERSION: FormatVersion = 1;

export const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;
export const MAX_NODE_DEPTH = 64;
export const MAX_COORDINATE = 1_000_000_000;
export const MAX_GRID_COLUMNS = 12;

export interface Id {
  value: string;
}

/** The first `length` UTF-16 units of `text`; a letter of two units is never cut in half. */
export function cutId(text: string, length = 128): string {
  const last = text.charCodeAt(length - 1);
  return text.slice(0, text.length > length && last >= 0xd800 && last <= 0xdbff ? length - 1 : length);
}

export function isValidId(value: string): boolean {
  return value.length > 0 && value.length <= 128;
}

export function createId(): Id {
  return { value: randomUUID() };
}

function randomUUID(): string {
  const s = (): string => Math.floor(Math.random() * 16).toString(16);
  return `${s()}${s()}${s()}${s()}${s()}${s()}${s()}${s()}-${s()}${s()}${s()}${s()}-4${s()}${s()}${s()}-8${s()}${s()}${s()}-${s()}${s()}${s()}${s()}${s()}${s()}${s()}${s()}${s()}${s()}${s()}${s()}`;
}

export function parseId(value: string): Id {
  if (!isValidId(value)) {
    throw new Error(`Invalid id: "${value}" (must be 1-128 characters)`);
  }
  return { value };
}

export type NodeKind =
  | "frame"
  | "group"
  | "rect"
  | "ellipse"
  | "text"
  | "image"
  | "instance";

export interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Geometry {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export type SizeMode = "fixed" | "fill" | "hug";

export type Alignment = "start" | "center" | "end" | "justify";

export interface LayoutRow {
  kind: "row";
  gap: number;
  padding: Padding;
  align: Alignment;
  /** Main axis on its own (`layout.distribute.1`); without it `align` places both axes. */
  distribute?: Distribution;
  /** Items start at the far end, as `row-reverse` (`layout.order.1`); `false` is a missing key. */
  reverse?: true;
  /** Siblings draw first on top instead of last (`layout.order.1`); the default is a missing key. */
  stacking?: "first_on_top";
  /** Items stand on a common first baseline (`layout.item.1`). Only `true` is stored; a column and a grid keep it without effect. */
  baseline?: true;
  /** The frame's own stroke adds to its padding and the stroke of an item is kept free around it (`layout.space.1`). Only `true` is stored. */
  strokes_take_space?: true;
}

export interface LayoutColumn {
  kind: "column";
  gap: number;
  padding: Padding;
  align: Alignment;
  /** Main axis on its own (`layout.distribute.1`); without it `align` places both axes. */
  distribute?: Distribution;
  /** Items start at the far end, as `column-reverse` (`layout.order.1`); `false` is a missing key. */
  reverse?: true;
  /** Siblings draw first on top instead of last (`layout.order.1`); the default is a missing key. */
  stacking?: "first_on_top";
  /** Kept when the layout was a row or a wrap, without effect here (`layout.item.1`). Only `true` is stored. */
  baseline?: true;
  /** The frame's own stroke adds to its padding and the stroke of an item is kept free around it (`layout.space.1`). Only `true` is stored. */
  strokes_take_space?: true;
}

export type AlignContent = "start" | "center" | "end" | "between" | "around" | "evenly";

export interface LayoutWrap {
  kind: "wrap";
  gap: number;
  row_gap: number;
  padding: Padding;
  align: Alignment;
  /** Main axis on its own (`layout.distribute.1`); without it `align` places both axes. */
  distribute?: Distribution;
  /** The lines along the height (`layout.space.1`), when it is not hug. `start` is a missing key: never stored. */
  align_content?: AlignContent;
  /** Items start at the far end, as `row-reverse` (`layout.order.1`); `false` is a missing key. */
  reverse?: true;
  /** Siblings draw first on top instead of last (`layout.order.1`); the default is a missing key. */
  stacking?: "first_on_top";
  /** Each line stands on a common first baseline (`layout.item.1`). Only `true` is stored. */
  baseline?: true;
  /** The frame's own stroke adds to its padding and the stroke of an item is kept free around it (`layout.space.1`). Only `true` is stored. */
  strokes_take_space?: true;
}

export interface LayoutGrid {
  kind: "grid";
  columns: number;
  gap: number;
  row_gap: number;
  padding: Padding;
  align: Alignment;
  /** Own size of each column (`layout.grid-tracks.1`), one per column. Absent: equal columns. */
  column_tracks?: GridTrack[];
  /** Own sizes of the first rows (`layout.grid-tracks.1`); rows past them are as high as their content. */
  row_tracks?: GridTrack[];
  /** Siblings draw first on top instead of last (`layout.order.1`); the default is a missing key. */
  stacking?: "first_on_top";
  /** Kept when the layout was a row or a wrap, without effect here (`layout.item.1`). Only `true` is stored. */
  baseline?: true;
  /** The frame's own stroke adds to its padding and the stroke of an item is kept free around it (`layout.space.1`). Only `true` is stored. */
  strokes_take_space?: true;
}

export interface LayoutNone {
  kind: "none";
}

export type Layout = LayoutRow | LayoutColumn | LayoutWrap | LayoutGrid | LayoutNone;

export interface PaintSolid {
  kind: "solid";
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface PaintNone {
  kind: "none";
}

export type Paint = PaintSolid | PaintNone;

/**
 * Unpublished text body. Format version stays 1. Older documents omit it.
 * `name` is not the characters. Extra keys are kept so the engine can
 * diagnose them instead of painting.
 */
export const PINNED_FONT_ID = "inter-regular-4.0";

export interface TextBody {
  characters: string;
  font_size: number;
  font_id: string;
  /** Side the lines are placed at; absent: where the text starts. Read it with `textAlignOf`. */
  align?: TextAlign | null;
  /** Own line height in px; absent: the font's own. Read it with `textLineHeightOf`. */
  line_height?: number | null;
  /** Own letter spacing in px; absent: none. Read it with `textLetterSpacingOf`. */
  letter_spacing?: number | null;
  /** The language of its Han, kana and Hangul (`text.cjk.1`); absent: by its letters, else the document's. */
  language?: TextLanguage | null;
  /** Px between two paragraphs (`text.paragraph.2`). Read the fields below with `textLayout.ts`. */
  paragraph_spacing?: number | null;
  /** Px the first line of each paragraph starts further in. */
  paragraph_indent?: number | null;
  /** The free width of a wrapped line goes to its spaces. */
  justify?: true | null;
  /** Where the lines stand in a box higher than they are; absent: at its top. */
  vertical_align?: TextVerticalAlign | null;
  /** The box runs from the cap height of the first line to the baseline of the last. */
  trim?: TextTrim | null;
  /** Which paragraphs are items of a list (`text.lists.1`), in the normal form of `textLists.ts`. */
  list_items?: TextListItem[] | null;
  /** Px between two items of a list; absent: the space between paragraphs. */
  list_spacing?: number | null;
  /** The bullets and numbers of the outermost list stand outside the box. */
  hanging_bullets?: true | null;
  /** Lines the text shows; when more follow, the last one ends with an ellipsis. */
  line_limit?: number | null;
  /** How lines are broken; absent: each takes the words that fit. */
  wrap?: TextWrap | null;
  /** Styles of parts of the text and links (`text.runs.1`). Read them with `runsOf`. */
  runs?: StyledRange[];
  [extra: string]: unknown;
}

/** Columns across a frame, or rows down it: the same numbers along the other side. */
export interface TrackGrid {
  id: Id;
  kind: "columns" | "rows";
  count: number;
  margin: number;
  gutter: number;
  visible: boolean;
}

/** Lines every `size` px from the top left corner of a frame. */
export interface SquareGrid {
  id: Id;
  kind: "square";
  size: number;
  visible: boolean;
}

export type FrameLayoutGrid = TrackGrid | SquareGrid;

export interface BaselineGrid {
  offset: number;
  step: number;
  visible: boolean;
  typography_token_id?: Id | null;
}

export interface Node {
  id: Id;
  kind: NodeKind;
  name: string;
  parent_id: Id | null;
  children: Id[];
  visible: boolean;
  locked: boolean;
  geometry: Geometry;
  layout: Layout;
  size_mode: [SizeMode, SizeMode];
  min: [number, number];
  max: [number, number];
  paint: Paint;
  asset_ref: string | null;
  component_ref: Id | null;
  overrides: Record<string, unknown>;
  semantic_role: string | null;
  /** Absent on documents written before the unpublished text body. */
  text?: TextBody | null;
  token_bindings?: TokenBindings | null;
  /** The modes this layer and what is inside it are seen in, by collection (`tokens.modes.2`). */
  modes?: ModeMap | null;
  /** A saved appearance and a saved effect style (`styles.saved.1`), by id. */
  style?: string | null;
  effect_style?: string | null;
  /** The variables that choose the variant of an instance, by the name of the axis (`tokens.bindings.4`). */
  variant_tokens?: Record<string, string>;
  variant?: Record<string, string> | null;
  /** Only on content of an instance: the id of the slot it is in. Absent: the first slot. */
  slot?: string;
  /** Editor-only column, row and square grids stored per frame outside print/export content. */
  layout_grids?: FrameLayoutGrid[] | null;
  /** Editor-only guides of a frame, from its top left corner (`guides.1`). */
  guides?: Guide[];
  /** Editor-only baseline grid stored per frame outside print/export content. */
  baseline_grid?: BaselineGrid | null;
  /**
   * Optional paint, vector and text effects (ED21–ED35).
   * Absent on documents written before these effects. Format version stays 1.
   */
  surface?: NodeSurface | null;
  /**
   * Out-of-flow anchors (`layout.out-of-flow.1`). Present only on a node taken out of its parent's
   * auto-layout flow; offsets are measured from the parent's border box. Omitted when unused, so
   * old documents keep their bytes. Format version stays 1.
   */
  placement?: Placement | null;
  /** Columns taken in a parent grid (`layout.grid-span.1`). Omitted for one column. */
  grid_span?: GridSpan | null;
  /** Drawing order among the siblings of an auto layout (`layout.order.1`): -99 to 99, `0` is a missing key. */
  stack_order?: number;
  /** Where the layer stands on the cross axis of its auto layout (`layout.item.1`). Omitted: the container's `align`. */
  align_self?: AlignSelf | null;
  /** The layer's room in its auto layout (`layout.item.1`): non-zero sides only, a missing side is 0. Omitted: no margin. */
  margin?: Margin | null;
  /** A hidden layer stays in its auto layout's flow (`layout.item.1`). Only `true` is stored; a private layer never keeps space. */
  keeps_space?: boolean | null;
  /** A size as a percent of the parent or of the main frame (`layout.item.1`). Omitted: the stored geometry. */
  size_rel?: SizeRel | null;
  /** Only on an instance: the sides whose size it says itself (`components.sizing.1`). Omitted: both follow. */
  own_size?: OwnSize | null;
  /** A row span, a cell of its own and an alignment in it (`layout.grid-place.1`). Omitted when unused. */
  grid_cell?: GridCell | null;
  /** Layout values per breakpoint range (`layout.width-overrides.1`). Omitted when unused. */
  width_overrides?: WidthOverride[] | null;
  /** Opacity of the layer and what is in it, 0 to 1 (`paint.opacity.1`). Omitted: 1. */
  opacity?: number | null;
  /** 0 to 1, multiplied into the alpha of the fill token (`tokens.types.2`). The token is not changed. */
  fill_color_opacity?: number;
  /** `false`: a frame does not cut what is inside it (`paint.clip.1`). Omitted: it does. */
  clip_content?: boolean;
  /** The icon the layer was made from (`icons.1`): set, name, variant and license. */
  icon?: IconRef | null;
  /** What is exported of this layer (`export.settings.1`). Absent when unused; see `exportRowsOf`. */
  export_settings?: ExportRow[];
  /** Tag and role in exported code (`export.elements.1`). Omitted: the export chooses. */
  element?: ElementSettings | null;
  /** Where the layer goes on the site (`links.site.1`). Omitted: it goes nowhere. */
  link?: LayerLink | null;
  /** What a screen reader hears of this layer (`export.reading.1`). */
  accessibility?: AccessibilitySettings | null;
  /** A polygon or star on a rect, or an arc on an ellipse (`shapes.1`): the outline is computed from the box. */
  shape?: LayerShape | null;
}

export interface TokenKindColor {
  kind: "color";
}
export interface TokenKindSpacing {
  kind: "spacing";
}
export interface TokenKindTypography {
  kind: "typography";
}
export interface TokenKindRadius {
  kind: "radius";
}
/** A plain number: it fits every number a layer takes. */
export interface TokenKindNumber {
  kind: "number";
}
export interface TokenKindText {
  kind: "text";
}
/** On or off. */
export interface TokenKindBoolean {
  kind: "boolean";
}
/** All the shadows of a layer together. */
export interface TokenKindShadow {
  kind: "shadow";
}
export interface TokenKindFontFamily {
  kind: "font_family";
}
export interface TokenKindFontWeight {
  kind: "font_weight";
}
/** Letter case of a whole text. */
export interface TokenKindTextCase {
  kind: "text_case";
}
export type TokenKind =
  | TokenKindShadow
  | TokenKindFontFamily
  | TokenKindFontWeight
  | TokenKindTextCase
  | TokenKindColor
  | TokenKindSpacing
  | TokenKindTypography
  | TokenKindRadius
  | TokenKindNumber
  | TokenKindText
  | TokenKindBoolean;

export interface Token {
  id: Id;
  name: string;
  kind: TokenKind;
  value: unknown;
  alias: Id | null;
  modes?: TokenModes | null;
  /** Optional token tier separating base, semantic and component values (DS01). */
  tier?: TokenTier | null;
  /** Unknown vendor extensions preserved through token exchange (DS03). */
  extensions?: Record<string, unknown> | null;
  /** The collection the token stands in (`tokens.library.1`); absent: none. */
  collection?: Id | null;
  description?: string | null;
  /** Where the token may be used; absent: everywhere its kind fits. */
  scopes?: TokenScope[] | null;
  /** Its values in the modes of its collection that are not the default one (`tokens.modes.2`). */
  mode_values?: Record<string, ModeValue> | null;
}

export interface Component {
  id: Id;
  name: string;
  root_node_id: Id;
  nodes: Node[];
  overrides_whitelist: string[];
  /** Keys an instance may not newly set (`components.overrides.2`); left out when empty. */
  locked_overrides?: string[];
  /** The source waits for an update by hand (`components.follow.1`); left out when off. */
  update_by_hand?: true;
  group?: string | null;
  /** What the component is for, in the words of its author (`components.description.1`). */
  description?: string;
  /** Words to find the component by, beside its name. */
  keywords?: string[];
  variant_axes?: VariantAxis[] | null;
  variants?: ComponentVariant[] | null;
  /** Typed component properties with defaults (DS05). */
  properties?: ComponentProperty[] | null;
  /** Named content slots (DS06). */
  slots?: ComponentSlot[] | null;
  /** Nested instances whose properties the outer instance shows: paths of layer ids, `a` or `a/b`. */
  nested_properties?: string[];
  /** Deprecation notice, replacement and date (DS12). Existing instances keep working. */
  deprecation?: ComponentDeprecation | null;
}

export type ComponentDefinition = Component;

export interface PageSection {
  id: Id;
  name: string;
  frame_ids: Id[];
}

export interface ExportAreaRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** ED20 — named export clipping rectangle independent of the content tree. */
export interface ExportArea {
  id: Id;
  name: string;
  rect: ExportAreaRect;
  /** What is exported of this area (`export.settings.1`). Absent when unused. */
  export_settings?: ExportRow[];
}

/** What fires a prototype link. */
export type PrototypeTrigger = "click" | "hover" | "after_delay";

export type PrototypeAction = "open_overlay" | "close_overlay" | "set_variant";

/** Variant values a `set_variant` link switches one instance to. */
export interface PrototypeVariantChange {
  /** An instance inside the frame that owns the link source. */
  instance_node_id: Id;
  /** Axis name → value. Axes not listed keep their current value. */
  values: Record<string, string>;
}

export type PrototypeEasing = "linear" | "ease_in_out";

export interface PrototypeTransition {
  kind: "dissolve";
  /** 100..1000 ms. */
  duration_ms: number;
  easing: PrototypeEasing;
}

export type PrototypeOverlayPosition = "center" | "top" | "bottom" | "left" | "right";

export interface PrototypeOverlay {
  /** true: focus is trapped and the screen behind is inert. */
  modal: boolean;
  position: PrototypeOverlayPosition;
  /** Absent = false. */
  close_on_outside_click?: boolean;
}

/**
 * Hotspot: a layer of the page that navigates to a target frame, opens or closes an overlay, or
 * changes the variant of an instance.
 */
export interface PrototypeLink {
  id: Id;
  source_node_id: Id;
  trigger: PrototypeTrigger;
  target_frame_id: Id;
  /** Only for `after_delay`: 100..60000 ms. */
  delay_ms?: number;
  /** Absent = navigate to the target (prototype.2). */
  action?: PrototypeAction;
  /** Only with "open_overlay" (prototype.2). */
  overlay?: PrototypeOverlay;
  /** Only with "set_variant" (prototype.3). */
  variant_change?: PrototypeVariantChange;
  /** Absent = instant (prototype.3). */
  transition?: PrototypeTransition;
}

/** Page-level prototype data; the key is absent on pages without it. */
export interface PagePrototype {
  start_frame_id?: Id;
  links: PrototypeLink[];
}

export interface Page {
  id: Id;
  name: string;
  nodes: Node[];
  ordered_root_ids: Id[];
  sections?: PageSection[];
  /** Editor/export metadata: named export areas stored outside page.nodes. */
  export_areas?: ExportArea[];
  /** Editor-only guides of the page, in canvas coordinates (`guides.1`). */
  guides?: Guide[];
  /** Optional start frame and hotspot links (prototype.1). Absent when unused. */
  prototype?: PagePrototype;
  /** Opaque color behind the frames in the editor (page.canvas.1). Not part of any export. */
  canvas_color?: Rgba;
  /** The modes the page is seen in, by collection (`tokens.modes.2`). */
  modes?: ModeMap | null;
  /** The language of this page, when it is not the project's (export.reading.1). */
  language?: string;
  /** Search and sharing of this page (`site.search.1`). Absent when unused. */
  web?: PageWeb;
}

export interface Manifest {
  format_version: FormatVersion;
  document_id: Id;
  project_id: Id;
  title: string;
  created_at: string;
  updated_at: string;
  pages: Page[];
  active_branch: string | null;
  revision: number;
  artwork_theme?: ArtworkTheme | null;
  /** Document-level width ranges (`layout.width-overrides.1`), sorted by min_width. Omitted when unused. */
  breakpoints?: BreakpointRange[];
  /** The language chosen for the project, as a tag like `pl` (export.reading.1). */
  language?: string;
  /** Search and sharing of the whole site (`site.search.1`). Absent when unused. */
  site?: SiteSettings;
}

/**
 * A persisted manual-review mark from the quality/review checks (`document.quality_reviews`).
 * `fingerprint` is the content fingerprint of the judged inputs for `node_id` at marking time: the
 * mark counts only while the node's current fingerprint is equal, so a change invalidates it.
 */
export const MAX_QUALITY_REVIEWS = 10_000;

export interface QualityReview {
  rule: string;
  node_id: Id;
  fingerprint: string;
  actor: string;
  at: string;
}

export interface Document {
  manifest: Manifest;
  tokens: Token[];
  components: Component[];
  /** Immutable library releases and the optional version pin (DS11). */
  library?: DocumentLibrary | null;
  /** Manual-review marks (`document.quality-reviews`). Absent when there are none. */
  quality_reviews?: QualityReview[];
  /** Font files kept in the project (`fonts.project.1`). Absent when there are none. */
  fonts?: ProjectFont[];
  /** Sets of tokens, in their order (`tokens.library.1`). Absent when there are none. */
  token_collections?: TokenCollection[];
  /** Saved styles (`styles.saved.1`), in the order they are listed. */
  styles?: SavedStyle[];
  /** Sets of variants (`components.sets.1`). Absent when there are none. */
  component_sets?: ComponentSet[];
  /** Fonts the app fetches that the document uses (`text.emoji.1`). Absent when it uses none. */
  script_fonts?: ScriptFonts;
  /** The SHA-256 of the pictures that move (`images.animated.1`). Absent when there are none. */
  animated_pictures?: string[];
  /** Named lists of export rows (`export.settings.1`). Absent when there are none. */
  export_presets?: ExportPreset[];
}

export class ValidationError extends Error {
  readonly code:
    | "INVALID_ID"
    | "INVALID_FORMAT"
    | "INVALID_TYPE"
    | "UNSUPPORTED_VERSION"
    | "DANGLING_REFERENCE"
    | "AMBIGUOUS_PARENT_CHILD"
    | "LEGACY_GRAPH_DIAGNOSIS"
    | "HIERARCHY_CYCLE"
    | "DEPTH_EXCEEDED"
    | "NONFINITE_GEOMETRY"
    | "INVALID_DIMENSION"
    | "ALIAS_CYCLE"
    | "UNKNOWN_ALIAS"
    | "ALIAS_TYPE_MISMATCH"
    | "TIER_VIOLATION"
    | "MISSING_TOKEN_VALUE"
    | "OVERSIZED"
    | "DUPLICATE_ID";
  readonly details?: unknown;

  constructor(code: ValidationError["code"], message: string, details?: unknown) {
    super(message);
    this.name = "ValidationError";
    this.code = code;
    this.details = details;
  }
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: ValidationError };

export interface MigrationResult {
  document: Document;
  migrated: boolean;
  backup: string | null;
}

export interface LegacyRepairResult {
  document: Document;
  repaired: boolean;
  migrated_v0: boolean;
  backup: string | null;
  actions: string[];
}

/// Page node with `parent_id` and no children or root membership.
/// Old page `DeleteNode` and a missing children link share this shape. Default refuses.
export type DetachedPageNodeChoice = "refuse" | "reattach" | "drop";

/// `parent_id == null` while the node is still listed under one parent.
/// Old `MoveNode` to root and a children link without `parent_id` share this shape. Default refuses.
export type NullParentListingChoice = "refuse" | "promote_to_root" | "adopt_listing";

/// Explicit draft when legacy bytes do not identify one history.
/// Omitted fields refuse. Refusal does not rewrite the caller's bytes.
export interface LegacyRepairChoices {
  detachedPageNode?: DetachedPageNodeChoice;
  nullParentListing?: NullParentListingChoice;
}

const VALID_NODE_KINDS = new Set<string>([
  "frame",
  "group",
  "rect",
  "ellipse",
  "text",
  "image",
  "instance",
]);
const VALID_SIZE_MODES = new Set<string>(["fixed", "fill", "hug"]);
const VALID_ALIGNMENTS = new Set<string>(["start", "center", "end", "justify"]);
const VALID_TOKEN_KINDS = new Set<string>(["color", "spacing", "typography", "radius", "number", "text", "boolean", "shadow", "font_family", "font_weight", "text_case"]);

function fail(
  code: ValidationError["code"],
  message: string,
  details?: unknown
): ValidationError {
  return new ValidationError(code, message, details);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
          continue;
        }
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function checkIdShape(v: unknown, context: string): ValidationError | null {
  if (!isPlainObject(v) || typeof v.value !== "string") {
    return fail("INVALID_TYPE", `Expected Id object at ${context}`, { context });
  }
  if (!isValidId(v.value)) {
    return fail("INVALID_ID", `Invalid id "${v.value}" at ${context}`, {
      context,
      id: v.value,
    });
  }
  return null;
}

function validateNodeStructure(raw: unknown, context: string): ValidationError | null {
  if (!isPlainObject(raw)) {
    return fail("INVALID_TYPE", `Node at ${context} must be an object`, { context });
  }
  const idErr = checkIdShape(raw.id, `${context}.id`);
  if (idErr) return idErr;
  if (typeof raw.kind !== "string" || !VALID_NODE_KINDS.has(raw.kind)) {
    return fail("INVALID_TYPE", `Invalid node kind at ${context}.kind`, { context });
  }
  if (typeof raw.name !== "string") {
    return fail("INVALID_TYPE", `Expected string at ${context}.name`, { context });
  }
  if (raw.parent_id !== null) {
    const pErr = checkIdShape(raw.parent_id, `${context}.parent_id`);
    if (pErr) return pErr;
  }
  if (!Array.isArray(raw.children)) {
    return fail("INVALID_TYPE", `Expected array at ${context}.children`, { context });
  }
  for (let i = 0; i < raw.children.length; i++) {
    const cErr = checkIdShape(raw.children[i], `${context}.children[${i}]`);
    if (cErr) return cErr;
  }
  if (typeof raw.visible !== "boolean" || typeof raw.locked !== "boolean") {
    return fail("INVALID_TYPE", `Expected boolean visible/locked at ${context}`, { context });
  }
  if (!isPlainObject(raw.geometry)) {
    return fail("INVALID_TYPE", `Expected object at ${context}.geometry`, { context });
  }
  for (const field of ["x", "y", "width", "height", "rotation"]) {
    if (typeof raw.geometry[field] !== "number") {
      return fail("INVALID_TYPE", `Expected number at ${context}.geometry.${field}`, { context });
    }
  }
  if (!isPlainObject(raw.layout) || typeof raw.layout.kind !== "string") {
    return fail("INVALID_TYPE", `Expected layout object at ${context}.layout`, { context });
  }
  if (
    raw.layout.kind === "row" ||
    raw.layout.kind === "column" ||
    raw.layout.kind === "wrap" ||
    raw.layout.kind === "grid"
  ) {
    if (typeof raw.layout.gap !== "number") {
      return fail("INVALID_TYPE", `Expected number at ${context}.layout.gap`, { context });
    }
    if (
      (raw.layout.kind === "wrap" || raw.layout.kind === "grid") &&
      typeof raw.layout.row_gap !== "number"
    ) {
      return fail("INVALID_TYPE", `Expected number at ${context}.layout.row_gap`, { context });
    }
    if (raw.layout.kind === "grid" && typeof raw.layout.columns !== "number") {
      return fail("INVALID_TYPE", `Expected number at ${context}.layout.columns`, { context });
    }
    const tracksErr = gridTracksError(raw.layout, `${context}.layout`);
    if (tracksErr) return fail("INVALID_TYPE", tracksErr, { context });
    if (typeof raw.layout.align !== "string" || !VALID_ALIGNMENTS.has(raw.layout.align)) {
      return fail("INVALID_TYPE", `Invalid alignment at ${context}.layout.align`, { context });
    }
    if (raw.layout.baseline !== undefined && typeof raw.layout.baseline !== "boolean") {
      return fail("INVALID_TYPE", `Invalid baseline at ${context}.layout.baseline`, { context });
    }
    const strokesSpaceErr = strokesTakeSpaceError(raw.layout, `${context}.layout`);
    if (strokesSpaceErr) return fail("INVALID_TYPE", strokesSpaceErr, { context });
    const distributionErr = distributionError(raw.layout, `${context}.layout`);
    if (distributionErr) return fail("INVALID_TYPE", distributionErr, { context });
    const alignContentErr = alignContentError(raw.layout, `${context}.layout`);
    if (alignContentErr) return fail("INVALID_TYPE", alignContentErr, { context });
    const reverseErr = reverseError(raw.layout, `${context}.layout`);
    if (reverseErr) return fail("INVALID_TYPE", reverseErr, { context });
    const stackingErr = stackingError(raw.layout, `${context}.layout`);
    if (stackingErr) return fail("INVALID_TYPE", stackingErr, { context });
    if (!isPlainObject(raw.layout.padding)) {
      return fail("INVALID_TYPE", `Expected padding object at ${context}.layout.padding`, {
        context,
      });
    }
    for (const side of ["top", "right", "bottom", "left"]) {
      if (typeof raw.layout.padding[side] !== "number") {
        return fail("INVALID_TYPE", `Expected number at ${context}.layout.padding.${side}`, {
          context,
        });
      }
    }
  } else if (raw.layout.kind !== "none") {
    return fail("INVALID_TYPE", `Invalid layout kind at ${context}.layout.kind`, { context });
  }

  if (
    !Array.isArray(raw.size_mode) ||
    raw.size_mode.length !== 2 ||
    typeof raw.size_mode[0] !== "string" ||
    typeof raw.size_mode[1] !== "string" ||
    !VALID_SIZE_MODES.has(raw.size_mode[0]) ||
    !VALID_SIZE_MODES.has(raw.size_mode[1])
  ) {
    return fail("INVALID_TYPE", `Invalid size_mode at ${context}.size_mode`, { context });
  }

  for (const boundField of ["min", "max"] as const) {
    const arr = raw[boundField];
    if (
      !Array.isArray(arr) ||
      arr.length !== 2 ||
      typeof arr[0] !== "number" ||
      typeof arr[1] !== "number"
    ) {
      return fail("INVALID_TYPE", `Invalid ${boundField} tuple at ${context}.${boundField}`, {
        context,
      });
    }
  }

  if (!isPlainObject(raw.paint) || typeof raw.paint.kind !== "string") {
    return fail("INVALID_TYPE", `Expected paint object at ${context}.paint`, { context });
  }
  if (raw.paint.kind === "solid") {
    for (const ch of ["r", "g", "b", "a"]) {
      if (typeof raw.paint[ch] !== "number") {
        return fail("INVALID_TYPE", `Expected number at ${context}.paint.${ch}`, { context });
      }
    }
  } else if (raw.paint.kind !== "none") {
    return fail("INVALID_TYPE", `Invalid paint kind at ${context}.paint.kind`, { context });
  }

  if (raw.asset_ref !== null && typeof raw.asset_ref !== "string") {
    return fail("INVALID_TYPE", `Invalid asset_ref at ${context}.asset_ref`, { context });
  }
  if (raw.component_ref !== null) {
    const compRefErr = checkIdShape(raw.component_ref, `${context}.component_ref`);
    if (compRefErr) return compRefErr;
  }
  if (!isPlainObject(raw.overrides)) {
    return fail("INVALID_TYPE", `Expected object at ${context}.overrides`, { context });
  }
  if (raw.semantic_role !== null && typeof raw.semantic_role !== "string") {
    return fail("INVALID_TYPE", `Invalid semantic_role at ${context}.semantic_role`, { context });
  }
  if (raw.text != null) {
    const textErr = validateTextBody(raw.text, context);
    if (textErr) return textErr;
  }
  const runsIssue = nodeRunsIssue(raw);
  if (runsIssue) return fail("INVALID_FORMAT", `${context}.${runsIssue}`, { context });
  if (raw.token_bindings != null) {
    if (!isPlainObject(raw.token_bindings)) {
      return fail("INVALID_TYPE", `Expected object at ${context}.token_bindings`, { context });
    }
    for (const key of Object.keys(raw.token_bindings)) {
      if (!isTokenBindingProperty(key)) {
        return fail("INVALID_TYPE", `Unexpected key '${key}' at ${context}.token_bindings`, {
          context,
        });
      }
      const val = raw.token_bindings[key];
      if (val != null) {
        const idErr = checkIdShape(val, `${context}.token_bindings.${key}`);
        if (idErr) return idErr;
      }
    }
  }
  if (raw.modes !== undefined && raw.modes !== null) {
    const modesErr = modeMapShapeError(raw.modes);
    if (modesErr) return fail("INVALID_TYPE", `${context}.modes ${modesErr}`, { context });
  }
  for (const field of ["style", "effect_style"] as const) {
    const id = raw[field];
    if (id !== undefined && id !== null && typeof id !== "string") return fail("INVALID_TYPE", `${context}.${field} must be a style id`, { context });
  }
  if (raw.variant_tokens != null && (!isPlainObject(raw.variant_tokens) || !Object.values(raw.variant_tokens).every((id) => typeof id === "string"))) {
    return fail("INVALID_TYPE", `Expected an object of token ids at ${context}.variant_tokens`, { context });
  }
  if (raw.variant != null) {
    if (!isPlainObject(raw.variant)) {
      return fail("INVALID_TYPE", `Expected object at ${context}.variant`, { context });
    }
    for (const [k, v] of Object.entries(raw.variant)) {
      if (typeof v !== "string") {
        return fail("INVALID_TYPE", `Expected string at ${context}.variant.${k}`, { context });
      }
    }
  }
  if (raw.slot != null && !isSlotId(raw.slot)) {
    return fail("INVALID_TYPE", `${context}.slot must be a slot id`, { context });
  }
  const gridErr = validateFrameLayoutGrids(raw.layout_grids, raw.kind, context);
  if (gridErr) return gridErr;
  const baselineErr = validateBaselineGrid(raw.baseline_grid, raw.kind, context);
  if (baselineErr) return baselineErr;
  const iconErr = iconRecordError(raw.icon);
  if (iconErr) return fail("INVALID_FORMAT", `${context}.${iconErr}`, { context });
  const elementErr = elementError(raw.kind, raw.element, context);
  if (elementErr) return fail("INVALID_FORMAT", elementErr, { context });
  const linkErr = layerLinkError(raw.link, context);
  if (linkErr) return fail("INVALID_FORMAT", linkErr, { context });
  const accessibilityErr = accessibilityError(raw.kind, raw.accessibility, context);
  if (accessibilityErr) return fail("INVALID_FORMAT", accessibilityErr, { context });
  const guideErr = guidesError(raw.guides, context, raw.kind);
  if (guideErr) return fail("INVALID_FORMAT", guideErr, { context });
  const surfaceErr = validateSurfaceRaw(raw.surface, context) ?? paintFieldsError(raw, context) ?? fillFactorError(raw, context);
  if (surfaceErr) {
    return fail("INVALID_FORMAT", surfaceErr, { context });
  }
  if (raw.export_settings !== undefined) {
    const rowsErr = exportRowsError(raw.export_settings, `${context}.export_settings`);
    if (rowsErr) return fail("INVALID_FORMAT", rowsErr, { context });
  }
  const shapeErr = shapeError(raw.shape, raw.kind as string, raw.surface);
  if (shapeErr) return fail("INVALID_FORMAT", `${context}.${shapeErr}`, { context });
  const placementErr = placementError(raw, context);
  if (placementErr) {
    return fail("INVALID_FORMAT", placementErr, { context });
  }
  const spanErr = gridSpanError(raw, context) ?? gridCellError(raw, context);
  if (spanErr) {
    return fail("INVALID_FORMAT", spanErr, { context });
  }
  const sizeErr = ownSizeError(raw, context);
  if (sizeErr) {
    return fail("INVALID_FORMAT", sizeErr, { context });
  }
  const overrideErr = widthOverridesError(raw, context);
  if (overrideErr) {
    return fail("INVALID_FORMAT", overrideErr, { context });
  }
  return null;
}

export const MAX_FRAME_LAYOUT_GRIDS = 16;
export const MAX_LAYOUT_GRID_COLUMNS = 64;

export function computeColumnGridMetrics(
  frameWidth: number,
  grid: Pick<TrackGrid, "count" | "margin" | "gutter">,
): { ok: true; columnWidth: number; innerWidth: number } | { ok: false; columnWidth: number; error: string } {
  if (!Number.isFinite(frameWidth) || frameWidth <= 0) {
    return {
      ok: false,
      columnWidth: 0,
      error: "The frame width must be positive to compute a column grid.",
    };
  }
  if (!Number.isInteger(grid.count) || grid.count < 1 || grid.count > MAX_LAYOUT_GRID_COLUMNS) {
    return {
      ok: false,
      columnWidth: 0,
      error: `The number of columns must be a whole number from 1 to ${MAX_LAYOUT_GRID_COLUMNS}.`,
    };
  }
  if (!Number.isFinite(grid.margin) || grid.margin < 0 || grid.margin > MAX_COORDINATE) {
    return {
      ok: false,
      columnWidth: 0,
      error: "The grid margin must not be negative.",
    };
  }
  if (!Number.isFinite(grid.gutter) || grid.gutter < 0 || grid.gutter > MAX_COORDINATE) {
    return {
      ok: false,
      columnWidth: 0,
      error: "The grid gutter must not be negative.",
    };
  }
  const innerWidth = frameWidth - 2 * grid.margin;
  const totalGutters = (grid.count - 1) * grid.gutter;
  const columnWidth = (innerWidth - totalGutters) / grid.count;
  if (!Number.isFinite(columnWidth) || columnWidth <= 0) {
    return {
      ok: false,
      columnWidth,
      error: `The column width is ${Math.round(columnWidth * 100) / 100} px (the frame is too narrow or the margins and gutters are too large).`,
    };
  }
  return { ok: true, columnWidth, innerWidth };
}

function validateFrameLayoutGrids(
  raw: unknown,
  nodeKind: string,
  context: string,
): ValidationError | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) {
    return fail("INVALID_TYPE", `Expected array at ${context}.layout_grids`, { context });
  }
  if (raw.length > MAX_FRAME_LAYOUT_GRIDS) {
    return fail(
      "INVALID_FORMAT",
      `Too many layout_grids at ${context}.layout_grids (max ${MAX_FRAME_LAYOUT_GRIDS})`,
      { context },
    );
  }
  if (raw.length > 0 && nodeKind !== "frame") {
    return fail("INVALID_FORMAT", `Only frame nodes may define layout_grids (${context})`, {
      context,
    });
  }
  const seenIds = new Set<string>();
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    const gCtx = `${context}.layout_grids[${i}]`;
    if (!isPlainObject(item)) {
      return fail("INVALID_TYPE", `Expected object at ${gCtx}`, { context: gCtx });
    }
    const idErr = checkIdShape(item.id, `${gCtx}.id`);
    if (idErr) return idErr;
    const idStr = (item.id as { value: string }).value;
    if (seenIds.has(idStr)) {
      return fail("DUPLICATE_ID", `Duplicate layout grid id "${idStr}" at ${gCtx}`, { id: idStr });
    }
    seenIds.add(idStr);
    if (typeof item.visible !== "boolean") {
      return fail("INVALID_TYPE", `Expected boolean at ${gCtx}.visible`, { context: gCtx });
    }
    if (item.kind === "square") {
      const size = item.size;
      if (!isFiniteNumber(size) || size < MIN_SQUARE_GRID_SIZE || size > MAX_SQUARE_GRID_SIZE) {
        return fail("INVALID_FORMAT", `Invalid square size at ${gCtx}.size`, { context: gCtx });
      }
      continue;
    }
    if (item.kind !== "columns" && item.kind !== "rows") {
      return fail("INVALID_TYPE", `Invalid layout grid kind at ${gCtx}.kind`, { context: gCtx });
    }
    if (
      typeof item.count !== "number" ||
      !Number.isInteger(item.count) ||
      item.count < 1 ||
      item.count > MAX_LAYOUT_GRID_COLUMNS
    ) {
      return fail("INVALID_FORMAT", `Invalid column count at ${gCtx}.count`, { context: gCtx });
    }
    for (const scalar of ["margin", "gutter"] as const) {
      const val = item[scalar];
      if (!isFiniteNumber(val) || val < 0 || val > MAX_COORDINATE) {
        return fail("INVALID_FORMAT", `Invalid ${scalar} at ${gCtx}.${scalar}`, { context: gCtx });
      }
    }
  }
  return null;
}

function validateBaselineGrid(
  raw: unknown,
  nodeKind: string,
  context: string,
): ValidationError | null {
  if (raw === undefined || raw === null) return null;
  if (!isPlainObject(raw)) {
    return fail("INVALID_TYPE", `Expected object at ${context}.baseline_grid`, { context });
  }
  if (nodeKind !== "frame") {
    return fail("INVALID_FORMAT", `Only frame nodes may define baseline_grid (${context})`, {
      context,
    });
  }
  if (!isFiniteNumber(raw.offset) || raw.offset < 0 || raw.offset > MAX_COORDINATE) {
    return fail("INVALID_FORMAT", `Invalid offset at ${context}.baseline_grid.offset`, {
      context,
    });
  }
  if (!isFiniteNumber(raw.step) || raw.step <= 0 || raw.step > MAX_COORDINATE) {
    return fail("INVALID_FORMAT", `Invalid step at ${context}.baseline_grid.step`, {
      context,
    });
  }
  if (typeof raw.visible !== "boolean") {
    return fail("INVALID_TYPE", `Expected boolean at ${context}.baseline_grid.visible`, {
      context,
    });
  }
  if (raw.typography_token_id !== undefined && raw.typography_token_id !== null) {
    const tidErr = checkIdShape(raw.typography_token_id, `${context}.baseline_grid.typography_token_id`);
    if (tidErr) return tidErr;
  }
  return null;
}

export function validateTextBody(raw: unknown, context = "node"): ValidationError | null {
  if (!isPlainObject(raw)) {
    return fail("INVALID_TYPE", `Expected object at ${context}.text`, { context });
  }
  if (typeof raw.characters !== "string") {
    return fail("INVALID_TYPE", `Expected string at ${context}.text.characters`, { context });
  }
  if (typeof raw.font_size !== "number" || !Number.isFinite(raw.font_size) || raw.font_size <= 0) {
    return fail("INVALID_TYPE", `Expected positive number at ${context}.text.font_size`, {
      context,
    });
  }
  if (typeof raw.font_id !== "string" || raw.font_id.length === 0) {
    return fail("INVALID_TYPE", `Expected non-empty string at ${context}.text.font_id`, {
      context,
    });
  }
  const runsIssue = textRunsIssue(raw);
  if (runsIssue) return fail("INVALID_FORMAT", `${context}.${runsIssue}`, { context });
  return null;
}

/** What `count` finds in the texts of the pages and components of a raw document. */
function countInTexts(pages: unknown, components: unknown, of: (text: TextBody | undefined) => number): number {
  let count = 0;
  for (const owners of [pages, components]) {
    for (const owner of Array.isArray(owners) ? owners : []) {
      const nodes = isPlainObject(owner) && Array.isArray(owner.nodes) ? owner.nodes : [];
      for (const node of nodes) if (isPlainObject(node)) count += of(node.text as TextBody | undefined);
    }
  }
  return count;
}

function validateDocumentStructure(raw: unknown): ValidationError | null {
  if (!isPlainObject(raw)) {
    return fail("INVALID_TYPE", "Document must be an object");
  }
  if (!isPlainObject(raw.manifest)) {
    return fail("INVALID_TYPE", "Document.manifest must be an object");
  }
  const m = raw.manifest;
  if (typeof m.format_version !== "number" || !Number.isInteger(m.format_version)) {
    return fail("INVALID_TYPE", "manifest.format_version must be an integer");
  }
  const requiredFeaturesRead = readRequiredFeatures(
    (m as Record<string, unknown>).required_features,
  );
  if (!requiredFeaturesRead.ok) {
    return fail("INVALID_TYPE", requiredFeaturesRead.message);
  }
  const unsupportedFeatures = listUnsupportedFeatures(requiredFeaturesRead.features);
  if (unsupportedFeatures.length > 0) {
    const notice = createNewerFormatNotice({
      formatVersion: typeof m.format_version === "number" ? m.format_version : undefined,
      requiredFeatures: requiredFeaturesRead.features,
    });
    return fail("UNSUPPORTED_VERSION", `Unsupported required features: ${unsupportedFeatures.join(", ")}. ${notice.message}`, {
      ...notice,
      version: m.format_version,
    });
  }
  if (m.format_version !== FORMAT_VERSION) {
    const newer = typeof m.format_version === "number" && m.format_version > FORMAT_VERSION;
    const notice = newer
      ? createNewerFormatNotice({
          formatVersion: m.format_version,
          requiredFeatures: requiredFeaturesRead.features,
        })
      : null;
    return fail(
      "UNSUPPORTED_VERSION",
      notice
        ? `Unsupported format version: ${m.format_version}. ${notice.message}`
        : `Unsupported format version: ${m.format_version}`,
      notice
        ? { ...notice, version: m.format_version }
        : { version: m.format_version, requiredFeatures: requiredFeaturesRead.features }
    );
  }
  const docIdErr = checkIdShape(m.document_id, "manifest.document_id");
  if (docIdErr) return docIdErr;
  const projIdErr = checkIdShape(m.project_id, "manifest.project_id");
  if (projIdErr) return projIdErr;

  if (
    typeof m.title !== "string" ||
    typeof m.created_at !== "string" ||
    typeof m.updated_at !== "string"
  ) {
    return fail("INVALID_TYPE", "manifest title/timestamps must be strings");
  }
  if (m.active_branch !== null && typeof m.active_branch !== "string") {
    return fail("INVALID_TYPE", "manifest.active_branch must be string or null");
  }
  if (
    m.artwork_theme !== undefined &&
    m.artwork_theme !== null &&
    m.artwork_theme !== "light" &&
    m.artwork_theme !== "dark"
  ) {
    return fail("INVALID_TYPE", "manifest.artwork_theme must be 'light', 'dark', or null");
  }
  const languageErr = languageError(m.language, "manifest.language");
  if (languageErr) return fail("INVALID_FORMAT", languageErr);
  if (m.site !== undefined && m.site !== null) {
    const siteErr = siteShapeError(m.site, "manifest.site");
    if (siteErr) return fail("INVALID_FORMAT", siteErr);
  }
  const rangeErr = breakpointsError(m.breakpoints);
  if (rangeErr) {
    return fail("INVALID_FORMAT", rangeErr, { context: "manifest.breakpoints" });
  }
  if (typeof m.revision !== "number" || !Number.isSafeInteger(m.revision) || m.revision < 0) {
    return fail("INVALID_TYPE", "manifest.revision must be a non-negative safe integer");
  }
  if (!Array.isArray(m.pages)) {
    return fail("INVALID_TYPE", "manifest.pages must be an array");
  }
  for (let pi = 0; pi < m.pages.length; pi++) {
    const p = m.pages[pi];
    if (!isPlainObject(p)) {
      return fail("INVALID_TYPE", `manifest.pages[${pi}] must be an object`);
    }
    const pageIdErr = checkIdShape(p.id, `manifest.pages[${pi}].id`);
    if (pageIdErr) return pageIdErr;
    if (typeof p.name !== "string") {
      return fail("INVALID_TYPE", `manifest.pages[${pi}].name must be a string`);
    }
    if (!Array.isArray(p.nodes)) {
      return fail("INVALID_TYPE", `manifest.pages[${pi}].nodes must be an array`);
    }
    for (let ni = 0; ni < p.nodes.length; ni++) {
      const nodeErr = validateNodeStructure(p.nodes[ni], `manifest.pages[${pi}].nodes[${ni}]`);
      if (nodeErr) return nodeErr;
    }
    if (!Array.isArray(p.ordered_root_ids)) {
      return fail("INVALID_TYPE", `manifest.pages[${pi}].ordered_root_ids must be an array`);
    }
    for (let ri = 0; ri < p.ordered_root_ids.length; ri++) {
      const rErr = checkIdShape(
        p.ordered_root_ids[ri],
        `manifest.pages[${pi}].ordered_root_ids[${ri}]`
      );
      if (rErr) return rErr;
    }
    if (p.sections !== undefined && p.sections !== null) {
      if (!Array.isArray(p.sections)) {
        return fail("INVALID_TYPE", `manifest.pages[${pi}].sections must be an array`);
      }
      for (let si = 0; si < p.sections.length; si++) {
        const s = p.sections[si];
        if (!isPlainObject(s)) {
          return fail("INVALID_TYPE", `manifest.pages[${pi}].sections[${si}] must be an object`);
        }
        const secIdErr = checkIdShape(s.id, `manifest.pages[${pi}].sections[${si}].id`);
        if (secIdErr) return secIdErr;
        if (typeof s.name !== "string" || s.name.trim().length === 0) {
          return fail(
            "INVALID_TYPE",
            `manifest.pages[${pi}].sections[${si}].name must be a non-empty string`
          );
        }
        if (!Array.isArray(s.frame_ids)) {
          return fail(
            "INVALID_TYPE",
            `manifest.pages[${pi}].sections[${si}].frame_ids must be an array`
          );
        }
        for (let fi = 0; fi < s.frame_ids.length; fi++) {
          const fErr = checkIdShape(
            s.frame_ids[fi],
            `manifest.pages[${pi}].sections[${si}].frame_ids[${fi}]`
          );
          if (fErr) return fErr;
        }
      }
    }
    if (p.export_areas !== undefined && p.export_areas !== null) {
      if (!Array.isArray(p.export_areas)) {
        return fail("INVALID_TYPE", `manifest.pages[${pi}].export_areas must be an array`);
      }
      for (let ai = 0; ai < p.export_areas.length; ai++) {
        const area = p.export_areas[ai];
        const areaCtx = `manifest.pages[${pi}].export_areas[${ai}]`;
        if (!isPlainObject(area)) {
          return fail("INVALID_TYPE", `${areaCtx} must be an object`);
        }
        const areaIdErr = checkIdShape(area.id, `${areaCtx}.id`);
        if (areaIdErr) return areaIdErr;
        if (
          typeof area.name !== "string" ||
          area.name.trim().length === 0 ||
          area.name.trim().length > 80
        ) {
          return fail(
            "INVALID_TYPE",
            `${areaCtx}.name must be a non-empty string of at most 80 characters`
          );
        }
        if (!isPlainObject(area.rect)) {
          return fail("INVALID_TYPE", `${areaCtx}.rect must be an object`);
        }
        const rect = area.rect as Record<string, unknown>;
        for (const field of ["x", "y", "width", "height"]) {
          const value = rect[field];
          if (typeof value !== "number" || !Number.isFinite(value)) {
            return fail("INVALID_TYPE", `${areaCtx}.rect.${field} must be a finite number`);
          }
          if (Math.abs(value) > MAX_COORDINATE) {
            return fail(
              "NONFINITE_GEOMETRY",
              `${areaCtx}.rect.${field} exceeds the coordinate limit`
            );
          }
        }
        if ((rect.width as number) <= 0 || (rect.height as number) <= 0) {
          return fail("INVALID_DIMENSION", `${areaCtx}.rect width and height must be positive`);
        }
        if (area.export_settings !== undefined) {
          const rowsErr = exportRowsError(area.export_settings, `${areaCtx}.export_settings`);
          if (rowsErr) return fail("INVALID_FORMAT", rowsErr, { context: areaCtx });
        }
      }
    }
    if (p.prototype !== undefined && p.prototype !== null) {
      const protoErr = validatePrototypeShape(p.prototype, `manifest.pages[${pi}].prototype`);
      if (protoErr) return fail("INVALID_TYPE", protoErr);
    }
    const pageGuideErr = guidesError(p.guides, `manifest.pages[${pi}]`);
    if (pageGuideErr) return fail("INVALID_FORMAT", pageGuideErr);
    if (p.canvas_color !== undefined) {
      const canvasErr = canvasColorError(p.canvas_color, `manifest.pages[${pi}].canvas_color`);
      if (canvasErr) return fail("INVALID_TYPE", canvasErr);
    }
    if (p.modes !== undefined && p.modes !== null) {
      const modesErr = modeMapShapeError(p.modes);
      if (modesErr) return fail("INVALID_TYPE", `manifest.pages[${pi}].modes ${modesErr}`);
    }
    const languageErr = languageError(p.language, `manifest.pages[${pi}].language`);
    if (languageErr) return fail("INVALID_FORMAT", languageErr);
    if (p.web !== undefined && p.web !== null) {
      const webErr = pageWebShapeError(p.web, `manifest.pages[${pi}].web`);
      if (webErr) return fail("INVALID_FORMAT", webErr);
    }
  }

  if (!Array.isArray(raw.tokens)) {
    return fail("INVALID_TYPE", "document.tokens must be an array");
  }
  for (let ti = 0; ti < raw.tokens.length; ti++) {
    const t = raw.tokens[ti];
    if (!isPlainObject(t)) {
      return fail("INVALID_TYPE", `tokens[${ti}] must be an object`);
    }
    const tidErr = checkIdShape(t.id, `tokens[${ti}].id`);
    if (tidErr) return tidErr;
    if (typeof t.name !== "string") {
      return fail("INVALID_TYPE", `tokens[${ti}].name must be a string`);
    }
    if (!isPlainObject(t.kind) || typeof t.kind.kind !== "string" || !VALID_TOKEN_KINDS.has(t.kind.kind)) {
      return fail("INVALID_TYPE", `tokens[${ti}].kind is invalid`);
    }
    if (t.alias !== null) {
      const aliasErr = checkIdShape(t.alias, `tokens[${ti}].alias`);
      if (aliasErr) return aliasErr;
    }
    if (t.modes !== undefined && t.modes !== null) {
      if (!isPlainObject(t.modes)) {
        return fail("INVALID_TYPE", `tokens[${ti}].modes must be an object`);
      }
      for (const k of Object.keys(t.modes)) {
        if (k !== "light" && k !== "dark") {
          return fail("INVALID_TYPE", `tokens[${ti}].modes has invalid key '${k}'`);
        }
      }
    }
    if (t.tier !== undefined && t.tier !== null && !isTokenTier(t.tier)) {
      return fail("INVALID_TYPE", `tokens[${ti}].tier must be base, semantic, or component`);
    }
    if (t.extensions !== undefined && t.extensions !== null && !isPlainObject(t.extensions)) {
      return fail("INVALID_TYPE", `tokens[${ti}].extensions must be an object`);
    }
    if (t.collection !== undefined && t.collection !== null) {
      const collectionErr = checkIdShape(t.collection, `tokens[${ti}].collection`);
      if (collectionErr) return collectionErr;
    }
    const listedErr = tokenListFieldsError(t);
    if (listedErr) return fail("INVALID_TYPE", `tokens[${ti}].${listedErr}`);
  }
  if (raw.token_collections !== undefined) {
    if (!Array.isArray(raw.token_collections)) return fail("INVALID_TYPE", "document.token_collections must be an array");
    for (const [ci, collection] of raw.token_collections.entries()) {
      if (!isPlainObject(collection)) return fail("INVALID_TYPE", `token_collections[${ci}] must be an object`);
      const cidErr = checkIdShape(collection.id, `token_collections[${ci}].id`);
      if (cidErr) return cidErr;
      const named = collectionFieldsError(collection);
      if (named) return fail("INVALID_TYPE", `token_collections[${ci}].${named}`);
    }
  }

  if (raw.styles !== undefined) {
    if (!Array.isArray(raw.styles)) return fail("INVALID_TYPE", "document.styles must be an array");
    for (const [si, style] of raw.styles.entries()) {
      const wrong = styleShapeError(style);
      if (wrong) return fail("INVALID_TYPE", `styles[${si}] ${wrong}`);
      const sidErr = checkIdShape((style as { id?: unknown }).id, `styles[${si}].id`);
      if (sidErr) return sidErr;
    }
  }

  if (!Array.isArray(raw.components)) {
    return fail("INVALID_TYPE", "document.components must be an array");
  }
  for (let ci = 0; ci < raw.components.length; ci++) {
    const c = raw.components[ci];
    if (!isPlainObject(c)) {
      return fail("INVALID_TYPE", `components[${ci}] must be an object`);
    }
    const cidErr = checkIdShape(c.id, `components[${ci}].id`);
    if (cidErr) return cidErr;
    if (typeof c.name !== "string") {
      return fail("INVALID_TYPE", `components[${ci}].name must be a string`);
    }
    const rootErr = checkIdShape(c.root_node_id, `components[${ci}].root_node_id`);
    if (rootErr) return rootErr;
    if (!Array.isArray(c.nodes)) {
      return fail("INVALID_TYPE", `components[${ci}].nodes must be an array`);
    }
    for (let ni = 0; ni < c.nodes.length; ni++) {
      const nodeErr = validateNodeStructure(c.nodes[ni], `components[${ci}].nodes[${ni}]`);
      if (nodeErr) return nodeErr;
    }
    const componentRuns = componentRunsIssue(c);
    if (componentRuns) return fail("INVALID_FORMAT", `components[${ci}].${componentRuns}`);
    if (
      !Array.isArray(c.overrides_whitelist) ||
      !c.overrides_whitelist.every((item) => typeof item === "string")
    ) {
      return fail("INVALID_TYPE", `components[${ci}].overrides_whitelist must be string[]`);
    }
    if (c.group != null && typeof c.group !== "string") {
      return fail("INVALID_TYPE", `components[${ci}].group must be string or null`);
    }
    if (
      c.locked_overrides !== undefined &&
      (!Array.isArray(c.locked_overrides) || !c.locked_overrides.every((item) => typeof item === "string"))
    ) {
      return fail("INVALID_TYPE", `components[${ci}].locked_overrides must be string[]`);
    }
    if (c.update_by_hand !== undefined && c.update_by_hand !== true) {
      return fail("INVALID_TYPE", `components[${ci}].update_by_hand must be true when present`);
    }
    if (c.variant_axes != null) {
      if (!Array.isArray(c.variant_axes)) {
        return fail("INVALID_TYPE", `components[${ci}].variant_axes must be an array`);
      }
      for (let ai = 0; ai < c.variant_axes.length; ai++) {
        const axis = c.variant_axes[ai];
        if (!isPlainObject(axis) || typeof axis.name !== "string" || !Array.isArray(axis.values)) {
          return fail("INVALID_TYPE", `components[${ci}].variant_axes[${ai}] is malformed`);
        }
        if (!axis.values.every((v) => typeof v === "string")) {
          return fail("INVALID_TYPE", `components[${ci}].variant_axes[${ai}].values must be string[]`);
        }
        if (axis.default_value != null && typeof axis.default_value !== "string") {
          return fail("INVALID_TYPE", `components[${ci}].variant_axes[${ai}].default_value must be string`);
        }
        if (axis.switch_on !== undefined && typeof axis.switch_on !== "string") {
          return fail("INVALID_TYPE", `components[${ci}].variant_axes[${ai}].switch_on must be string`);
        }
      }
    }
    if (c.variants != null) {
      if (!Array.isArray(c.variants)) {
        return fail("INVALID_TYPE", `components[${ci}].variants must be an array`);
      }
      for (let vi = 0; vi < c.variants.length; vi++) {
        const variant = c.variants[vi];
        if (!isPlainObject(variant) || !isPlainObject(variant.combination)) {
          return fail("INVALID_TYPE", `components[${ci}].variants[${vi}] is malformed`);
        }
        for (const [k, v] of Object.entries(variant.combination)) {
          if (typeof v !== "string") {
            return fail(
              "INVALID_TYPE",
              `components[${ci}].variants[${vi}].combination.${k} must be string`
            );
          }
        }
        if (variant.properties !== undefined && !isPlainObject(variant.properties)) {
          return fail(
            "INVALID_TYPE",
            `components[${ci}].variants[${vi}].properties must be an object`
          );
        }
      }
    }
    if (c.properties != null) {
      if (!Array.isArray(c.properties)) {
        return fail("INVALID_TYPE", `components[${ci}].properties must be an array`);
      }
      for (let pi = 0; pi < c.properties.length; pi++) {
        const prop = c.properties[pi];
        const pctx = `components[${ci}].properties[${pi}]`;
        if (!isPlainObject(prop)) {
          return fail("INVALID_TYPE", `${pctx} must be an object`);
        }
        if (typeof prop.name !== "string") {
          return fail("INVALID_TYPE", `${pctx}.name must be a string`);
        }
        if (prop.type !== "boolean" && prop.type !== "text" && prop.type !== "select" && prop.type !== "instance") {
          return fail("INVALID_TYPE", `${pctx}.type must be boolean, text, select, or instance`);
        }
        if (prop.id !== undefined && typeof prop.id !== "string") {
          return fail("INVALID_TYPE", `${pctx}.id must be a string`);
        }
        for (const list of ["targets", "preferred"] as const) {
          const value = prop[list];
          if (value !== undefined && (!Array.isArray(value) || !value.every((item) => typeof item === "string"))) {
            return fail("INVALID_TYPE", `${pctx}.${list} must be string[]`);
          }
        }
        if (prop.type === "boolean") {
          if (typeof prop.default !== "boolean") {
            return fail("INVALID_TYPE", `${pctx}.default must be a boolean`);
          }
        } else if (typeof prop.default !== "string") {
          return fail("INVALID_TYPE", `${pctx}.default must be a string`);
        }
        if (prop.options !== undefined) {
          if (!Array.isArray(prop.options) || !prop.options.every((o) => typeof o === "string")) {
            return fail("INVALID_TYPE", `${pctx}.options must be string[]`);
          }
        }
        if (prop.target !== undefined && typeof prop.target !== "string") {
          return fail("INVALID_TYPE", `${pctx}.target must be a string`);
        }
      }
    }
    if (
      c.nested_properties !== undefined &&
      (!Array.isArray(c.nested_properties) || !c.nested_properties.every((path) => typeof path === "string"))
    ) {
      return fail("INVALID_TYPE", `components[${ci}].nested_properties must be string[]`);
    }
    if (c.slots != null) {
      if (!Array.isArray(c.slots)) {
        return fail("INVALID_TYPE", `components[${ci}].slots must be an array`);
      }
      for (let si = 0; si < c.slots.length; si++) {
        const slot = c.slots[si];
        const sctx = `components[${ci}].slots[${si}]`;
        if (!isPlainObject(slot)) {
          return fail("INVALID_TYPE", `${sctx} must be an object`);
        }
        if (typeof slot.name !== "string") {
          return fail("INVALID_TYPE", `${sctx}.name must be a string`);
        }
        const sidErr = checkIdShape(slot.node_id, `${sctx}.node_id`);
        if (sidErr) return sidErr;
        for (const field of ["id", "description"] as const) {
          if (slot[field] !== undefined && typeof slot[field] !== "string") {
            return fail("INVALID_TYPE", `${sctx}.${field} must be a string`);
          }
        }
        if (slot.preferred !== undefined) {
          if (!Array.isArray(slot.preferred)) return fail("INVALID_TYPE", `${sctx}.preferred must be an array`);
          for (let at = 0; at < slot.preferred.length; at++) {
            const bad = checkIdShape(slot.preferred[at], `${sctx}.preferred[${at}]`);
            if (bad) return bad;
          }
        }
        if (!Array.isArray(slot.allowed_kinds) || slot.allowed_kinds.length === 0) {
          return fail("INVALID_TYPE", `${sctx}.allowed_kinds must be a non-empty string[]`);
        }
        for (const kind of slot.allowed_kinds) {
          if (typeof kind !== "string" || !VALID_NODE_KINDS.has(kind)) {
            return fail("INVALID_TYPE", `${sctx}.allowed_kinds has invalid node kind`);
          }
        }
        if (slot.allowed_components !== undefined) {
          if (!Array.isArray(slot.allowed_components)) {
            return fail("INVALID_TYPE", `${sctx}.allowed_components must be an array`);
          }
          for (let aci = 0; aci < slot.allowed_components.length; aci++) {
            const cid = checkIdShape(slot.allowed_components[aci], `${sctx}.allowed_components[${aci}]`);
            if (cid) return cid;
          }
        }
        for (const boundField of ["min", "max"] as const) {
          const val = slot[boundField];
          if (val !== undefined) {
            if (typeof val !== "number" || !Number.isInteger(val) || val < 0) {
              return fail("INVALID_TYPE", `${sctx}.${boundField} must be a non-negative integer`);
            }
          }
        }
        if (
          typeof slot.min === "number" &&
          typeof slot.max === "number" &&
          slot.min > slot.max
        ) {
          return fail("INVALID_TYPE", `${sctx}.min cannot exceed max`);
        }
      }
    }
  }

  const deprecationError = validateDeprecations(raw.components);
  if (deprecationError) return deprecationError;
  const setsError = componentSetsIssue(raw.component_sets, raw.components as Component[]);
  if (setsError) return fail("INVALID_FORMAT", setsError, { context: "document.component_sets" });
  const libraryError = validateLibraryField(raw.library);
  if (libraryError) return libraryError;
  if (raw.export_presets !== undefined) {
    const presetsError = exportPresetsError(raw.export_presets, "document.export_presets");
    if (presetsError) return fail("INVALID_FORMAT", presetsError, { context: "document.export_presets" });
  }
  const fontsError = projectFontsError(raw.fonts);
  if (fontsError) return fail("INVALID_FORMAT", fontsError, { context: "document.fonts" });
  const scriptError = scriptFontsError(raw.script_fonts);
  if (scriptError) return fail("INVALID_FORMAT", scriptError, { context: "document.script_fonts" });
  const animatedError = animatedPicturesError(raw.animated_pictures);
  if (animatedError) return fail("INVALID_FORMAT", animatedError, { context: "document.animated_pictures" });
  if (countInTexts(m.pages, raw.components, (text) => runsOf(text).length) > MAX_RUNS_PER_DOCUMENT) {
    return fail("INVALID_FORMAT", `the texts of a document have at most ${MAX_RUNS_PER_DOCUMENT} ranges together`);
  }
  if (countInTexts(m.pages, raw.components, (text) => listItemsOf(text).length) > MAX_LIST_ITEMS_PER_DOCUMENT) {
    return fail("INVALID_FORMAT", `the texts of a document have at most ${MAX_LIST_ITEMS_PER_DOCUMENT} list items together`);
  }
  return validateQualityReviewsField(raw.quality_reviews);
}

function validateQualityReviewsField(value: unknown): ValidationError | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) return fail("INVALID_TYPE", "document.quality_reviews must be an array");
  if (value.length > MAX_QUALITY_REVIEWS) {
    return fail("INVALID_TYPE", `document.quality_reviews has more than ${MAX_QUALITY_REVIEWS} entries`);
  }
  const seen = new Set<string>();
  for (let i = 0; i < value.length; i += 1) {
    const entry = value[i];
    const ctx = `document.quality_reviews[${i}]`;
    if (!isPlainObject(entry)) return fail("INVALID_TYPE", `${ctx} must be an object`);
    for (const key of ["rule", "fingerprint", "actor", "at"] as const) {
      if (typeof entry[key] !== "string" || (entry[key] as string).length === 0 || (entry[key] as string).length > 512) {
        return fail("INVALID_TYPE", `${ctx}.${key} must be a non-empty string up to 512 characters`);
      }
    }
    if (!isPlainObject(entry.node_id) || typeof entry.node_id.value !== "string") {
      return fail("INVALID_TYPE", `${ctx}.node_id must be an id`);
    }
    const key = `${entry.rule as string}\u0000${entry.node_id.value}`;
    if (seen.has(key)) return fail("INVALID_TYPE", `${ctx} repeats rule ${entry.rule as string} for node ${entry.node_id.value}`);
    seen.add(key);
  }
  return null;
}

function validateDeprecations(components: unknown): ValidationError | null {
  if (!Array.isArray(components)) return null;
  const ids = new Set<string>();
  for (const component of components) {
    if (isPlainObject(component) && isPlainObject(component.id) && typeof component.id.value === "string") {
      ids.add(component.id.value);
    }
  }
  for (let index = 0; index < components.length; index += 1) {
    const component = components[index];
    if (!isPlainObject(component) || component.deprecation == null) continue;
    const deprecation = component.deprecation;
    const ctx = `components[${index}].deprecation`;
    if (!isPlainObject(deprecation)) return fail("INVALID_TYPE", `${ctx} must be an object`);
    if (typeof deprecation.message !== "string" || deprecation.message.trim().length === 0 || deprecation.message.length > 500) {
      return fail("INVALID_TYPE", `${ctx}.message must be a non-empty string up to 500 characters`);
    }
    if (typeof deprecation.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(deprecation.date)) {
      return fail("INVALID_TYPE", `${ctx}.date must be YYYY-MM-DD`);
    }
    if (deprecation.replacement_id != null) {
      if (!isPlainObject(deprecation.replacement_id) || typeof deprecation.replacement_id.value !== "string") {
        return fail("INVALID_TYPE", `${ctx}.replacement_id must be an id or null`);
      }
      const replacement = deprecation.replacement_id.value;
      const self = isPlainObject(component.id) ? component.id.value : "";
      if (replacement === self || !ids.has(replacement)) {
        return fail("DANGLING_REFERENCE", `${ctx}.replacement_id ${replacement} is missing or self`, {
          id: replacement,
        });
      }
    }
  }
  return null;
}

function validateLibraryField(library: unknown): ValidationError | null {
  if (library == null) return null;
  if (!isPlainObject(library) || !Array.isArray(library.releases)) {
    return fail("INVALID_TYPE", "document.library.releases must be an array");
  }
  const seen = new Set<string>();
  for (let ri = 0; ri < library.releases.length; ri += 1) {
    const release = library.releases[ri];
    const ctx = `document.library.releases[${ri}]`;
    if (!isPlainObject(release)) return fail("INVALID_TYPE", `${ctx} must be an object`);
    if (typeof release.version !== "string" || release.version.length === 0) {
      return fail("INVALID_TYPE", `${ctx}.version must be a non-empty string`);
    }
    if (seen.has(release.version)) {
      return fail("INVALID_TYPE", `${ctx}.version duplicates ${release.version}`);
    }
    seen.add(release.version);
    if (typeof release.content_hash !== "string" || !/^[0-9a-f]{64}$/.test(release.content_hash)) {
      return fail("INVALID_TYPE", `${ctx}.content_hash must be 64 lowercase hex characters`);
    }
    if (!isPlainObject(release.manifest)) {
      return fail("INVALID_TYPE", `${ctx}.manifest must be an object`);
    }
    if (!Array.isArray(release.components)) {
      return fail("INVALID_TYPE", `${ctx}.components must be an array`);
    }
    const setsError = componentSetsIssue(release.component_sets, release.components as Component[]);
    if (setsError) return fail("INVALID_TYPE", `${ctx}: ${setsError}`);
  }
  if (library.pin != null) {
    if (typeof library.pin !== "string" || !seen.has(library.pin)) {
      return fail("INVALID_TYPE", "document.library.pin must name a published release");
    }
  }
  return null;
}

function checkScalarBound(
  nodeId: string,
  label: string,
  v: number,
  nonNegative: boolean
): ValidationError | null {
  if (!isFiniteNumber(v)) {
    return fail("NONFINITE_GEOMETRY", `Non-finite ${label} for node ${nodeId}`, {
      nodeId,
      field: label,
    });
  }
  if (nonNegative && v < 0) {
    return fail("INVALID_DIMENSION", `Negative ${label} for node ${nodeId}`, {
      nodeId,
      field: label,
    });
  }
  if (Math.abs(v) > MAX_COORDINATE) {
    return fail("INVALID_DIMENSION", `${label} exceeds MAX_COORDINATE for node ${nodeId}`, {
      nodeId,
      field: label,
      value: v,
    });
  }
  return null;
}

function validateGeometry(node: Node): ValidationError | null {
  const g = node.geometry;
  const geomFields: Array<[string, number, boolean]> = [
    ["x", g.x, false],
    ["y", g.y, false],
    ["width", g.width, true],
    ["height", g.height, true],
    ["rotation", g.rotation, false],
    ["min_x", node.min[0], true],
    ["min_y", node.min[1], true],
    ["max_x", node.max[0], true],
    ["max_y", node.max[1], true],
  ];
  for (const [label, v, nonNegative] of geomFields) {
    const err = checkScalarBound(node.id.value, label, v, nonNegative);
    if (err) return err;
  }
  if (node.min[0] > node.max[0] || node.min[1] > node.max[1]) {
    return fail("INVALID_DIMENSION", `min exceeds max for node ${node.id.value}`, {
      nodeId: node.id.value,
      field: "min/max",
    });
  }
  if (node.layout.kind !== "none") {
    const layoutFields: Array<[string, number]> = [
      ["layout.gap", node.layout.gap],
      ...(node.layout.kind === "wrap" || node.layout.kind === "grid"
        ? ([["layout.row_gap", node.layout.row_gap]] as Array<[string, number]>)
        : []),
      ["layout.padding.top", node.layout.padding.top],
      ["layout.padding.right", node.layout.padding.right],
      ["layout.padding.bottom", node.layout.padding.bottom],
      ["layout.padding.left", node.layout.padding.left],
    ];
    for (const [label, v] of layoutFields) {
      const isGap = label === "layout.gap" || label === "layout.row_gap";
      if (isGap) {
        // Gaps go to -1000 (`layout.space.1`); a grid refuses a negative one.
        if (!Number.isFinite(v)) {
          return fail("NONFINITE_GEOMETRY", `Non-finite ${label} for node ${node.id.value}`, {
            nodeId: node.id.value,
            field: label,
          });
        }
        if (node.layout.kind === "grid" && v < 0) {
          return fail("INVALID_DIMENSION", `${label} cannot be negative in a grid for node ${node.id.value}`, {
            nodeId: node.id.value,
            field: label,
            value: v,
          });
        }
        if (v < -1000 || v > MAX_COORDINATE) {
          return fail("INVALID_DIMENSION", `${label} is out of range for node ${node.id.value}`, {
            nodeId: node.id.value,
            field: label,
            value: v,
          });
        }
        continue;
      }
      const err = checkScalarBound(node.id.value, label, v, true);
      if (err) return err;
    }
    if (node.layout.kind === "grid") {
      const cols = node.layout.columns;
      if (!isFiniteNumber(cols)) {
        return fail("NONFINITE_GEOMETRY", `Non-finite layout.columns for node ${node.id.value}`, {
          nodeId: node.id.value,
          field: "layout.columns",
        });
      }
      if (!Number.isInteger(cols) || cols < 1 || cols > MAX_GRID_COLUMNS) {
        return fail(
          "INVALID_DIMENSION",
          `layout.columns must be 1..=${MAX_GRID_COLUMNS} for node ${node.id.value}`,
          { nodeId: node.id.value, field: "layout.columns", value: cols }
        );
      }
      const tracksErr = gridTracksError(node.layout, `node ${node.id.value}.layout`);
      if (tracksErr) return fail("INVALID_DIMENSION", tracksErr, { nodeId: node.id.value });
    }
  }
  if (node.paint.kind === "solid") {
    for (const [ch, v] of [
      ["paint.r", node.paint.r],
      ["paint.g", node.paint.g],
      ["paint.b", node.paint.b],
      ["paint.a", node.paint.a],
    ] as const) {
      if (!isFiniteNumber(v)) {
        return fail("NONFINITE_GEOMETRY", `Non-finite ${ch} for node ${node.id.value}`, {
          nodeId: node.id.value,
          field: ch,
        });
      }
      if (!Number.isInteger(v) || v < 0 || v > 255) {
        return fail("INVALID_DIMENSION", `Invalid channel ${ch} for node ${node.id.value}`, {
          nodeId: node.id.value,
          field: ch,
          value: v,
        });
      }
    }
  }
  const surfaceErr = validateSurfaceRaw(node.surface ?? null, `node ${node.id.value}`) ?? paintFieldsError(node, `node ${node.id.value}`)
    ?? fillFactorError(node, `node ${node.id.value}`);
  if (surfaceErr) {
    return fail("INVALID_FORMAT", surfaceErr, { nodeId: node.id.value });
  }
  if (node.export_settings !== undefined) {
    const rowsErr = exportRowsError(node.export_settings, `node ${node.id.value}.export_settings`);
    if (rowsErr) return fail("INVALID_FORMAT", rowsErr, { nodeId: node.id.value });
  }
  const shapeErr = shapeError(node.shape, node.kind, node.surface);
  if (shapeErr) {
    return fail("INVALID_FORMAT", `node ${node.id.value}: ${shapeErr}`, { nodeId: node.id.value });
  }
  const placementErr = placementError(node, `node ${node.id.value}`);
  if (placementErr) {
    return fail("INVALID_FORMAT", placementErr, { nodeId: node.id.value });
  }
  const spanErr = gridSpanError(node, `node ${node.id.value}`) ?? gridCellError(node, `node ${node.id.value}`);
  if (spanErr) {
    return fail("INVALID_FORMAT", spanErr, { nodeId: node.id.value });
  }
  const itemErr = layoutItemError(node, `node ${node.id.value}`);
  if (itemErr) {
    return fail("INVALID_FORMAT", itemErr, { nodeId: node.id.value });
  }
  const sizeErr = ownSizeError(node, `node ${node.id.value}`);
  if (sizeErr) {
    return fail("INVALID_FORMAT", sizeErr, { nodeId: node.id.value });
  }
  const elementErr = elementError(node.kind, node.element, `node ${node.id.value}`);
  if (elementErr) {
    return fail("INVALID_FORMAT", elementErr, { nodeId: node.id.value });
  }
  const linkErr = layerLinkError(node.link, `node ${node.id.value}`);
  if (linkErr) return fail("INVALID_FORMAT", linkErr, { nodeId: node.id.value });
  const accessibilityErr = accessibilityError(node.kind, node.accessibility, `node ${node.id.value}`);
  if (accessibilityErr) {
    return fail("INVALID_FORMAT", accessibilityErr, { nodeId: node.id.value });
  }
  const overrideErr = widthOverridesError(node, `node ${node.id.value}`);
  if (overrideErr) {
    return fail("INVALID_FORMAT", overrideErr, { nodeId: node.id.value });
  }
  // The values of an override pass the same checks as the base values they replace.
  for (const override of node.width_overrides ?? []) {
    const effective: Node = { ...applyWidthOverride(node, override.set), width_overrides: null };
    const effectiveErr = validateGeometry(effective);
    if (effectiveErr) {
      return { ...effectiveErr, message: `width override: ${effectiveErr.message}` };
    }
  }
  return null;
}

type VisitState = "visiting" | "visited";

function validateNodeGraph(
  nodes: Node[],
  roots: Id[],
  componentIds: Set<string>,
  scopeLabel: string
): ValidationError | null {
  const nodesById = new Map<string, Node>();
  for (const node of nodes) {
    nodesById.set(node.id.value, node);
  }

  for (const node of nodes) {
    const geomErr = validateGeometry(node);
    if (geomErr) return geomErr;

    if (node.parent_id) {
      if (node.parent_id.value === node.id.value) {
        return fail("HIERARCHY_CYCLE", `Node ${node.id.value} cannot be its own parent`, {
          id: node.id.value,
        });
      }
      if (!nodesById.has(node.parent_id.value)) {
        return fail(
          "DANGLING_REFERENCE",
          `Dangling parent_id ${node.parent_id.value} on node ${node.id.value} in ${scopeLabel}`,
          { id: node.parent_id.value, nodeId: node.id.value }
        );
      }
    }

    const seenChildren = new Set<string>();
    for (const childId of node.children) {
      if (childId.value === node.id.value) {
        return fail("HIERARCHY_CYCLE", `Node ${node.id.value} cannot be its own child`, {
          id: node.id.value,
        });
      }
      if (!nodesById.has(childId.value)) {
        return fail(
          "DANGLING_REFERENCE",
          `Dangling child reference ${childId.value} in node ${node.id.value}`,
          { id: childId.value, nodeId: node.id.value }
        );
      }
      if (seenChildren.has(childId.value)) {
        return fail(
          "AMBIGUOUS_PARENT_CHILD",
          `Duplicate child ${childId.value} in node ${node.id.value}`,
          { id: childId.value, nodeId: node.id.value }
        );
      }
      seenChildren.add(childId.value);
    }

    if (node.component_ref && !componentIds.has(node.component_ref.value)) {
      return fail(
        "DANGLING_REFERENCE",
        `Dangling component_ref ${node.component_ref.value} on node ${node.id.value}`,
        { id: node.component_ref.value, nodeId: node.id.value }
      );
    }
  }

  const seenRoots = new Set<string>();
  for (const rootId of roots) {
    if (seenRoots.has(rootId.value)) {
      return fail("AMBIGUOUS_PARENT_CHILD", `Duplicate root ${rootId.value} in ${scopeLabel}`, {
        id: rootId.value,
      });
    }
    seenRoots.add(rootId.value);
    if (!nodesById.has(rootId.value)) {
      return fail("DANGLING_REFERENCE", `Dangling root reference ${rootId.value} in ${scopeLabel}`, {
        id: rootId.value,
      });
    }
  }

  const reachable = new Set<string>();
  const visiting = new Set<string>();
  const walkReachable = (id: Id, depth: number): ValidationError | null => {
    if (depth > MAX_NODE_DEPTH) {
      return fail("DEPTH_EXCEEDED", `Node depth exceeds maximum (${MAX_NODE_DEPTH})`, {
        depth,
        id: id.value,
      });
    }
    if (visiting.has(id.value)) {
      return fail("HIERARCHY_CYCLE", `Cycle detected in node hierarchy at ${id.value}`, {
        id: id.value,
      });
    }
    const node = nodesById.get(id.value);
    if (!node) {
      return fail("DANGLING_REFERENCE", `Dangling reference ${id.value} in ${scopeLabel}`, {
        id: id.value,
      });
    }
    if (reachable.has(id.value)) {
      return fail(
        "AMBIGUOUS_PARENT_CHILD",
        `Node ${id.value} is reachable from multiple parents or roots`,
        { id: id.value }
      );
    }
    visiting.add(id.value);
    reachable.add(id.value);
    for (const childId of node.children) {
      const childErr = walkReachable(childId, depth + 1);
      if (childErr) return childErr;
    }
    visiting.delete(id.value);
    return null;
  };

  for (const rootId of roots) {
    const err = walkReachable(rootId, 0);
    if (err) return err;
  }

  for (const rootId of roots) {
    const rootNode = nodesById.get(rootId.value);
    if (rootNode && rootNode.parent_id !== null) {
      return fail(
        "AMBIGUOUS_PARENT_CHILD",
        `Root node ${rootId.value} cannot have parent_id ${rootNode.parent_id.value}`,
        { id: rootId.value, parentId: rootNode.parent_id.value }
      );
    }
  }

  // Check unreachable subgraphs for `children` cycles (seeded with reachable as visited).
  const childrenState = new Map<string, VisitState>();
  for (const id of reachable) {
    childrenState.set(id, "visited");
  }
  const checkChildrenCycles = (id: string, depth: number): ValidationError | null => {
    if (depth > MAX_NODE_DEPTH) {
      return fail("DEPTH_EXCEEDED", `Node depth exceeds maximum (${MAX_NODE_DEPTH})`, {
        depth,
        id,
      });
    }
    const st = childrenState.get(id);
    if (st === "visiting") {
      return fail("HIERARCHY_CYCLE", `Disconnected cycle detected at ${id}`, { id });
    }
    if (st === "visited") return null;
    childrenState.set(id, "visiting");
    const node = nodesById.get(id);
    if (node) {
      for (const childId of node.children) {
        const err = checkChildrenCycles(childId.value, depth + 1);
        if (err) return err;
      }
    }
    childrenState.set(id, "visited");
    return null;
  };
  for (const node of nodes) {
    if (!childrenState.has(node.id.value)) {
      const err = checkChildrenCycles(node.id.value, 0);
      if (err) return err;
    }
  }

  // Check all `parent_id` chains for cycles.
  const parentState = new Map<string, VisitState>();
  for (const node of nodes) {
    if (parentState.has(node.id.value)) continue;
    let current: string | null = node.id.value;
    const chain: string[] = [];
    while (current !== null) {
      const st = parentState.get(current);
      if (st === "visiting") {
        return fail("HIERARCHY_CYCLE", `Cycle detected in parent_id chain at ${current}`, {
          id: current,
        });
      }
      if (st === "visited") break;
      parentState.set(current, "visiting");
      chain.push(current);
      current = nodesById.get(current)?.parent_id?.value ?? null;
    }
    for (const id of chain) {
      parentState.set(id, "visited");
    }
  }

  return null;
}

function validateStrictNodeGraph(nodes: Node[], roots: Id[]): ValidationError | null {
  const nodesById = new Map<string, Node>();
  for (const node of nodes) {
    nodesById.set(node.id.value, node);
  }
  const childToParent = new Map<string, string>();
  for (const node of nodes) {
    for (const child of node.children) {
      if (childToParent.has(child.value)) {
        return fail("AMBIGUOUS_PARENT_CHILD", `Node ${child.value} appears under multiple parents`, {
          id: child.value,
        });
      }
      childToParent.set(child.value, node.id.value);
      const childNode = nodesById.get(child.value);
      if (!childNode || childNode.parent_id?.value !== node.id.value) {
        return fail(
          "AMBIGUOUS_PARENT_CHILD",
          `Asymmetric parent_id for child ${child.value} under ${node.id.value}`,
          { id: child.value, expectedParent: node.id.value }
        );
      }
    }
  }
  const rootSet = new Set(roots.map((r) => r.value));
  for (const rootId of roots) {
    const rootNode = nodesById.get(rootId.value);
    if (rootNode && rootNode.parent_id !== null) {
      return fail(
        "AMBIGUOUS_PARENT_CHILD",
        `Root node ${rootId.value} cannot have parent_id ${rootNode.parent_id.value}`,
        { id: rootId.value, parentId: rootNode.parent_id.value }
      );
    }
  }
  for (const node of nodes) {
    if (node.parent_id) {
      if (childToParent.get(node.id.value) !== node.parent_id.value) {
        return fail(
          "AMBIGUOUS_PARENT_CHILD",
          `Parent ${node.parent_id.value} does not list child ${node.id.value}`,
          { id: node.id.value, parentId: node.parent_id.value }
        );
      }
    } else if (!rootSet.has(node.id.value)) {
      return fail("AMBIGUOUS_PARENT_CHILD", `Orphan node ${node.id.value} is not in roots`, {
        id: node.id.value,
      });
    }
  }
  return null;
}

export function validate(document: Document): ValidationResult<Document> {
  const structErr = validateDocumentStructure(document);
  if (structErr) {
    return { ok: false, error: structErr };
  }

  // K07: only the byte length is needed here. Sorting every object's keys (what `toJson` adds to
  // the wire shape) cannot change the length, so it is skipped: validation runs on every preview
  // and every commit.
  const byteLen = utf8ByteLength(JSON.stringify(documentToRustWire(document)));
  if (byteLen > MAX_DOCUMENT_BYTES) {
    return {
      ok: false,
      error: fail("OVERSIZED", `Document exceeds maximum size (${byteLen} bytes)`, {
        bytes: byteLen,
      }),
    };
  }

  const seenIds = new Set<string>();
  function addId(id: Id): ValidationError | null {
    if (!isValidId(id.value)) {
      return fail("INVALID_ID", `Invalid id "${id.value}"`, { id: id.value });
    }
    if (seenIds.has(id.value)) {
      return fail("DUPLICATE_ID", `Duplicate id ${id.value}`, { id: id.value });
    }
    seenIds.add(id.value);
    return null;
  }

  const manifest = document.manifest;
  const manifestErr = addId(manifest.document_id);
  if (manifestErr) return { ok: false, error: manifestErr };
  const manifestErr2 = addId(manifest.project_id);
  if (manifestErr2) return { ok: false, error: manifestErr2 };

  for (const page of manifest.pages) {
    const pageErr = addId(page.id);
    if (pageErr) return { ok: false, error: pageErr };
    for (const node of page.nodes) {
      const nodeErr = addId(node.id);
      if (nodeErr) return { ok: false, error: nodeErr };
    }
    for (const section of page.sections ?? []) {
      const secErr = addId(section.id);
      if (secErr) return { ok: false, error: secErr };
    }
    for (const area of page.export_areas ?? []) {
      const areaErr = addId(area.id);
      if (areaErr) return { ok: false, error: areaErr };
    }
    for (const link of page.prototype?.links ?? []) {
      const linkErr = addId(link.id);
      if (linkErr) return { ok: false, error: linkErr };
    }
  }

  for (const token of [...document.tokens, ...(document.token_collections ?? []), ...(document.styles ?? []), ...(document.component_sets ?? [])]) {
    const tokenErr = addId(token.id);
    if (tokenErr) return { ok: false, error: tokenErr };
  }

  const rangeIds = new Set<string>();
  for (const range of manifest.breakpoints ?? []) {
    const rangeErr = addId(range.id);
    if (rangeErr) return { ok: false, error: rangeErr };
    rangeIds.add(range.id.value);
  }
  for (const node of [...manifest.pages.flatMap((p) => p.nodes), ...document.components.flatMap((c) => c.nodes)]) {
    const unknown = unknownRangeError(node, rangeIds, `node ${node.id.value}`);
    if (unknown) return { ok: false, error: fail("DANGLING_REFERENCE", unknown, { nodeId: node.id.value }) };
  }

  const componentIds = new Set<string>();
  for (const component of document.components) {
    const compErr = addId(component.id);
    if (compErr) return { ok: false, error: compErr };
    componentIds.add(component.id.value);
    for (const node of component.nodes) {
      const nodeErr = addId(node.id);
      if (nodeErr) return { ok: false, error: nodeErr };
    }
  }

  for (const page of manifest.pages) {
    const graphErr = validateNodeGraph(
      page.nodes,
      page.ordered_root_ids,
      componentIds,
      `page ${page.id.value}`
    );
    if (graphErr) return { ok: false, error: graphErr };
    const protoRefErr = validatePrototypeRefs(page);
    if (protoRefErr) return { ok: false, error: fail("INVALID_TYPE", protoRefErr) };
    if (page.sections && page.sections.length > 0) {
      const nodesById = new Map(page.nodes.map((node) => [node.id.value, node]));
      const assignedFrames = new Set<string>();
      for (const section of page.sections) {
        for (const frameId of section.frame_ids) {
          const node = nodesById.get(frameId.value);
          if (!node) {
            return {
              ok: false,
              error: fail(
                "DANGLING_REFERENCE",
                `Section ${section.id.value} references missing node ${frameId.value}`,
                { sectionId: section.id.value, frameId: frameId.value }
              ),
            };
          }
          if (node.kind !== "frame") {
            return {
              ok: false,
              error: fail(
                "INVALID_TYPE",
                `Section ${section.id.value} can only group frame nodes, got ${node.kind}`,
                { sectionId: section.id.value, frameId: frameId.value }
              ),
            };
          }
          if (assignedFrames.has(frameId.value)) {
            return {
              ok: false,
              error: fail(
                "AMBIGUOUS_PARENT_CHILD",
                `Frame ${frameId.value} is assigned to multiple sections on page ${page.id.value}`,
                { sectionId: section.id.value, frameId: frameId.value }
              ),
            };
          }
          assignedFrames.add(frameId.value);
        }
      }
    }
  }

  for (const component of document.components) {
    const compGraphErr = validateNodeGraph(
      component.nodes,
      [component.root_node_id],
      componentIds,
      `component ${component.id.value}`
    );
    if (compGraphErr) return { ok: false, error: compGraphErr };
  }

  const tokErr = validateTokensAndBindings(
    document.tokens,
    manifest.pages,
    document.components
  );
  if (tokErr) return { ok: false, error: tokErr };
  const libraryErr = validateTokenLibrary(document);
  if (libraryErr) return { ok: false, error: libraryErr };
  const modesErr = validateModes(document);
  if (modesErr) return { ok: false, error: modesErr };
  const stylesErr = validateStyles(document);
  if (stylesErr) return { ok: false, error: stylesErr };
  const variantTokensErr = validateVariantTokens(document);
  if (variantTokensErr) return { ok: false, error: variantTokensErr };

  const compErr = validateComponents(document.components, document.tokens);
  if (!compErr.ok) {
    return {
      ok: false,
      error: fail(
        "INVALID_FORMAT",
        compErr.message,
        compErr.cycle
          ? {
              chain: compErr.cycle.chain.map((id) => id.value),
              edges: compErr.cycle.edges.map((edge) => ({
                from: edge.from.value,
                to: edge.to.value,
                via: edge.via,
                node_id: edge.node_id?.value ?? null,
                slot_name: edge.slot_name ?? null,
              })),
            }
          : undefined
      ),
    };
  }

  // A value of an instance may not put a component inside itself; layers of components are checked above.
  for (const page of manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind !== "instance" || !node.component_ref) continue;
      const cycle = swapCycleIssue(node.component_ref.value, node.overrides, document.components);
      if (cycle) return { ok: false, error: fail("INVALID_FORMAT", `node ${node.id.value}: ${cycle}`, { nodeId: node.id.value }) };
    }
  }

  const slotErr = validateDocumentSlots(document);
  if (!slotErr.ok) {
    return {
      ok: false,
      error: fail("INVALID_FORMAT", slotErr.message),
    };
  }

  return { ok: true, value: document };
}

export function validateStrict(document: Document): ValidationResult<Document> {
  const base = validate(document);
  if (!base.ok) return base;
  for (const page of document.manifest.pages) {
    const err = validateStrictNodeGraph(page.nodes, page.ordered_root_ids);
    if (err) return { ok: false, error: err };
    const surfaceErr = surfaceGraphError(page.nodes);
    if (surfaceErr) return { ok: false, error: fail("INVALID_FORMAT", surfaceErr) };
  }
  for (const component of document.components) {
    const err = validateStrictNodeGraph(component.nodes, [component.root_node_id]);
    if (err) return { ok: false, error: err };
    const surfaceErr = surfaceGraphError(component.nodes);
    if (surfaceErr) return { ok: false, error: fail("INVALID_FORMAT", surfaceErr) };
  }
  for (const release of document.library?.releases ?? []) {
    for (const component of release.components) {
      const err = validateStrictNodeGraph(component.nodes, [component.root_node_id]);
      if (err) return { ok: false, error: err };
    }
  }
  return { ok: true, value: document };
}

/**
 * K07 stage 2: the checks of [`validate`] that read one node's own fields and nothing else (the
 * shape of the node and its numeric bounds). The command service uses it to accept an edit that
 * only touches such fields on a few nodes without walking the whole document; anything that
 * fails here falls back to [`validateStrict`] on the whole document, which then reports the error.
 */
export function nodePassesLocalChecks(node: Node): boolean {
  return validateNodeStructure(node, "node") === null && validateGeometry(node) === null;
}

/** UTF-8 byte length of the JSON of one value, as [`validate`] counts the document. */
export function wireValueByteLength(value: unknown): number {
  return utf8ByteLength(JSON.stringify(value) ?? "");
}

/** UTF-8 byte length of the wire form of one node (`nodeToRustWire`). */
export function nodeWireByteLength(node: Node): number {
  return wireValueByteLength(nodeToRustWire(node));
}

/** The size [`validate`] compares with `MAX_DOCUMENT_BYTES`. */
export function documentWireByteLength(document: DocumentSnapshot): number {
  return wireValueByteLength(documentToRustWire(document));
}

function ok<T>(value: T): ValidationResult<T> {
  return { ok: true, value };
}

function err<T>(error: ValidationError): ValidationResult<T> {
  return { ok: false, error };
}

/**
 * The Rust wire form of one node: the shape `toJson` writes for it and the engine's incremental
 * patch path (`patchFrame`) expects for a changed field. Layout, paint and surface differ from
 * the TypeScript shape, so a patch must not send the raw TypeScript values (D07).
 */
export function nodeToRustWire(node: DeepReadonly<Node>): Record<string, unknown> {
  const wire: Record<string, unknown> = {
    id: node.id.value,
    kind: node.kind,
    name: node.name,
    parent_id: node.parent_id ? node.parent_id.value : null,
    children: node.children.map((id) => id.value),
    visible: node.visible,
    locked: node.locked,
    geometry: node.geometry,
    layout: layoutToRustWire(node.layout),
    size_mode: node.size_mode,
    min: node.min,
    max: node.max,
    paint: paintToRustWire(node.paint),
    asset_ref: node.asset_ref,
    component_ref: node.component_ref ? node.component_ref.value : null,
    overrides: node.overrides,
    semantic_role: node.semantic_role,
  };
  if (node.text != null) {
    wire.text = node.text;
  }
  if (node.token_bindings != null) {
    const tb: Record<string, string> = {};
    for (const prop of TOKEN_BINDING_PROPERTIES) {
      const ref = node.token_bindings[prop];
      if (ref != null) tb[prop] = ref.value;
    }
    if (Object.keys(tb).length > 0) {
      wire.token_bindings = tb;
    }
  }
  if (node.modes && Object.keys(node.modes).length > 0) wire.modes = node.modes;
  if (node.style) wire.style = node.style;
  if (node.effect_style) wire.effect_style = node.effect_style;
  if (node.variant_tokens && Object.keys(node.variant_tokens).length > 0) wire.variant_tokens = node.variant_tokens;
  if (node.variant != null) {
    wire.variant = node.variant;
  }
  if (node.slot != null) {
    wire.slot = node.slot;
  }
  if (node.layout_grids != null && node.layout_grids.length > 0) {
    wire.layout_grids = node.layout_grids.map((grid) =>
      grid.kind === "square"
        ? { id: grid.id.value, kind: grid.kind, size: grid.size, visible: grid.visible }
        : {
            id: grid.id.value,
            kind: grid.kind,
            count: grid.count,
            margin: grid.margin,
            gutter: grid.gutter,
            visible: grid.visible,
          },
    );
  }
  if (node.guides != null && node.guides.length > 0) wire.guides = guidesToWire(node.guides);
  if (node.baseline_grid != null) {
    const bg: Record<string, unknown> = {
      offset: node.baseline_grid.offset,
      step: node.baseline_grid.step,
      visible: node.baseline_grid.visible,
    };
    if (node.baseline_grid.typography_token_id != null) {
      bg.typography_token_id = node.baseline_grid.typography_token_id.value;
    }
    wire.baseline_grid = bg;
  }
  // Read only: `normalizedSurface` keeps the parts of the surface it is given, and the wire is only serialized.
  const surface = normalizedSurface(node.surface as NodeSurface | null | undefined);
  if (surface) wire.surface = surface;
  const placement = normalizedPlacement(node.placement as Placement | null | undefined);
  if (placement) wire.placement = placement;
  const gridSpan = normalizedGridSpan(node.grid_span);
  if (gridSpan) wire.grid_span = gridSpan;
  const stackOrder = normalizedStackOrder(node.stack_order);
  if (stackOrder !== undefined) wire.stack_order = stackOrder;
  const alignSelf = normalizedAlignSelf(node.align_self);
  if (alignSelf) wire.align_self = alignSelf;
  const margin = normalizedMargin(node.margin);
  if (margin) wire.margin = margin;
  if (normalizedKeepsSpace(node.keeps_space)) wire.keeps_space = true;
  const sizeRel = normalizedSizeRel(node.size_rel);
  if (sizeRel) wire.size_rel = sizeRel;
  const ownSize = normalizedOwnSize(node.own_size);
  if (ownSize) wire.own_size = ownSize;
  const gridCell = normalizedGridCell(node.grid_cell);
  if (gridCell) wire.grid_cell = gridCell;
  const element = normalizedElement(node.element);
  if (element) wire.element = element;
  const link = normalizedLayerLink(node.link);
  if (link) wire.link = link;
  const accessibility = normalizedAccessibility(node.accessibility);
  if (accessibility) wire.accessibility = accessibility;
  const widthOverrides = normalizedWidthOverrides(node.width_overrides as WidthOverride[] | null | undefined);
  if (widthOverrides) {
    wire.width_overrides = widthOverrides.map((o) => ({
      range_ids: o.range_ids.map((id) => id.value),
      set: o.set.layout ? { ...o.set, layout: layoutToRustWire(o.set.layout) } : o.set,
    }));
  }
  if (node.opacity != null) wire.opacity = node.opacity;
  if (node.fill_color_opacity != null) wire.fill_color_opacity = node.fill_color_opacity;
  if (node.clip_content === false) wire.clip_content = false;
  if (node.icon != null) wire.icon = node.icon;
  if (node.export_settings?.length) wire.export_settings = normalizedExportRows(node.export_settings as ExportRow[]);
  if (node.shape != null) wire.shape = node.shape;
  return wire;
}

/// Rust fixture JSON is the internal write contract. The in-memory model stays
/// internally tagged (`{ value }`, `{ kind }`). `toJson` writes the Rust shape;
/// reads accept that shape and the existing TypeScript JSON.
function documentToRustWire(document: DocumentSnapshot): Record<string, unknown> {
  const wireNode = nodeToRustWire;
  const manifestWire: Record<string, unknown> = {
    format_version: document.manifest.format_version,
    document_id: document.manifest.document_id.value,
    project_id: document.manifest.project_id.value,
    title: document.manifest.title,
    created_at: document.manifest.created_at,
    updated_at: document.manifest.updated_at,
    pages: document.manifest.pages.map((page) => {
      const pw: Record<string, unknown> = {
        id: page.id.value,
        name: page.name,
        nodes: page.nodes.map(wireNode),
        ordered_root_ids: page.ordered_root_ids.map((id) => id.value),
      };
      if (page.sections && page.sections.length > 0) {
        pw.sections = page.sections.map((section) => ({
          id: section.id.value,
          name: section.name,
          frame_ids: section.frame_ids.map((id) => id.value),
        }));
      }
      if (page.export_areas && page.export_areas.length > 0) {
        pw.export_areas = page.export_areas.map((area) => ({
          id: area.id.value,
          name: area.name,
          rect: {
            x: area.rect.x,
            y: area.rect.y,
            width: area.rect.width,
            height: area.rect.height,
          },
          ...(area.export_settings?.length ? { export_settings: normalizedExportRows(area.export_settings) } : {}),
        }));
      }
      if (page.guides && page.guides.length > 0) pw.guides = guidesToWire(page.guides);
      if (page.canvas_color) {
        const { r, g, b, a } = page.canvas_color;
        pw.canvas_color = { r, g, b, a };
      }
      if (page.modes && Object.keys(page.modes).length > 0) pw.modes = page.modes;
      if (page.language !== undefined) pw.language = page.language;
      const web = wirePageWeb(page.web);
      if (web) pw.web = web;
      if (page.prototype && (page.prototype.start_frame_id || page.prototype.links.length > 0)) {
        pw.prototype = {
          ...(page.prototype.start_frame_id
            ? { start_frame_id: page.prototype.start_frame_id.value }
            : {}),
          links: page.prototype.links.map((link) => ({
            id: link.id.value,
            source_node_id: link.source_node_id.value,
            trigger: link.trigger,
            target_frame_id: link.target_frame_id.value,
            ...(link.delay_ms !== undefined ? { delay_ms: link.delay_ms } : {}),
            ...linkActionFields(link),
            ...(link.variant_change
              ? {
                  variant_change: {
                    instance_node_id: link.variant_change.instance_node_id.value,
                    values: { ...link.variant_change.values },
                  },
                }
              : {}),
          })),
        };
      }
      return pw;
    }),
    active_branch: document.manifest.active_branch,
    revision: document.manifest.revision,
  };
  if (document.manifest.artwork_theme != null) {
    manifestWire.artwork_theme = document.manifest.artwork_theme;
  }
  if (document.manifest.language !== undefined) manifestWire.language = document.manifest.language;
  const site = normalizeSite(document.manifest.site);
  if (site) manifestWire.site = site;
  if (document.manifest.breakpoints && document.manifest.breakpoints.length > 0) {
    manifestWire.breakpoints = document.manifest.breakpoints.map((range) => ({
      id: range.id.value,
      name: range.name,
      min_width: range.min_width,
      max_width: range.max_width,
    }));
  }
  // Required features travel inside the document so that every load path (storage records, history,
  // recovery, sync) refuses it in a build that cannot keep the fields. Documents without such fields
  // keep their previous bytes.
  const gatedFeatures = declaredInDocument(computeRequiredFeatures(document));
  if (gatedFeatures.length > 0) manifestWire.required_features = gatedFeatures;
  const wire: Record<string, unknown> = {
    manifest: manifestWire,
    tokens: document.tokens.map((token) => {
      const tw: Record<string, unknown> = {
        id: token.id.value,
        name: token.name,
        kind: token.kind.kind,
        value: token.value,
        alias: token.alias ? token.alias.value : null,
      };
      if (token.modes != null) {
        const mw: Record<string, unknown> = {};
        if (token.modes.light !== undefined && token.modes.light !== null) {
          mw.light = token.modes.light;
        }
        if (token.modes.dark !== undefined && token.modes.dark !== null) {
          mw.dark = token.modes.dark;
        }
        if (Object.keys(mw).length > 0) {
          tw.modes = mw;
        }
      }
      if (token.tier != null) {
        tw.tier = token.tier;
      }
      if (token.extensions != null && Object.keys(token.extensions).length > 0) {
        tw.extensions = token.extensions;
      }
      if (token.collection) tw.collection = token.collection.value;
      if (token.description != null) tw.description = token.description;
      if (token.scopes != null) tw.scopes = token.scopes;
      if (token.mode_values && Object.keys(token.mode_values).length > 0) tw.mode_values = token.mode_values;
      return tw;
    }),
    components: document.components.map((component) => {
      const cw: Record<string, unknown> = {
        id: component.id.value,
        name: component.name,
        root_node_id: component.root_node_id.value,
        nodes: component.nodes.map(wireNode),
        overrides_whitelist: component.overrides_whitelist,
      };
      if (component.group != null) {
        cw.group = component.group;
      }
      if (component.description !== undefined) cw.description = component.description;
      if (component.keywords !== undefined) cw.keywords = component.keywords;
      if (component.variant_axes != null) {
        cw.variant_axes = component.variant_axes.map((axis) => {
          const aw: Record<string, unknown> = {
            name: axis.name,
            values: axis.values,
          };
          if (axis.default_value != null) {
            aw.default_value = axis.default_value;
          }
          if (axis.switch_on !== undefined) aw.switch_on = axis.switch_on;
          return aw;
        });
      }
      if (component.variants != null) {
        cw.variants = component.variants.map((variant) => ({
          combination: variant.combination,
          properties: variant.properties,
        }));
      }
      if (component.properties != null && component.properties.length > 0) {
        cw.properties = component.properties.map((prop) => {
          const pw: Record<string, unknown> = {
            ...(prop.id !== undefined ? { id: prop.id } : {}),
            name: prop.name,
            type: prop.type,
            default: prop.default,
          };
          if (prop.options !== undefined) pw.options = prop.options;
          if (prop.target !== undefined) pw.target = prop.target;
          if (prop.targets !== undefined) pw.targets = prop.targets;
          if (prop.preferred !== undefined) pw.preferred = prop.preferred;
          return pw;
        });
      }
      if (component.slots != null && component.slots.length > 0) {
        cw.slots = component.slots.map((slot) => {
          const sw: Record<string, unknown> = {
            name: slot.name,
            node_id: slot.node_id.value,
            allowed_kinds: slot.allowed_kinds,
          };
          if (slot.allowed_components !== undefined) {
            sw.allowed_components = slot.allowed_components.map((id) => id.value);
          }
          if (slot.min !== undefined) sw.min = slot.min;
          if (slot.max !== undefined) sw.max = slot.max;
          if (slot.id !== undefined) sw.id = slot.id;
          if (slot.description !== undefined) sw.description = slot.description;
          if (slot.preferred !== undefined) sw.preferred = slot.preferred.map((id) => id.value);
          return sw;
        });
      }
      if (component.nested_properties != null && component.nested_properties.length > 0) {
        cw.nested_properties = component.nested_properties;
      }
      if (component.locked_overrides != null && component.locked_overrides.length > 0) {
        cw.locked_overrides = component.locked_overrides;
      }
      if (component.update_by_hand === true) {
        cw.update_by_hand = true;
      }
      if (component.deprecation != null) {
        cw.deprecation = {
          message: component.deprecation.message,
          date: component.deprecation.date,
          replacement_id: component.deprecation.replacement_id
            ? component.deprecation.replacement_id.value
            : null,
        };
      }
      return cw;
    }),
  };
  if (document.library != null) {
    const wireReleaseComponent = (component: DeepReadonly<Component>): Record<string, unknown> => {
      const shell = documentToRustWire({
        manifest: document.manifest,
        tokens: [],
        components: [component],
      });
      const wired = shell.components;
      if (!Array.isArray(wired) || !isPlainObject(wired[0])) return {};
      return wired[0];
    };
    const libraryWire: Record<string, unknown> = {
      releases: document.library.releases.map((release) => ({
        version: release.version,
        content_hash: release.content_hash,
        manifest: release.manifest,
        components: release.components.map(wireReleaseComponent),
        ...(release.component_sets?.length ? { component_sets: release.component_sets.map(wireComponentSet) } : {}),
      })),
    };
    if (document.library.pin) libraryWire.pin = document.library.pin;
    if (document.library.code_consistency != null) {
      libraryWire.code_consistency = document.library.code_consistency;
    }
    wire.library = libraryWire;
  }
  if (document.token_collections && document.token_collections.length > 0) {
    wire.token_collections = document.token_collections.map((collection) => ({
      id: collection.id.value,
      name: collection.name,
      ...(collection.description !== undefined ? { description: collection.description } : {}),
      ...(collection.modes !== undefined ? { modes: collection.modes.map(({ id, name }) => ({ id, name })) } : {}),
      ...(collection.default_mode !== undefined ? { default_mode: collection.default_mode } : {}),
    }));
  }
  if (document.styles && document.styles.length > 0) {
    wire.styles = document.styles.map(({ id, ...style }) => ({ id: id.value, ...style }));
  }
  if (document.component_sets && document.component_sets.length > 0) {
    wire.component_sets = document.component_sets.map(wireComponentSet);
  }
  if (document.fonts && document.fonts.length > 0) {
    wire.fonts = document.fonts.map((font) => ({
      sha256: font.sha256,
      family: font.family,
      name: font.name,
      weight: font.weight,
      ...(font.weight_range ? { weight_range: [...font.weight_range] } : {}),
      license: font.license,
      source: { ...font.source },
    }));
  }
  if (document.script_fonts) wire.script_fonts = { ...document.script_fonts };
  if (document.animated_pictures && document.animated_pictures.length > 0) wire.animated_pictures = [...document.animated_pictures];
  if (document.export_presets && document.export_presets.length > 0) {
    wire.export_presets = normalizedExportPresets(document.export_presets as ExportPreset[]).map((preset) => ({ ...preset, id: preset.id.value }));
  }
  if (document.quality_reviews && document.quality_reviews.length > 0) {
    wire.quality_reviews = document.quality_reviews.map((review) => ({
      rule: review.rule,
      node_id: review.node_id.value,
      fingerprint: review.fingerprint,
      actor: review.actor,
      at: review.at,
    }));
  }
  return wire;
}

function wireComponentSet(set: DeepReadonly<ComponentSet>): Record<string, unknown> {
  return {
    id: set.id.value,
    name: set.name,
    axes: set.axes.map((axis) => ({
      name: axis.name,
      values: [...axis.values],
      ...(axis.switch_on !== undefined ? { switch_on: axis.switch_on } : {}),
      ...(axis.states !== undefined
        ? {
            states: {
              ...(axis.states.hover !== undefined ? { hover: axis.states.hover } : {}),
              ...(axis.states.focus !== undefined ? { focus: axis.states.focus } : {}),
              ...(axis.states.pressed !== undefined ? { pressed: axis.states.pressed } : {}),
              ...(axis.states.disabled !== undefined ? { disabled: axis.states.disabled } : {}),
            },
          }
        : {}),
    })),
    members: set.members.map((member) => ({ component_id: member.component_id.value, values: [...member.values] })),
    ...(set.width_axis !== undefined ? { width_axis: set.width_axis } : {}),
  };
}

/** Reads the sets of a file; their ids are plain strings there. The rules of a set are checked afterwards. */
function readRustSets(raw: unknown, context: string): ValidationResult<ComponentSet[]> {
  if (!Array.isArray(raw)) return err(fail("INVALID_TYPE", `${context} must be an array`));
  const sets: ComponentSet[] = [];
  for (const [index, entry] of raw.entries()) {
    const at = `${context}[${index}]`;
    if (!isPlainObject(entry) || !Array.isArray(entry.axes) || !Array.isArray(entry.members)) {
      return err(fail("INVALID_TYPE", `${at} needs axes and variants`));
    }
    const id = readRustId(entry.id, `${at}.id`);
    if (!id.ok) return id;
    const members: ComponentSet["members"] = [];
    for (const [position, member] of entry.members.entries()) {
      if (!isPlainObject(member) || !Array.isArray(member.values)) return err(fail("INVALID_TYPE", `${at}.members[${position}] needs values`));
      const component = readRustId(member.component_id, `${at}.members[${position}].component_id`);
      if (!component.ok) return component;
      members.push({ component_id: component.value, values: [...(member.values as string[])] });
    }
    const axes: ComponentSet["axes"] = [];
    for (const [axisIndex, axis] of (entry.axes as unknown[]).entries()) {
      if (!isPlainObject(axis) || !Array.isArray(axis.values)) return err(fail("INVALID_TYPE", `${at} has an axis without values`));
      let states: ComponentSet["axes"][number]["states"];
      if (axis.states !== undefined && axis.states !== null) {
        const stateAt = `${at}.axes[${axisIndex}].states`;
        if (!isPlainObject(axis.states)) return err(fail("INVALID_FORMAT", `${stateAt} must be an object`, { context: stateAt }));
        const read: NonNullable<ComponentSet["axes"][number]["states"]> = {};
        for (const key of ["hover", "focus", "pressed", "disabled"] as const) {
          const value = axis.states[key];
          if (value === undefined || value === null) continue;
          if (typeof value !== "string") return err(fail("INVALID_FORMAT", `set '${entry.name}': axis '${axis.name}' has the state '${key}' with a value that is not text`, { context: `${stateAt}.${key}` }));
          read[key] = value;
        }
        for (const key of Object.keys(axis.states)) {
          if (!(["hover", "focus", "pressed", "disabled"] as string[]).includes(key)) {
            return err(fail("INVALID_FORMAT", `set '${entry.name}': axis '${axis.name}' has the unknown state '${key}'`, { context: stateAt }));
          }
        }
        states = read;
      }
      axes.push({
        name: axis.name as string,
        values: [...(axis.values as string[])],
        ...(axis.switch_on !== undefined && axis.switch_on !== null ? { switch_on: axis.switch_on as string } : {}),
        ...(states !== undefined ? { states } : {}),
      });
    }
    sets.push({
      id: id.value,
      name: entry.name as string,
      axes,
      members,
      ...(entry.width_axis !== undefined && entry.width_axis !== null ? { width_axis: entry.width_axis as string } : {}),
    });
  }
  return ok(sets);
}

/** The components in the form a file keeps them, so that a hash made now equals one made after reading the file. */
export function componentsAsStored(document: DocumentSnapshot): ValidationResult<Component[]> {
  const { manifest, tokens, components } = document;
  const wired = documentToRustWire({ manifest: { ...manifest, pages: [] }, tokens, components }).components as unknown[];
  const stored: Component[] = [];
  for (const [index, raw] of wired.entries()) {
    const component = readRustComponent(raw, index);
    if (!component.ok) return component;
    stored.push(component.value);
  }
  return ok(stored);
}

function layoutToRustWire(layout: DeepReadonly<Layout>): unknown {
  if (layout.kind === "none") return "none";
  if (layout.kind === "wrap") {
    return {
      wrap: {
        gap: layout.gap,
        row_gap: layout.row_gap,
        padding: layout.padding,
        align: layout.align,
        ...distributionField(layout),
        ...alignContentField(layout),
        ...reverseField(layout),
        ...stackingField(layout),
        ...(layout.baseline === true ? { baseline: true } : {}),
        ...strokesTakeSpaceField(layout),
      },
    };
  }
  if (layout.kind === "grid") {
    return {
      grid: {
        columns: layout.columns,
        gap: layout.gap,
        row_gap: layout.row_gap,
        padding: layout.padding,
        align: layout.align,
        ...gridTrackFields(layout),
        ...stackingField(layout),
        ...(layout.baseline === true ? { baseline: true } : {}),
        ...strokesTakeSpaceField(layout),
      },
    };
  }
  return {
    [layout.kind]: {
      gap: layout.gap,
      padding: layout.padding,
      align: layout.align,
      ...distributionField(layout),
      ...reverseField(layout),
      ...stackingField(layout),
      ...(layout.baseline === true ? { baseline: true } : {}),
      ...strokesTakeSpaceField(layout),
    },
  };
}

function paintToRustWire(paint: Paint): unknown {
  if (paint.kind === "none") return "none";
  return { solid: { r: paint.r, g: paint.g, b: paint.b, a: paint.a } };
}

function readRustWidthOverrides(raw: unknown, context: string): ValidationResult<WidthOverride[] | undefined> {
  if (raw === undefined || raw === null) return ok(undefined);
  const invalid = (message: string) => err<WidthOverride[] | undefined>(fail("INVALID_FORMAT", message, { context }));
  if (!Array.isArray(raw)) return invalid(`${context}.width_overrides must be an array.`);
  const typed: unknown[] = [];
  for (const [index, entry] of raw.entries()) {
    if (!isPlainObject(entry) || !Array.isArray(entry.range_ids) || !isPlainObject(entry.set)) {
      typed.push(entry);
      continue;
    }
    const ids: Id[] = [];
    for (const rawId of entry.range_ids) {
      const id = readRustId(rawId, `${context}.width_overrides[${index}].range_ids`);
      if (!id.ok) return id;
      ids.push(id.value);
    }
    let set: Record<string, unknown> = entry.set;
    if (set.layout !== undefined) {
      const layout = readRustLayout(set.layout, `${context}.width_overrides[${index}].set.layout`);
      if (!layout.ok) return layout;
      set = { ...set, layout: layout.value };
    }
    typed.push({ ...entry, range_ids: ids, set });
  }
  const shapeErr = widthOverridesError({ width_overrides: typed }, context);
  if (shapeErr) return invalid(shapeErr);
  return ok(normalizedWidthOverrides(typed as { range_ids: Id[]; set: WidthOverrideSet }[]));
}

function readRustId(raw: unknown, context: string): ValidationResult<Id> {
  if (typeof raw !== "string") {
    return err(fail("INVALID_FORMAT", `Unsupported id representation at ${context}`, { context }));
  }
  if (!isValidId(raw)) {
    return err(fail("INVALID_ID", `Invalid id "${raw}" at ${context}`, { context, id: raw }));
  }
  return ok({ value: raw });
}

function readRustIdOrNull(raw: unknown, context: string): ValidationResult<Id | null> {
  if (raw === null) return ok(null);
  if (raw === undefined) {
    return err(fail("INVALID_TYPE", `Missing ${context}`, { context }));
  }
  return readRustId(raw, context);
}

/** Guides as stored, with their ids as objects. What is not a known key stays out; values are checked later. */
function readRustGuides(raw: unknown, context: string): ValidationResult<Guide[] | undefined> {
  if (raw === undefined || raw === null) return ok(undefined);
  if (!Array.isArray(raw)) return err(fail("INVALID_TYPE", `${context}.guides must be an array`));
  const guides: Guide[] = [];
  for (const [index, entry] of raw.entries()) {
    const at = `${context}.guides[${index}]`;
    if (!isPlainObject(entry)) return err(fail("INVALID_TYPE", `${at} must be an object`));
    const id = readRustId(entry.id, `${at}.id`);
    if (!id.ok) return id;
    const { axis, position, locked, color } = entry;
    guides.push({
      id: id.value,
      axis,
      position,
      ...(locked !== undefined && locked !== null && locked !== false ? { locked } : {}),
      ...(color !== undefined && color !== null ? { color } : {}),
    } as Guide);
  }
  return ok(guides.length > 0 ? guides : undefined);
}

function readRustLayout(raw: unknown, context: string): ValidationResult<Layout> {
  if (raw === "none") return ok({ kind: "none" });
  if (!isPlainObject(raw) || typeof raw.kind === "string") {
    return err(
      fail("INVALID_FORMAT", `Unsupported layout representation at ${context}`, { context })
    );
  }
  const keys = Object.keys(raw);
  const matched = (["row", "column", "wrap", "grid"] as const).filter((k) =>
    Object.prototype.hasOwnProperty.call(raw, k)
  );
  if (matched.length !== 1 || keys.length !== 1) {
    return err(
      fail("INVALID_FORMAT", `Unsupported layout representation at ${context}`, { context })
    );
  }
  const kind = matched[0]!;
  const body = raw[kind];
  if (!isPlainObject(body) || !isPlainObject(body.padding)) {
    return err(fail("INVALID_TYPE", `Expected layout object at ${context}`, { context }));
  }
  if (typeof body.gap !== "number" || typeof body.align !== "string") {
    return err(fail("INVALID_TYPE", `Expected layout fields at ${context}`, { context }));
  }
  if ((kind === "wrap" || kind === "grid") && typeof body.row_gap !== "number") {
    return err(fail("INVALID_TYPE", `Expected layout.row_gap at ${context}`, { context }));
  }
  if (kind === "grid" && typeof body.columns !== "number") {
    return err(fail("INVALID_TYPE", `Expected layout.columns at ${context}`, { context }));
  }
  const paddingRaw = body.padding;
  for (const side of ["top", "right", "bottom", "left"]) {
    if (typeof paddingRaw[side] !== "number") {
      return err(fail("INVALID_TYPE", `Expected number at ${context}.padding.${side}`, { context }));
    }
  }
  const padding: Padding = {
    top: paddingRaw.top as number,
    right: paddingRaw.right as number,
    bottom: paddingRaw.bottom as number,
    left: paddingRaw.left as number,
  };
  const align = body.align as Alignment;
  const distributionErr = distributionError({ kind, distribute: body.distribute }, context);
  if (distributionErr) return err(fail("INVALID_TYPE", distributionErr, { context }));
  const alignContentErr = alignContentError({ kind, align_content: body.align_content }, context);
  if (alignContentErr) return err(fail("INVALID_TYPE", alignContentErr, { context }));
  const reverseErr = reverseError({ kind, reverse: body.reverse }, context);
  if (reverseErr) return err(fail("INVALID_TYPE", reverseErr, { context }));
  const stackingErr = stackingError({ kind, stacking: body.stacking }, context);
  if (stackingErr) return err(fail("INVALID_TYPE", stackingErr, { context }));
  const strokesErr = strokesTakeSpaceError(body, context);
  if (strokesErr) return err(fail("INVALID_TYPE", strokesErr, { context }));
  // Only `true` is stored; a stored `false` (never written) reads back as absent.
  const space = strokesTakeSpaceField(body);
  const baseline = body.baseline === true ? { baseline: true as const } : {};
  if (body.baseline !== undefined && body.baseline !== true && body.baseline !== false) {
    return err(fail("INVALID_TYPE", `Expected boolean at ${context}.baseline`, { context }));
  }
  if (kind === "wrap") {
    return ok({
      kind: "wrap",
      gap: body.gap,
      row_gap: body.row_gap as number,
      align,
      padding,
      ...distributionField(body),
      ...alignContentField(body),
      ...reverseField(body),
      ...stackingField(body),
      ...baseline,
      ...space,
    });
  }
  if (kind === "grid") {
    const tracksErr = gridTracksError({ ...body, kind }, context);
    if (tracksErr) return err(fail("INVALID_TYPE", tracksErr, { context }));
    return ok({
      kind: "grid",
      columns: body.columns as number,
      gap: body.gap,
      row_gap: body.row_gap as number,
      align,
      padding,
      ...gridTrackFields(body),
      ...stackingField(body),
      ...baseline,
      ...space,
    });
  }
  return ok({
    kind,
    gap: body.gap,
    align,
    padding,
    ...distributionField(body),
    ...reverseField(body),
    ...stackingField(body),
    ...baseline,
      ...space,
  });
}

function readRustPaint(raw: unknown, context: string): ValidationResult<Paint> {
  if (raw === "none") return ok({ kind: "none" });
  if (!isPlainObject(raw) || typeof raw.kind === "string" || !isPlainObject(raw.solid)) {
    return err(fail("INVALID_FORMAT", `Unsupported paint representation at ${context}`, { context }));
  }
  const solid = raw.solid;
  for (const ch of ["r", "g", "b", "a"]) {
    if (typeof solid[ch] !== "number") {
      return err(fail("INVALID_TYPE", `Expected number at ${context}.${ch}`, { context }));
    }
  }
  return ok({
    kind: "solid",
    r: solid.r as number,
    g: solid.g as number,
    b: solid.b as number,
    a: solid.a as number,
  });
}

function readRustNode(raw: unknown, context: string): ValidationResult<Node> {
  if (!isPlainObject(raw)) {
    return err(fail("INVALID_TYPE", `Node at ${context} must be an object`, { context }));
  }
  const id = readRustId(raw.id, `${context}.id`);
  if (!id.ok) return id;
  const parent = readRustIdOrNull(raw.parent_id, `${context}.parent_id`);
  if (!parent.ok) return parent;
  if (!Array.isArray(raw.children)) {
    return err(fail("INVALID_TYPE", `Expected array at ${context}.children`, { context }));
  }
  const children: Id[] = [];
  for (let i = 0; i < raw.children.length; i++) {
    const child = readRustId(raw.children[i], `${context}.children[${i}]`);
    if (!child.ok) return child;
    children.push(child.value);
  }
  const layout = readRustLayout(raw.layout, `${context}.layout`);
  if (!layout.ok) return layout;
  const paint = readRustPaint(raw.paint, `${context}.paint`);
  if (!paint.ok) return paint;
  let componentRef: Id | null = null;
  if (raw.component_ref !== null && raw.component_ref !== undefined) {
    const comp = readRustId(raw.component_ref, `${context}.component_ref`);
    if (!comp.ok) return comp;
    componentRef = comp.value;
  }
  const text = readOptionalTextBody(raw.text, context);
  if (!text.ok) return text;
  const tokenBindings = readOptionalRustTokenBindings(raw.token_bindings, context);
  if (!tokenBindings.ok) return tokenBindings;
  let variant: Record<string, string> | undefined;
  if (raw.variant !== undefined && raw.variant !== null) {
    if (!isPlainObject(raw.variant)) {
      return err(fail("INVALID_TYPE", `Expected object at ${context}.variant`, { context }));
    }
    variant = {};
    for (const [k, v] of Object.entries(raw.variant)) {
      if (typeof v !== "string") {
        return err(fail("INVALID_TYPE", `Expected string at ${context}.variant.${k}`, { context }));
      }
      variant[k] = v;
    }
  }
  let layoutGrids: FrameLayoutGrid[] | undefined;
  if (raw.layout_grids !== undefined && raw.layout_grids !== null) {
    if (!Array.isArray(raw.layout_grids)) {
      return err(fail("INVALID_TYPE", `Expected array at ${context}.layout_grids`, { context }));
    }
    layoutGrids = [];
    for (let gi = 0; gi < raw.layout_grids.length; gi += 1) {
      const rawGrid = raw.layout_grids[gi];
      const gCtx = `${context}.layout_grids[${gi}]`;
      if (!isPlainObject(rawGrid)) {
        return err(fail("INVALID_TYPE", `Expected object at ${gCtx}`, { context: gCtx }));
      }
      const gid = readRustId(rawGrid.id, `${gCtx}.id`);
      if (!gid.ok) return gid;
      layoutGrids.push(
        rawGrid.kind === "square"
          ? { id: gid.value, kind: "square", size: rawGrid.size as number, visible: rawGrid.visible as boolean }
          : {
              id: gid.value,
              kind: rawGrid.kind as TrackGrid["kind"],
              count: rawGrid.count as number,
              margin: rawGrid.margin as number,
              gutter: rawGrid.gutter as number,
              visible: rawGrid.visible as boolean,
            },
      );
    }
  }
  let baselineGrid: BaselineGrid | undefined;
  if (raw.baseline_grid !== undefined && raw.baseline_grid !== null) {
    if (!isPlainObject(raw.baseline_grid)) {
      return err(fail("INVALID_TYPE", `Expected object at ${context}.baseline_grid`, { context }));
    }
    let typoTokenId: Id | null | undefined;
    if (
      raw.baseline_grid.typography_token_id !== undefined &&
      raw.baseline_grid.typography_token_id !== null
    ) {
      const tid = readRustId(
        raw.baseline_grid.typography_token_id,
        `${context}.baseline_grid.typography_token_id`,
      );
      if (!tid.ok) return tid;
      typoTokenId = tid.value;
    }
    baselineGrid = {
      offset: raw.baseline_grid.offset as number,
      step: raw.baseline_grid.step as number,
      visible: raw.baseline_grid.visible as boolean,
      ...(typoTokenId !== undefined ? { typography_token_id: typoTokenId } : {}),
    };
  }
  const guides = readRustGuides(raw.guides, context);
  if (!guides.ok) return guides;
  let surface: NodeSurface | undefined;
  const paintErr = paintFieldsError(raw, context);
  if (paintErr) return err(fail("INVALID_FORMAT", paintErr, { context }));
  if (raw.surface !== undefined && raw.surface !== null) {
    const surfaceErr = validateSurfaceRaw(raw.surface, context);
    if (surfaceErr) return err(fail("INVALID_FORMAT", surfaceErr, { context }));
    surface = normalizedSurface(raw.surface as NodeSurface);
  }
  const iconErr = iconRecordError(raw.icon);
  if (iconErr) return err(fail("INVALID_FORMAT", `${context}.${iconErr}`, { context }));
  const shapeErr = shapeError(raw.shape, raw.kind as string, raw.surface);
  if (shapeErr) return err(fail("INVALID_FORMAT", `${context}.${shapeErr}`, { context }));
  const placementErr = placementError(raw, context);
  if (placementErr) return err(fail("INVALID_FORMAT", placementErr, { context }));
  const placement = normalizedPlacement(raw.placement as Placement | null | undefined);
  const spanErr = gridSpanError(raw, context);
  if (spanErr) return err(fail("INVALID_FORMAT", spanErr, { context }));
  const stackOrderErr = stackOrderError(raw.stack_order, context);
  if (stackOrderErr) return err(fail("INVALID_FORMAT", stackOrderErr, { context }));
  const stackOrder = normalizedStackOrder(raw.stack_order);
  const itemErr = layoutItemError(raw, context);
  if (itemErr) return err(fail("INVALID_FORMAT", itemErr, { context }));
  const alignSelf = normalizedAlignSelf(raw.align_self as AlignSelf | null | undefined);
  const margin = normalizedMargin(raw.margin as Margin | null | undefined);
  const keepsSpace = normalizedKeepsSpace(raw.keeps_space as boolean | null | undefined);
  const sizeRel = normalizedSizeRel(raw.size_rel as SizeRel | null | undefined);
  const gridSpan = normalizedGridSpan(raw.grid_span as GridSpan | null | undefined);
  const sizeErr = ownSizeError(raw, context);
  if (sizeErr) return err(fail("INVALID_FORMAT", sizeErr, { context }));
  const ownSize = normalizedOwnSize(raw.own_size);
  const cellErr = gridCellError(raw, context);
  if (cellErr) return err(fail("INVALID_FORMAT", cellErr, { context }));
  const gridCell = normalizedGridCell(raw.grid_cell as GridCell | null | undefined);
  const elementErr = elementError(raw.kind, raw.element, context);
  if (elementErr) return err(fail("INVALID_FORMAT", elementErr, { context }));
  const linkErr = layerLinkError(raw.link, context);
  if (linkErr) return err(fail("INVALID_FORMAT", linkErr, { context }));
  const element = normalizedElement(raw.element as ElementSettings | null | undefined);
  const link = normalizedLayerLink(raw.link as LayerLink | null | undefined);
  const accessibilityErr = accessibilityError(raw.kind, raw.accessibility, context);
  if (accessibilityErr) return err(fail("INVALID_FORMAT", accessibilityErr, { context }));
  const accessibility = normalizedAccessibility(raw.accessibility as AccessibilitySettings | null | undefined);
  const widthOverrides = readRustWidthOverrides(raw.width_overrides, context);
  if (!widthOverrides.ok) return widthOverrides;
  if (raw.export_settings !== undefined) {
    const rowsErr = exportRowsError(raw.export_settings, `${context}.export_settings`);
    if (rowsErr) return err(fail("INVALID_FORMAT", rowsErr, { context }));
  }
  return ok({
    id: id.value,
    kind: raw.kind as Node["kind"],
    name: raw.name as string,
    parent_id: parent.value,
    children,
    visible: raw.visible as boolean,
    locked: raw.locked as boolean,
    geometry: raw.geometry as Geometry,
    layout: layout.value,
    size_mode: raw.size_mode as Node["size_mode"],
    min: raw.min as [number, number],
    max: raw.max as [number, number],
    paint: paint.value,
    asset_ref: raw.asset_ref as string | null,
    component_ref: raw.component_ref === undefined ? (undefined as unknown as Id | null) : componentRef,
    overrides: raw.overrides as Record<string, unknown>,
    semantic_role: raw.semantic_role as string | null,
    text: text.value,
    ...(tokenBindings.value !== undefined ? { token_bindings: tokenBindings.value } : {}),
    ...(variant !== undefined ? { variant } : {}),
    ...(typeof raw.slot === "string" ? { slot: raw.slot } : {}),
    // Checked with the raw document, before this conversion.
    ...(raw.modes !== undefined && raw.modes !== null ? { modes: raw.modes as ModeMap } : {}),
    ...(typeof raw.style === "string" ? { style: raw.style } : {}),
    ...(typeof raw.effect_style === "string" ? { effect_style: raw.effect_style } : {}),
    ...(isPlainObject(raw.variant_tokens) && Object.keys(raw.variant_tokens).length > 0 ? { variant_tokens: raw.variant_tokens as Record<string, string> } : {}),
    ...(layoutGrids !== undefined && layoutGrids.length > 0 ? { layout_grids: layoutGrids } : {}),
    ...(guides.value !== undefined ? { guides: guides.value } : {}),
    ...(baselineGrid !== undefined ? { baseline_grid: baselineGrid } : {}),
    ...(surface !== undefined ? { surface } : {}),
    ...(placement !== undefined ? { placement } : {}),
    ...(gridSpan !== undefined ? { grid_span: gridSpan } : {}),
    ...(stackOrder !== undefined ? { stack_order: stackOrder } : {}),
    ...(alignSelf !== undefined ? { align_self: alignSelf } : {}),
    ...(margin !== undefined ? { margin } : {}),
    ...(keepsSpace !== undefined ? { keeps_space: keepsSpace } : {}),
    ...(sizeRel !== undefined ? { size_rel: sizeRel } : {}),
    ...(ownSize !== undefined ? { own_size: ownSize } : {}),
    ...(gridCell !== undefined ? { grid_cell: gridCell } : {}),
    ...(widthOverrides.value !== undefined ? { width_overrides: widthOverrides.value } : {}),
    // Kept as written: a value that is not valid has no effect (see opacity.ts).
    ...(raw.opacity !== undefined && raw.opacity !== null ? { opacity: raw.opacity as number } : {}),
    ...(raw.clip_content === false ? { clip_content: false } : {}),
    ...(raw.icon !== undefined && raw.icon !== null ? { icon: raw.icon as IconRef } : {}),
    ...(typeof raw.fill_color_opacity === "number" ? { fill_color_opacity: raw.fill_color_opacity } : {}),
    ...(raw.export_settings !== undefined ? { export_settings: normalizedExportRows(raw.export_settings as ExportRow[]) } : {}),
    ...(element !== undefined ? { element } : {}),
    ...(link !== undefined ? { link } : {}),
    ...(accessibility !== undefined ? { accessibility } : {}),
    ...(raw.shape !== undefined && raw.shape !== null ? { shape: raw.shape as LayerShape } : {}),
  });
}

function readOptionalRustTokenBindings(
  raw: unknown,
  context: string
): ValidationResult<TokenBindings | undefined> {
  if (raw === undefined || raw === null) return ok(undefined);
  if (!isPlainObject(raw)) {
    return err(fail("INVALID_TYPE", `Expected object at ${context}.token_bindings`, { context }));
  }
  const out: TokenBindings = {};
  for (const key of Object.keys(raw)) {
    if (!isTokenBindingProperty(key)) {
      return err(
        fail("INVALID_TYPE", `Unexpected key '${key}' at ${context}.token_bindings`, { context })
      );
    }
    const v = raw[key];
    if (v !== undefined && v !== null) {
      const id = readRustId(v, `${context}.token_bindings.${key}`);
      if (!id.ok) return id;
      out[key] = id.value;
    }
  }
  return ok(out);
}

function readOptionalTextBody(raw: unknown, context: string): ValidationResult<TextBody | null> {
  if (raw === undefined || raw === null) return ok(null);
  const textErr = validateTextBody(raw, context);
  if (textErr) return err(textErr);
  return ok({ ...(raw as Record<string, unknown>) } as TextBody);
}

function tokenListFieldsError(token: Record<string, unknown>): string | null {
  if (token.description !== undefined && token.description !== null && typeof token.description !== "string") return "description must be a string";
  const scopes = token.scopes;
  if (scopes !== undefined && scopes !== null && !(Array.isArray(scopes) && scopes.every((scope) => typeof scope === "string"))) {
    return "scopes must be a list of names";
  }
  if (token.mode_values !== undefined && token.mode_values !== null) {
    const wrong = modeValuesShapeError(token.mode_values);
    if (wrong) return `mode_values ${wrong}`;
  }
  return null;
}

function collectionFieldsError(collection: Record<string, unknown>): string | null {
  if (typeof collection.name !== "string") return "name must be a string";
  if (collection.modes !== undefined) {
    const wrong = modeListShapeError(collection.modes);
    if (wrong) return `modes ${wrong}`;
  }
  if (collection.default_mode !== undefined && typeof collection.default_mode !== "string") return "default_mode must be a string";
  return collection.description === undefined || typeof collection.description === "string" ? null : "description must be a string";
}

function readRustCollections(raw: unknown): ValidationResult<TokenCollection[]> {
  if (!Array.isArray(raw)) return err(fail("INVALID_TYPE", "document.token_collections must be an array"));
  const collections: TokenCollection[] = [];
  for (const [index, entry] of raw.entries()) {
    const context = `token_collections[${index}]`;
    if (!isPlainObject(entry)) return err(fail("INVALID_TYPE", `${context} must be an object`));
    const id = readRustId(entry.id, `${context}.id`);
    if (!id.ok) return id;
    const named = collectionFieldsError(entry);
    if (named) return err(fail("INVALID_TYPE", `${context}.${named}`));
    collections.push({
      id: id.value,
      name: entry.name as string,
      ...(entry.description !== undefined ? { description: entry.description as string } : {}),
      ...(entry.modes !== undefined ? { modes: (entry.modes as { id: string; name: string }[]).map(({ id, name }) => ({ id, name })) } : {}),
      ...(typeof entry.default_mode === "string" ? { default_mode: entry.default_mode } : {}),
    });
  }
  return ok(collections);
}

function readRustToken(raw: unknown, index: number): ValidationResult<Token> {
  const context = `tokens[${index}]`;
  if (!isPlainObject(raw)) {
    return err(fail("INVALID_TYPE", `${context} must be an object`));
  }
  const id = readRustId(raw.id, `${context}.id`);
  if (!id.ok) return id;
  if (typeof raw.kind !== "string" || !VALID_TOKEN_KINDS.has(raw.kind)) {
    return err(fail("INVALID_FORMAT", `Unsupported token kind representation at ${context}.kind`, { context }));
  }
  const alias = readRustIdOrNull(raw.alias, `${context}.alias`);
  if (!alias.ok) return alias;
  let modes: TokenModes | undefined;
  if (raw.modes !== undefined && raw.modes !== null) {
    if (!isPlainObject(raw.modes)) {
      return err(fail("INVALID_TYPE", `${context}.modes must be an object`));
    }
    modes = {};
    if (raw.modes.light !== undefined && raw.modes.light !== null) {
      modes.light = raw.modes.light;
    }
    if (raw.modes.dark !== undefined && raw.modes.dark !== null) {
      modes.dark = raw.modes.dark;
    }
  }
  if (raw.tier !== undefined && raw.tier !== null && !isTokenTier(raw.tier)) {
    return err(fail("INVALID_FORMAT", `Invalid token tier at ${context}.tier`, { context }));
  }
  if (raw.extensions !== undefined && raw.extensions !== null && !isPlainObject(raw.extensions)) {
    return err(fail("INVALID_TYPE", `Expected object at ${context}.extensions`, { context }));
  }
  const collection = readRustIdOrNull(raw.collection ?? null, `${context}.collection`);
  if (!collection.ok) return collection;
  const listedErr = tokenListFieldsError(raw);
  if (listedErr) return err(fail("INVALID_TYPE", `${context}.${listedErr}`));
  return ok({
    id: id.value,
    name: raw.name as string,
    kind: { kind: raw.kind as TokenKind["kind"] },
    value: raw.value,
    alias: alias.value,
    ...(modes !== undefined ? { modes } : {}),
    ...(raw.tier !== undefined && raw.tier !== null ? { tier: raw.tier as TokenTier } : {}),
    ...(raw.extensions !== undefined && raw.extensions !== null
      ? { extensions: raw.extensions as Record<string, unknown> }
      : {}),
    ...(collection.value ? { collection: collection.value } : {}),
    ...(typeof raw.description === "string" ? { description: raw.description } : {}),
    ...(Array.isArray(raw.scopes) ? { scopes: raw.scopes as TokenScope[] } : {}),
    ...(raw.mode_values !== undefined && raw.mode_values !== null ? { mode_values: raw.mode_values as Record<string, ModeValue> } : {}),
  });
}

function readRustPage(raw: unknown, index: number): ValidationResult<Page> {
  const context = `manifest.pages[${index}]`;
  if (!isPlainObject(raw)) {
    return err(fail("INVALID_TYPE", `${context} must be an object`));
  }
  const id = readRustId(raw.id, `${context}.id`);
  if (!id.ok) return id;
  if (!Array.isArray(raw.nodes)) {
    return err(fail("INVALID_TYPE", `${context}.nodes must be an array`));
  }
  const nodes: Node[] = [];
  for (let ni = 0; ni < raw.nodes.length; ni++) {
    const node = readRustNode(raw.nodes[ni], `${context}.nodes[${ni}]`);
    if (!node.ok) return node;
    nodes.push(node.value);
  }
  if (!Array.isArray(raw.ordered_root_ids)) {
    return err(fail("INVALID_TYPE", `${context}.ordered_root_ids must be an array`));
  }
  const ordered: Id[] = [];
  for (let ri = 0; ri < raw.ordered_root_ids.length; ri++) {
    const root = readRustId(raw.ordered_root_ids[ri], `${context}.ordered_root_ids[${ri}]`);
    if (!root.ok) return root;
    ordered.push(root.value);
  }
  let sections: PageSection[] | undefined;
  if (raw.sections !== undefined && raw.sections !== null) {
    if (!Array.isArray(raw.sections)) {
      return err(fail("INVALID_TYPE", `${context}.sections must be an array`));
    }
    sections = [];
    for (let si = 0; si < raw.sections.length; si++) {
      const s = raw.sections[si];
      if (!isPlainObject(s)) {
        return err(fail("INVALID_TYPE", `${context}.sections[${si}] must be an object`));
      }
      const secId = readRustId(s.id, `${context}.sections[${si}].id`);
      if (!secId.ok) return secId;
      if (typeof s.name !== "string") {
        return err(fail("INVALID_TYPE", `${context}.sections[${si}].name must be a string`));
      }
      if (!Array.isArray(s.frame_ids)) {
        return err(fail("INVALID_TYPE", `${context}.sections[${si}].frame_ids must be an array`));
      }
      const frameIds: Id[] = [];
      for (let fi = 0; fi < s.frame_ids.length; fi++) {
        const fid = readRustId(s.frame_ids[fi], `${context}.sections[${si}].frame_ids[${fi}]`);
        if (!fid.ok) return fid;
        frameIds.push(fid.value);
      }
      sections.push({
        id: secId.value,
        name: s.name,
        frame_ids: frameIds,
      });
    }
  }
  let exportAreas: ExportArea[] | undefined;
  if (raw.export_areas !== undefined && raw.export_areas !== null) {
    if (!Array.isArray(raw.export_areas)) {
      return err(fail("INVALID_TYPE", `${context}.export_areas must be an array`));
    }
    exportAreas = [];
    for (let ai = 0; ai < raw.export_areas.length; ai++) {
      const rawArea = raw.export_areas[ai];
      const areaCtx = `${context}.export_areas[${ai}]`;
      if (!isPlainObject(rawArea)) {
        return err(fail("INVALID_TYPE", `${areaCtx} must be an object`));
      }
      const areaId = readRustId(rawArea.id, `${areaCtx}.id`);
      if (!areaId.ok) return areaId;
      if (typeof rawArea.name !== "string") {
        return err(fail("INVALID_TYPE", `${areaCtx}.name must be a string`));
      }
      if (!isPlainObject(rawArea.rect)) {
        return err(fail("INVALID_TYPE", `${areaCtx}.rect must be an object`));
      }
      const rectRaw = rawArea.rect as Record<string, unknown>;
      for (const field of ["x", "y", "width", "height"]) {
        if (typeof rectRaw[field] !== "number" || !Number.isFinite(rectRaw[field])) {
          return err(fail("INVALID_TYPE", `${areaCtx}.rect.${field} must be a finite number`));
        }
      }
      if (rawArea.export_settings !== undefined) {
        const rowsErr = exportRowsError(rawArea.export_settings, `${areaCtx}.export_settings`);
        if (rowsErr) return err(fail("INVALID_FORMAT", rowsErr, { context: areaCtx }));
      }
      exportAreas.push({
        ...(rawArea.export_settings !== undefined ? { export_settings: normalizedExportRows(rawArea.export_settings as ExportRow[]) } : {}),
        id: areaId.value,
        name: rawArea.name,
        rect: {
          x: rectRaw.x as number,
          y: rectRaw.y as number,
          width: rectRaw.width as number,
          height: rectRaw.height as number,
        },
      });
    }
  }
  let prototype: PagePrototype | undefined;
  if (raw.prototype !== undefined && raw.prototype !== null) {
    const pc = `${context}.prototype`;
    if (!isPlainObject(raw.prototype) || !Array.isArray(raw.prototype.links)) {
      return err(fail("INVALID_TYPE", `${pc} must be an object with a links array`));
    }
    let startFrame: Id | undefined;
    if (raw.prototype.start_frame_id !== undefined && raw.prototype.start_frame_id !== null) {
      const start = readRustId(raw.prototype.start_frame_id, `${pc}.start_frame_id`);
      if (!start.ok) return start;
      startFrame = start.value;
    }
    const links: PrototypeLink[] = [];
    for (let li = 0; li < raw.prototype.links.length; li++) {
      const rawLink = raw.prototype.links[li];
      const lc = `${pc}.links[${li}]`;
      if (!isPlainObject(rawLink)) return err(fail("INVALID_TYPE", `${lc} must be an object`));
      const linkId = readRustId(rawLink.id, `${lc}.id`);
      if (!linkId.ok) return linkId;
      const source = readRustId(rawLink.source_node_id, `${lc}.source_node_id`);
      if (!source.ok) return source;
      const target = readRustId(rawLink.target_frame_id, `${lc}.target_frame_id`);
      if (!target.ok) return target;
      const pairing = checkTriggerAndDelay(rawLink.trigger, rawLink.delay_ms);
      if (pairing) return err(fail("INVALID_TYPE", `${lc}: ${pairing}`));
      const actionError = checkLinkAction(rawLink);
      if (actionError) return err(fail("INVALID_TYPE", `${lc}: ${actionError}`));
      let variantChange: PrototypeVariantChange | undefined;
      if (isPlainObject(rawLink.variant_change)) {
        const instance = readRustId(
          rawLink.variant_change.instance_node_id,
          `${lc}.variant_change.instance_node_id`,
        );
        if (!instance.ok) return instance;
        variantChange = {
          instance_node_id: instance.value,
          values: { ...(rawLink.variant_change.values as Record<string, string>) },
        };
      }
      links.push({
        id: linkId.value,
        source_node_id: source.value,
        trigger: rawLink.trigger as PrototypeTrigger,
        target_frame_id: target.value,
        ...(rawLink.delay_ms !== undefined && rawLink.delay_ms !== null
          ? { delay_ms: rawLink.delay_ms as number }
          : {}),
        ...linkActionFields({
          ...(rawLink as Pick<PrototypeLink, "action" | "overlay" | "transition">),
          ...(variantChange ? { variant_change: variantChange } : {}),
        }),
      });
    }
    prototype = { ...(startFrame ? { start_frame_id: startFrame } : {}), links };
  }
  if (raw.web !== undefined && raw.web !== null) {
    const webErr = pageWebShapeError(raw.web, `${context}.web`);
    if (webErr) return err(fail("INVALID_FORMAT", webErr));
  }
  const pageGuides = readRustGuides(raw.guides, context);
  if (!pageGuides.ok) return pageGuides;
  return ok({
    id: id.value,
    name: raw.name as string,
    nodes,
    ordered_root_ids: ordered,
    ...(pageGuides.value !== undefined ? { guides: pageGuides.value } : {}),
    ...(sections !== undefined ? { sections } : {}),
    ...(exportAreas !== undefined ? { export_areas: exportAreas } : {}),
    ...(prototype !== undefined ? { prototype } : {}),
    // Checked with the raw document, before this conversion.
    ...(raw.canvas_color !== undefined ? { canvas_color: raw.canvas_color as Rgba } : {}),
    ...(raw.modes !== undefined && raw.modes !== null ? { modes: raw.modes as ModeMap } : {}),
    ...(raw.language !== undefined && raw.language !== null ? { language: raw.language as string } : {}),
    ...(raw.web !== undefined && raw.web !== null ? { web: readWirePageWeb(raw.web)! } : {}),
  });
}

function readRustComponent(raw: unknown, index: number): ValidationResult<Component> {
  const context = `components[${index}]`;
  if (!isPlainObject(raw)) {
    return err(fail("INVALID_TYPE", `${context} must be an object`));
  }
  const id = readRustId(raw.id, `${context}.id`);
  if (!id.ok) return id;
  const root = readRustId(raw.root_node_id, `${context}.root_node_id`);
  if (!root.ok) return root;
  if (!Array.isArray(raw.nodes)) {
    return err(fail("INVALID_TYPE", `${context}.nodes must be an array`));
  }
  const nodes: Node[] = [];
  for (let ni = 0; ni < raw.nodes.length; ni++) {
    const node = readRustNode(raw.nodes[ni], `${context}.nodes[${ni}]`);
    if (!node.ok) return node;
    nodes.push(node.value);
  }
  if (raw.group !== undefined && raw.group !== null && typeof raw.group !== "string") {
    return err(fail("INVALID_TYPE", `${context}.group must be string or null`));
  }
  if (raw.variant_axes !== undefined && raw.variant_axes !== null && !Array.isArray(raw.variant_axes)) {
    return err(fail("INVALID_TYPE", `${context}.variant_axes must be an array`));
  }
  if (raw.variants !== undefined && raw.variants !== null && !Array.isArray(raw.variants)) {
    return err(fail("INVALID_TYPE", `${context}.variants must be an array`));
  }
  if (raw.properties !== undefined && raw.properties !== null && !Array.isArray(raw.properties)) {
    return err(fail("INVALID_TYPE", `${context}.properties must be an array`));
  }
  if (raw.slots !== undefined && raw.slots !== null && !Array.isArray(raw.slots)) {
    return err(fail("INVALID_TYPE", `${context}.slots must be an array`));
  }
  let properties: ComponentProperty[] | undefined;
  if (raw.properties !== undefined && raw.properties !== null) {
    properties = [];
    for (let pi = 0; pi < (raw.properties as unknown[]).length; pi++) {
      const p = (raw.properties as unknown[])[pi];
      const pctx = `${context}.properties[${pi}]`;
      if (!isPlainObject(p)) {
        return err(fail("INVALID_TYPE", `${pctx} must be an object`));
      }
      properties.push({
        ...(typeof p.id === "string" ? { id: p.id } : {}),
        name: p.name as string,
        type: p.type as ComponentProperty["type"],
        default: p.default as boolean | string,
        ...(p.options !== undefined && p.options !== null
          ? { options: p.options as string[] }
          : {}),
        ...(p.target !== undefined && p.target !== null
          ? { target: p.target as string }
          : {}),
        ...(Array.isArray(p.targets) ? { targets: p.targets as string[] } : {}),
        ...(Array.isArray(p.preferred) ? { preferred: p.preferred as string[] } : {}),
      });
    }
  }
  let slots: ComponentSlot[] | undefined;
  if (raw.slots !== undefined && raw.slots !== null) {
    slots = [];
    for (let si = 0; si < (raw.slots as unknown[]).length; si++) {
      const s = (raw.slots as unknown[])[si];
      const sctx = `${context}.slots[${si}]`;
      if (!isPlainObject(s)) {
        return err(fail("INVALID_TYPE", `${sctx} must be an object`));
      }
      const nodeId = readRustId(s.node_id, `${sctx}.node_id`);
      if (!nodeId.ok) return nodeId;
      let allowedComponents: Id[] | undefined;
      if (s.allowed_components !== undefined && s.allowed_components !== null) {
        if (!Array.isArray(s.allowed_components)) {
          return err(fail("INVALID_TYPE", `${sctx}.allowed_components must be an array`));
        }
        allowedComponents = [];
        for (let aci = 0; aci < s.allowed_components.length; aci++) {
          const cid = readRustId(
            s.allowed_components[aci],
            `${sctx}.allowed_components[${aci}]`
          );
          if (!cid.ok) return cid;
          allowedComponents.push(cid.value);
        }
      }
      let preferred: Id[] | undefined;
      if (s.preferred !== undefined && s.preferred !== null) {
        if (!Array.isArray(s.preferred)) {
          return err(fail("INVALID_TYPE", `${sctx}.preferred must be an array`));
        }
        preferred = [];
        for (let at = 0; at < s.preferred.length; at++) {
          const cid = readRustId(s.preferred[at], `${sctx}.preferred[${at}]`);
          if (!cid.ok) return cid;
          preferred.push(cid.value);
        }
      }
      slots.push({
        ...(typeof s.id === "string" ? { id: s.id } : {}),
        ...(typeof s.description === "string" ? { description: s.description } : {}),
        ...(preferred !== undefined ? { preferred } : {}),
        name: s.name as string,
        node_id: nodeId.value,
        allowed_kinds: s.allowed_kinds as ComponentSlot["allowed_kinds"],
        ...(allowedComponents !== undefined ? { allowed_components: allowedComponents } : {}),
        ...(typeof s.min === "number" ? { min: s.min } : {}),
        ...(typeof s.max === "number" ? { max: s.max } : {}),
      });
    }
  }
  return ok({
    id: id.value,
    name: raw.name as string,
    root_node_id: root.value,
    nodes,
    overrides_whitelist: raw.overrides_whitelist as string[],
    ...(isPlainObject(raw.deprecation)
      ? {
          deprecation: {
            message: raw.deprecation.message as string,
            date: raw.deprecation.date as string,
            replacement_id:
              typeof raw.deprecation.replacement_id === "string"
                ? { value: raw.deprecation.replacement_id }
                : null,
          },
        }
      : {}),
    ...(raw.group !== undefined && raw.group !== null ? { group: raw.group as string } : {}),
    ...readComponentWords(raw),
    ...(properties !== undefined ? { properties } : {}),
    ...(slots !== undefined ? { slots } : {}),
    ...(Array.isArray(raw.nested_properties) ? { nested_properties: raw.nested_properties as string[] } : {}),
    ...(Array.isArray(raw.locked_overrides) && raw.locked_overrides.length > 0 ? { locked_overrides: raw.locked_overrides as string[] } : {}),
    ...(raw.update_by_hand === true ? { update_by_hand: true } : {}),
    ...(raw.variant_axes !== undefined && raw.variant_axes !== null
      ? { variant_axes: raw.variant_axes as VariantAxis[] }
      : {}),
    ...(raw.variants !== undefined && raw.variants !== null
      ? {
          variants: (raw.variants as Array<Record<string, unknown>>).map((v) => ({
            combination: (isPlainObject(v) && isPlainObject(v.combination)
              ? v.combination
              : {}) as Record<string, string>,
            properties: (isPlainObject(v) && isPlainObject(v.properties)
              ? v.properties
              : {}) as Record<string, unknown>,
          })),
        }
      : {}),
  });
}

function rustWireToDocument(raw: Record<string, unknown>): ValidationResult<Document> {
  const manifestRaw = raw.manifest;
  if (!isPlainObject(manifestRaw)) {
    return err(fail("INVALID_TYPE", "Document.manifest must be an object"));
  }
  if (manifestRaw.site !== undefined && manifestRaw.site !== null) {
    const siteErr = siteShapeError(manifestRaw.site, "manifest.site");
    if (siteErr) return err(fail("INVALID_FORMAT", siteErr));
  }
  const documentId = readRustId(manifestRaw.document_id, "manifest.document_id");
  if (!documentId.ok) return documentId;
  const projectId = readRustId(manifestRaw.project_id, "manifest.project_id");
  if (!projectId.ok) return projectId;
  if (!Array.isArray(manifestRaw.pages)) {
    return err(fail("INVALID_TYPE", "manifest.pages must be an array"));
  }
  const pages: Page[] = [];
  for (let pi = 0; pi < manifestRaw.pages.length; pi++) {
    const page = readRustPage(manifestRaw.pages[pi], pi);
    if (!page.ok) return page;
    pages.push(page.value);
  }
  if (!Array.isArray(raw.tokens)) {
    return err(fail("INVALID_TYPE", "document.tokens must be an array"));
  }
  const tokens: Token[] = [];
  for (let ti = 0; ti < raw.tokens.length; ti++) {
    const token = readRustToken(raw.tokens[ti], ti);
    if (!token.ok) return token;
    tokens.push(token.value);
  }
  if (!Array.isArray(raw.components)) {
    return err(fail("INVALID_TYPE", "document.components must be an array"));
  }
  const components: Component[] = [];
  for (let ci = 0; ci < raw.components.length; ci++) {
    const component = readRustComponent(raw.components[ci], ci);
    if (!component.ok) return component;
    components.push(component.value);
  }
  let library: DocumentLibrary | undefined;
  if (raw.library !== undefined && raw.library !== null) {
    const readLibrary = readRustLibrary(raw.library);
    if (!readLibrary.ok) return readLibrary;
    library = readLibrary.value;
  }
  let tokenCollections: TokenCollection[] | undefined;
  if (raw.token_collections !== undefined && raw.token_collections !== null) {
    const read = readRustCollections(raw.token_collections);
    if (!read.ok) return read;
    if (read.value.length > 0) tokenCollections = read.value;
  }
  let componentSets: ComponentSet[] | undefined;
  if (raw.component_sets !== undefined && raw.component_sets !== null) {
    const read = readRustSets(raw.component_sets, "document.component_sets");
    if (!read.ok) return read;
    if (read.value.length > 0) componentSets = read.value;
  }
  const fontsError = projectFontsError(raw.fonts);
  if (fontsError) return err(fail("INVALID_FORMAT", fontsError, { context: "document.fonts" }));
  const fonts = (raw.fonts as ProjectFont[] | null | undefined)?.map((font) => ({
    sha256: font.sha256,
    family: font.family,
    name: font.name,
    weight: font.weight,
    ...(font.weight_range ? { weight_range: [...font.weight_range] as [number, number] } : {}),
    license: font.license,
    source: { ...font.source },
  }));
  // `null` is how Rust may write an absent key.
  const scriptFonts = raw.script_fonts ?? undefined;
  const scriptError = scriptFontsError(scriptFonts);
  if (scriptError) return err(fail("INVALID_FORMAT", scriptError, { context: "document.script_fonts" }));
  const animatedPictures = Array.isArray(raw.animated_pictures) && raw.animated_pictures.length > 0 ? (raw.animated_pictures as string[]) : undefined;
  const animatedError = animatedPicturesError(raw.animated_pictures);
  if (animatedError) return err(fail("INVALID_FORMAT", animatedError, { context: "document.animated_pictures" }));
  let qualityReviews: QualityReview[] | undefined;
  if (raw.quality_reviews !== undefined && raw.quality_reviews !== null) {
    if (!Array.isArray(raw.quality_reviews)) {
      return err(fail("INVALID_TYPE", "document.quality_reviews must be an array"));
    }
    qualityReviews = [];
    for (let qi = 0; qi < raw.quality_reviews.length; qi += 1) {
      const entry = raw.quality_reviews[qi];
      const ctx = `document.quality_reviews[${qi}]`;
      if (!isPlainObject(entry)) return err(fail("INVALID_TYPE", `${ctx} must be an object`));
      const nodeId = readRustId(entry.node_id, `${ctx}.node_id`);
      if (!nodeId.ok) return nodeId;
      qualityReviews.push({
        rule: entry.rule as string,
        node_id: nodeId.value,
        fingerprint: entry.fingerprint as string,
        actor: entry.actor as string,
        at: entry.at as string,
      });
    }
    if (qualityReviews.length === 0) qualityReviews = undefined;
  }
  let exportPresets: ExportPreset[] | undefined;
  if (raw.export_presets !== undefined) {
    const presetsError = exportPresetsError(raw.export_presets, "document.export_presets");
    if (presetsError) return err(fail("INVALID_FORMAT", presetsError, { context: "document.export_presets" }));
    const read = (raw.export_presets as Record<string, unknown>[]).map((preset) => ({
      id: readRustId(preset.id, "document.export_presets.id"),
      name: preset.name as string,
      rows: preset.rows as ExportRow[],
    }));
    const bad = read.find((preset) => !preset.id.ok);
    if (bad && !bad.id.ok) return bad.id;
    if (read.length > 0) exportPresets = normalizedExportPresets(read.map((preset) => ({ ...preset, id: (preset.id as { value: Id }).value })));
  }
  let breakpoints: BreakpointRange[] | undefined;
  if (manifestRaw.breakpoints !== undefined && manifestRaw.breakpoints !== null) {
    const rangeErr = breakpointsError(manifestRaw.breakpoints);
    if (rangeErr) return err(fail("INVALID_FORMAT", rangeErr, { context: "manifest.breakpoints" }));
    const read: BreakpointRange[] = [];
    for (const entry of manifestRaw.breakpoints as Record<string, unknown>[]) {
      const id = readRustId(entry.id, "manifest.breakpoints.id");
      if (!id.ok) return id;
      read.push({
        id: id.value,
        name: entry.name as string,
        min_width: entry.min_width as number,
        max_width: entry.max_width as number | null,
      });
    }
    if (read.length > 0) breakpoints = sortedBreakpoints(read);
  }
  return ok({
    manifest: {
      format_version: manifestRaw.format_version as FormatVersion,
      document_id: documentId.value,
      project_id: projectId.value,
      title: manifestRaw.title as string,
      created_at: manifestRaw.created_at as string,
      updated_at: manifestRaw.updated_at as string,
      pages,
      active_branch: manifestRaw.active_branch as string | null,
      revision: manifestRaw.revision as number,
      ...(manifestRaw.artwork_theme !== undefined && manifestRaw.artwork_theme !== null
        ? { artwork_theme: manifestRaw.artwork_theme as ArtworkTheme }
        : {}),
      ...(breakpoints !== undefined ? { breakpoints } : {}),
      ...(manifestRaw.language !== undefined && manifestRaw.language !== null ? { language: manifestRaw.language as string } : {}),
      ...(() => { const site = manifestRaw.site !== undefined && manifestRaw.site !== null ? readWireSite(manifestRaw.site) : undefined; return site ? { site } : {}; })(),
    },
    tokens,
    components,
    ...(library !== undefined ? { library } : {}),
    ...(qualityReviews !== undefined ? { quality_reviews: qualityReviews } : {}),
    ...(fonts && fonts.length > 0 ? { fonts } : {}),
    ...(tokenCollections ? { token_collections: tokenCollections } : {}),
    // Checked with the raw document, before this conversion.
    ...(Array.isArray(raw.styles) ? { styles: (raw.styles as Array<Omit<SavedStyle, "id"> & { id: string }>).map(({ id, ...style }) => {
      // `corners: null` in a file means absent, as in the native core: drop it, so saving does not write it back.
      if ((style as { corners?: unknown }).corners === null) delete (style as { corners?: unknown }).corners;
      return { id: { value: id }, ...style };
    }) } : {}),
    ...(componentSets ? { component_sets: componentSets } : {}),
    ...(scriptFonts ? { script_fonts: { ...(scriptFonts as ScriptFonts) } } : {}),
    ...(animatedPictures ? { animated_pictures: [...animatedPictures] } : {}),
    ...(exportPresets !== undefined ? { export_presets: exportPresets } : {}),
  });
}

function readRustLibrary(raw: unknown): ValidationResult<DocumentLibrary> {
  if (!isPlainObject(raw) || !Array.isArray(raw.releases)) {
    return err(fail("INVALID_TYPE", "document.library.releases must be an array"));
  }
  const releases: DocumentLibrary["releases"] = [];
  for (let ri = 0; ri < raw.releases.length; ri += 1) {
    const release = raw.releases[ri];
    const ctx = `document.library.releases[${ri}]`;
    if (!isPlainObject(release)) return err(fail("INVALID_TYPE", `${ctx} must be an object`));
    if (typeof release.version !== "string" || typeof release.content_hash !== "string") {
      return err(fail("INVALID_TYPE", `${ctx}.version and content_hash must be strings`));
    }
    if (!isPlainObject(release.manifest) || !Array.isArray(release.components)) {
      return err(fail("INVALID_TYPE", `${ctx} manifest and components are required`));
    }
    const manifest = release.manifest;
    if (!Array.isArray(manifest.components) || !Array.isArray(manifest.contract_changes)) {
      return err(fail("INVALID_TYPE", `${ctx}.manifest is malformed`));
    }
    const components: Component[] = [];
    for (let ci = 0; ci < release.components.length; ci += 1) {
      const component = readRustComponent(release.components[ci], ci);
      if (!component.ok) return component;
      components.push(component.value);
    }
    let releaseSets: ComponentSet[] = [];
    if (release.component_sets !== undefined && release.component_sets !== null) {
      const read = readRustSets(release.component_sets, `${ctx}.component_sets`);
      if (!read.ok) return read;
      releaseSets = read.value;
    }
    releases.push({
      version: release.version,
      content_hash: release.content_hash,
      manifest: {
        version: String(manifest.version),
        content_hash: String(manifest.content_hash),
        components: manifest.components as DocumentLibrary["releases"][number]["manifest"]["components"],
        contract_changes: manifest.contract_changes as DocumentLibrary["releases"][number]["manifest"]["contract_changes"],
      },
      components,
      ...(releaseSets.length > 0 ? { component_sets: releaseSets } : {}),
    });
  }
  const library: DocumentLibrary = { releases };
  if (typeof raw.pin === "string") library.pin = raw.pin;
  if (isPlainObject(raw.code_consistency)) {
    const state = raw.code_consistency;
    library.code_consistency = {
      verified: state.verified === true,
      last_mapping: isPlainObject(state.last_mapping) ? (state.last_mapping as unknown as CodeConsistencyMapping) : null,
    };
  }
  return ok(library);
}

function decodeDocumentValue(raw: unknown): ValidationResult<Document> {
  if (!isPlainObject(raw) || !isPlainObject(raw.manifest)) {
    return err(fail("INVALID_TYPE", "Document must contain a manifest object"));
  }
  // RS09: check version and required features before deserializing into the model.
  const inspected = inspectRawDocumentForNewerFormat(raw);
  if (inspected.newerFormat) {
    const notice = inspected.newerFormat;
    const prefix =
      inspected.formatVersion !== undefined && inspected.formatVersion > FORMAT_VERSION
        ? `Unsupported format version: ${inspected.formatVersion}. `
        : "";
    return err(
      fail("UNSUPPORTED_VERSION", `${prefix}${notice.message}`, {
        ...notice,
        version: inspected.formatVersion ?? raw.manifest.format_version,
      }),
    );
  }
  const version = raw.manifest.format_version;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    return err(fail("INVALID_TYPE", "manifest.format_version must be an integer"));
  }
  const id = raw.manifest.document_id;
  if (typeof id === "string") return rustWireToDocument(raw);
  if (isPlainObject(id)) return ok(raw as unknown as Document);
  return err(
    fail("INVALID_FORMAT", "Unsupported document id representation", {
      context: "manifest.document_id",
    })
  );
}

function decodeJsonText(text: string): ValidationResult<Document> {
  const byteLen = utf8ByteLength(text);
  if (byteLen > MAX_DOCUMENT_BYTES) {
    return err(fail("OVERSIZED", `Document exceeds maximum size (${byteLen} bytes)`, { bytes: byteLen }));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    return err(
      fail("INVALID_FORMAT", `Malformed JSON: ${cause instanceof Error ? cause.message : String(cause)}`)
    );
  }
  return decodeDocumentValue(parsed);
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (isPlainObject(value)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const child = value[key];
      if (child !== undefined) {
        sorted[key] = canonicalizeValue(child);
      }
    }
    return sorted;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export function toJson(document: DocumentSnapshot): string {
  return JSON.stringify(canonicalizeValue(documentToRustWire(document)));
}

/// Semantic snapshot used by the C1-03 hash.
///
/// Same canonical JSON as `toJson`, with `manifest.created_at` and
/// `manifest.updated_at` removed. Those timestamps are host metadata and are
/// outside the semantic content hash described in
/// `docs/native-engine/DOCUMENT-COMMANDS.md`. The digest is SHA-256 of these
/// UTF-8 bytes.
export function semanticSnapshotJson(document: DocumentSnapshot): string {
  const wire = JSON.parse(toJson(document)) as { manifest?: Record<string, unknown> };
  if (wire.manifest) {
    delete wire.manifest.created_at;
    delete wire.manifest.updated_at;
    // Derived from the content, so not part of the semantic hash.
    delete wire.manifest.required_features;
  }
  return canonicalJson(wire);
}

export function fromJson(text: string): Document {
  const decoded = decodeJsonText(text);
  if (!decoded.ok) throw decoded.error;
  if (decoded.value.manifest.format_version === FORMAT_VERSION) {
    const structErr = validateDocumentStructure(decoded.value);
    if (structErr && structErr.code === "INVALID_TYPE") {
      throw structErr;
    }
  }
  return decoded.value;
}

export function parseDocumentJson(text: string): ValidationResult<Document> {
  const decoded = decodeJsonText(text);
  if (!decoded.ok) return decoded;
  return validateStrict(decoded.value);
}

export function roundtrip(document: Document): Document {
  return fromJson(toJson(document));
}

function normalizeLegacyV0Raw(raw: Record<string, unknown>): ValidationResult<Record<string, unknown>> {
  const res = normalizeLegacyV0DocumentRaw(raw);
  if (!res.ok) {
    return err(fail(res.errorCode as ValidationError["code"], res.message, res.details));
  }
  return ok(res.value);
}

/// Migrate a document from a supported older format version (0) to v1.
/// Rejects unsupported/unknown versions and unvalidated migrated payloads.
export function migrate(document: Document): Document {
  const res = migrateWithBackup(document);
  if (!res.ok) {
    throw res.error;
  }
  return res.value.document;
}

/// Migrate a document or raw JSON string to v1.
/// A string keeps its exact bytes as the backup. The migrated document must pass [`validateStrict`].
export function migrateWithBackup(input: string | Document): ValidationResult<MigrationResult> {
  let rawObj: unknown;
  let originalText: string | null = null;
  if (typeof input === "string") {
    const byteLen = utf8ByteLength(input);
    if (byteLen > MAX_DOCUMENT_BYTES) {
      return err(
        fail("OVERSIZED", `Document exceeds maximum size (${byteLen} bytes)`, { bytes: byteLen })
      );
    }
    try {
      rawObj = JSON.parse(input);
    } catch (cause) {
      return err(
        fail(
          "INVALID_FORMAT",
          `Malformed JSON: ${cause instanceof Error ? cause.message : String(cause)}`
        )
      );
    }
    originalText = input;
  } else {
    rawObj = input;
  }

  if (!isPlainObject(rawObj) || !isPlainObject(rawObj.manifest)) {
    return err(fail("INVALID_TYPE", "Document must contain a manifest object"));
  }
  const version = rawObj.manifest.format_version;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    return err(fail("INVALID_TYPE", "manifest.format_version must be an integer"));
  }
  // RS09: never auto-downgrade or lossily migrate a document that needs a newer build.
  const inspected = inspectRawDocumentForNewerFormat(rawObj);
  if (inspected.newerFormat) {
    const notice = inspected.newerFormat;
    const prefix =
      inspected.formatVersion !== undefined && inspected.formatVersion > FORMAT_VERSION
        ? `Unsupported format version: ${inspected.formatVersion}. `
        : "";
    return err(
      fail("UNSUPPORTED_VERSION", `${prefix}${notice.message}`, {
        ...notice,
        version: inspected.formatVersion ?? version,
      }),
    );
  }

  let decoded: ValidationResult<Document>;
  if (version === FORMAT_VERSION) {
    decoded = decodeDocumentValue(rawObj);
    if (!decoded.ok) return decoded;
    const valid = validateStrict(decoded.value);
    if (!valid.ok) return valid;
    return ok({ document: valid.value, migrated: false, backup: null });
  }

  if (version === 0) {
    const normalized = normalizeLegacyV0Raw(rawObj);
    if (!normalized.ok) return normalized;
    decoded = decodeDocumentValue(normalized.value);
    if (!decoded.ok) return decoded;
    const valid = validateStrict(decoded.value);
    if (!valid.ok) return valid;
    const backup = originalText ?? toJson(input as Document);
    return ok({ document: valid.value, migrated: true, backup });
  }

  return err(fail("UNSUPPORTED_VERSION", `Unsupported format version: ${version}`, { version }));
}

function repairUnambiguousNodeGraph(
  nodes: Node[],
  roots: Id[],
  componentIds: Set<string>,
  scopeLabel: string,
  actions: string[],
  scope: "page" | "component",
  choices: { detachedPageNode: DetachedPageNodeChoice; nullParentListing: NullParentListingChoice }
): ValidationResult<boolean> {
  const nodesById = new Map<string, Node>();
  for (const node of nodes) {
    nodesById.set(node.id.value, node);
  }

  for (const node of nodes) {
    const geomErr = validateGeometry(node);
    if (geomErr) return err(geomErr);

    if (node.parent_id) {
      if (node.parent_id.value === node.id.value) {
        return err(
          fail("HIERARCHY_CYCLE", `Node ${node.id.value} cannot be its own parent`, {
            id: node.id.value,
          })
        );
      }
      if (!nodesById.has(node.parent_id.value)) {
        return err(
          fail(
            "DANGLING_REFERENCE",
            `Dangling parent_id ${node.parent_id.value} on node ${node.id.value} in ${scopeLabel}`,
            { id: node.parent_id.value, nodeId: node.id.value }
          )
        );
      }
    }

    const seenChildren = new Set<string>();
    for (const childId of node.children) {
      if (childId.value === node.id.value) {
        return err(
          fail("HIERARCHY_CYCLE", `Node ${node.id.value} cannot be its own child`, {
            id: node.id.value,
          })
        );
      }
      if (!nodesById.has(childId.value)) {
        return err(
          fail(
            "DANGLING_REFERENCE",
            `Dangling child reference ${childId.value} in node ${node.id.value}`,
            { id: childId.value, nodeId: node.id.value }
          )
        );
      }
      if (seenChildren.has(childId.value)) {
        return err(
          fail("AMBIGUOUS_PARENT_CHILD", `Duplicate child ${childId.value} in node ${node.id.value}`, {
            id: childId.value,
            nodeId: node.id.value,
          })
        );
      }
      seenChildren.add(childId.value);
    }

    if (node.component_ref && !componentIds.has(node.component_ref.value)) {
      return err(
        fail(
          "DANGLING_REFERENCE",
          `Dangling component_ref ${node.component_ref.value} on node ${node.id.value}`,
          { id: node.component_ref.value, nodeId: node.id.value }
        )
      );
    }
  }

  const seenRoots = new Set<string>();
  for (const rootId of roots) {
    if (seenRoots.has(rootId.value)) {
      return err(
        fail("AMBIGUOUS_PARENT_CHILD", `Duplicate root ${rootId.value} in ${scopeLabel}`, {
          id: rootId.value,
        })
      );
    }
    seenRoots.add(rootId.value);
    if (!nodesById.has(rootId.value)) {
      return err(
        fail("DANGLING_REFERENCE", `Dangling root reference ${rootId.value} in ${scopeLabel}`, {
          id: rootId.value,
        })
      );
    }
  }

  // Check for cycles in `children` and `parent_id` chains before attempting any repair.
  const childrenState = new Map<string, VisitState>();
  const checkChildrenCycles = (id: string, depth: number): ValidationError | null => {
    if (depth > MAX_NODE_DEPTH) {
      return fail("DEPTH_EXCEEDED", `Node depth exceeds maximum (${MAX_NODE_DEPTH})`, { depth, id });
    }
    const st = childrenState.get(id);
    if (st === "visiting") {
      return fail("HIERARCHY_CYCLE", `Cycle detected in children at ${id}`, { id });
    }
    if (st === "visited") return null;
    childrenState.set(id, "visiting");
    const node = nodesById.get(id);
    if (node) {
      for (const childId of node.children) {
        const childErr = checkChildrenCycles(childId.value, depth + 1);
        if (childErr) return childErr;
      }
    }
    childrenState.set(id, "visited");
    return null;
  };
  for (const node of nodes) {
    if (!childrenState.has(node.id.value)) {
      const cycleErr = checkChildrenCycles(node.id.value, 0);
      if (cycleErr) return err(cycleErr);
    }
  }

  const parentState = new Map<string, VisitState>();
  for (const node of nodes) {
    if (parentState.has(node.id.value)) continue;
    let current: string | null = node.id.value;
    const chain: string[] = [];
    while (current !== null) {
      const st = parentState.get(current);
      if (st === "visiting") {
        return err(
          fail("HIERARCHY_CYCLE", `Cycle detected in parent_id chain at ${current}`, { id: current })
        );
      }
      if (st === "visited") break;
      parentState.set(current, "visiting");
      chain.push(current);
      current = nodesById.get(current)?.parent_id?.value ?? null;
    }
    for (const id of chain) {
      parentState.set(id, "visited");
    }
  }

  const childClaims = new Map<string, Id[]>();
  for (const node of nodes) {
    for (const child of node.children) {
      const list = childClaims.get(child.value);
      if (list) {
        list.push(node.id);
      } else {
        childClaims.set(child.value, [node.id]);
      }
    }
  }

  for (const [childId, parents] of childClaims.entries()) {
    if (parents.length > 1) {
      return err(
        fail(
          "AMBIGUOUS_PARENT_CHILD",
          `Unresolvable: node ${childId} is listed in children of multiple parents (${parents.map((p) => p.value).join(", ")})`,
          { id: childId, parents: parents.map((p) => p.value) }
        )
      );
    }
  }

  for (const rootId of roots) {
    if (childClaims.has(rootId.value)) {
      return err(
        fail(
          "AMBIGUOUS_PARENT_CHILD",
          `Unresolvable: root node ${rootId.value} is also listed as a child in ${scopeLabel}`,
          { id: rootId.value }
        )
      );
    }
  }

  type RepairPlan =
    | { kind: "move-child"; from: Id; to: Id; child: Id }
    | { kind: "move-from-root"; to: Id; child: Id }
    | { kind: "promote-to-root"; from: Id; child: Id }
    | { kind: "adopt-listing"; parent: Id; child: Id }
    | { kind: "reattach"; parent: Id; child: Id; component: boolean }
    | { kind: "drop"; child: Id };

  const plans: RepairPlan[] = [];
  for (const node of nodes) {
    const claims = childClaims.get(node.id.value);
    const listed = claims?.[0];
    const isRoot = seenRoots.has(node.id.value);
    if (!node.parent_id && !listed && isRoot) continue;
    if (node.parent_id && listed && !isRoot && listed.value === node.parent_id.value) continue;
    if (node.parent_id && listed && !isRoot) {
      plans.push({ kind: "move-child", from: listed, to: node.parent_id, child: node.id });
      continue;
    }
    if (node.parent_id && !listed && isRoot) {
      if (scope === "component") {
        return err(
          fail(
            "LEGACY_GRAPH_DIAGNOSIS",
            `Legacy graph diagnosis for node ${node.id.value}: component root has parent_id=${node.parent_id.value}. Old MoveNode wrote parent_id without a replacement root; refusing to invent one, so the bytes stay unchanged.`,
            { id: node.id.value, parentId: node.parent_id.value }
          )
        );
      }
      plans.push({ kind: "move-from-root", to: node.parent_id, child: node.id });
      continue;
    }
    if (!node.parent_id && listed && !isRoot) {
      if (choices.nullParentListing === "promote_to_root") {
        if (scope === "component") {
          return err(
            fail(
              "LEGACY_GRAPH_DIAGNOSIS",
              `Legacy graph diagnosis for node ${node.id.value}: promote_to_root would invent a second component root. Bytes stay unchanged.`,
              { id: node.id.value }
            )
          );
        }
        plans.push({ kind: "promote-to-root", from: listed, child: node.id });
      } else if (choices.nullParentListing === "adopt_listing") {
        plans.push({ kind: "adopt-listing", parent: listed, child: node.id });
      } else {
        return err(
          fail(
            "LEGACY_GRAPH_DIAGNOSIS",
            `Legacy graph diagnosis for node ${node.id.value}: parent_id is null while the node is still listed under ${listed.value}. Old MoveNode to root wrote only parent_id and left the children entry; a children link without parent_id looks the same. Refusing to rewrite bytes. Pass nullParentListing promote_to_root or adopt_listing.`,
            { id: node.id.value, parentId: listed.value }
          )
        );
      }
      continue;
    }
    if (node.parent_id && !listed && !isRoot) {
      if (scope === "component") {
        plans.push({ kind: "reattach", parent: node.parent_id, child: node.id, component: true });
      } else if (choices.detachedPageNode === "reattach") {
        plans.push({ kind: "reattach", parent: node.parent_id, child: node.id, component: false });
      } else if (choices.detachedPageNode === "drop") {
        plans.push({ kind: "drop", child: node.id });
      } else {
        return err(
          fail(
            "LEGACY_GRAPH_DIAGNOSIS",
            `Legacy graph diagnosis for node ${node.id.value}: page node has parent_id=${node.parent_id.value} but is absent from children and roots. Old DeleteNode left deleted page nodes in this shape, and a missing children link looks the same. Refusing to rewrite bytes. Pass detachedPageNode reattach to keep the node linked, or drop to remove it while retaining the backup.`,
            { id: node.id.value, parentId: node.parent_id.value }
          )
        );
      }
      continue;
    }
    if (!node.parent_id && !listed && !isRoot) {
      return err(
        fail(
          "LEGACY_GRAPH_DIAGNOSIS",
          `Legacy graph diagnosis for node ${node.id.value}: orphan node has no parent_id, root entry, or children link. It is not dropped and not promoted, so the bytes stay unchanged.`,
          { id: node.id.value }
        )
      );
    }
    return err(
      fail(
        "AMBIGUOUS_PARENT_CHILD",
        `Unresolvable: node ${node.id.value} has overlapping root and children membership in ${scopeLabel}`,
        { id: node.id.value }
      )
    );
  }

  const dropped = new Set(plans.filter((plan) => plan.kind === "drop").map((plan) => plan.child.value));
  for (const plan of plans) {
    const needed =
      plan.kind === "move-child" || plan.kind === "move-from-root"
        ? plan.to
        : plan.kind === "adopt-listing" || plan.kind === "reattach"
          ? plan.parent
          : null;
    if (needed && dropped.has(needed.value)) {
      const child = plan.child;
      return err(
        fail(
          "LEGACY_GRAPH_DIAGNOSIS",
          `Legacy graph diagnosis: explicit drop of ${needed.value} would discard the parent still required by ${child.value}. Refusing so the bytes stay unchanged. Choose nullParentListing promote_to_root to keep ${child.value} without that parent, or detachedPageNode reattach to keep ${needed.value}.`,
          { id: child.value, parentId: needed.value }
        )
      );
    }
  }

  if (plans.length === 0) return ok(false);

  for (const plan of plans) {
    if (plan.kind === "move-child") {
      const from = nodesById.get(plan.from.value);
      if (from) from.children = from.children.filter((id) => id.value !== plan.child.value);
      const to = nodesById.get(plan.to.value);
      if (to && !to.children.some((id) => id.value === plan.child.value)) to.children.push(plan.child);
      actions.push(
        `moved ${plan.child.value} from children of ${plan.from.value} to children of ${plan.to.value} (legacy MoveNode parent_id)`
      );
    } else if (plan.kind === "move-from-root") {
      const index = roots.findIndex((id) => id.value === plan.child.value);
      if (index >= 0) roots.splice(index, 1);
      const to = nodesById.get(plan.to.value);
      if (to && !to.children.some((id) => id.value === plan.child.value)) to.children.push(plan.child);
      actions.push(
        `moved ${plan.child.value} from roots to children of ${plan.to.value} (legacy MoveNode parent_id)`
      );
    } else if (plan.kind === "promote-to-root") {
      const from = nodesById.get(plan.from.value);
      if (from) from.children = from.children.filter((id) => id.value !== plan.child.value);
      if (!roots.some((id) => id.value === plan.child.value)) roots.push(plan.child);
      actions.push(`promoted ${plan.child.value} to root (explicit null parent_id)`);
    } else if (plan.kind === "adopt-listing") {
      const child = nodesById.get(plan.child.value);
      if (child) child.parent_id = plan.parent;
      actions.push(
        `set parent_id on ${plan.child.value} to ${plan.parent.value} (explicit children listing)`
      );
    } else if (plan.kind === "reattach") {
      const parent = nodesById.get(plan.parent.value);
      if (parent && !parent.children.some((id) => id.value === plan.child.value)) {
        parent.children.push(plan.child);
      }
      const note = plan.component
        ? "component node was not removed by old DeleteNode"
        : "explicit missing-link draft";
      actions.push(
        `linked child ${plan.child.value} into parent ${plan.parent.value}.children (${note})`
      );
    } else {
      const childId = plan.child.value;
      const removeAt = nodes.findIndex((node) => node.id.value === childId);
      if (removeAt >= 0) nodes.splice(removeAt, 1);
      nodesById.delete(childId);
      for (const node of nodes) {
        node.children = node.children.filter((id) => id.value !== childId);
      }
      const rootAt = roots.findIndex((id) => id.value === childId);
      if (rootAt >= 0) roots.splice(rootAt, 1);
      actions.push(`removed detached page node ${childId} (explicit old DeleteNode draft)`);
    }
  }

  return ok(true);
}

/// Repair a legacy graph. Default choices follow old `MoveNode` when `parent_id` disagrees with
/// exactly one stale listing, and refuse page shapes that are either old `DeleteNode` or a missing
/// link. A string input is kept as the backup verbatim; refusal does not rewrite those bytes.
/// Pass `choices` to recover one explicit draft. Ordinary `parseDocumentJson` stays strict.
export function repairLegacyDocumentWithBackup(
  input: string | Document,
  choices?: LegacyRepairChoices
): ValidationResult<LegacyRepairResult> {
  const resolvedChoices = {
    detachedPageNode: choices?.detachedPageNode ?? "refuse",
    nullParentListing: choices?.nullParentListing ?? "refuse",
  };
  let rawObj: unknown;
  let originalText: string | null = null;
  if (typeof input === "string") {
    const byteLen = utf8ByteLength(input);
    if (byteLen > MAX_DOCUMENT_BYTES) {
      return err(
        fail("OVERSIZED", `Document exceeds maximum size (${byteLen} bytes)`, { bytes: byteLen })
      );
    }
    try {
      rawObj = JSON.parse(input);
    } catch (cause) {
      return err(
        fail(
          "INVALID_FORMAT",
          `Malformed JSON: ${cause instanceof Error ? cause.message : String(cause)}`
        )
      );
    }
    originalText = input;
  } else {
    rawObj = JSON.parse(JSON.stringify(input));
  }

  if (!isPlainObject(rawObj) || !isPlainObject(rawObj.manifest)) {
    return err(fail("INVALID_TYPE", "Document must contain a manifest object"));
  }
  const version = rawObj.manifest.format_version;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    return err(fail("INVALID_TYPE", "manifest.format_version must be an integer"));
  }

  let migratedV0 = false;
  const actions: string[] = [];
  let workingRaw: Record<string, unknown>;
  if (version === FORMAT_VERSION) {
    workingRaw = rawObj;
  } else if (version === 0) {
    const normalized = normalizeLegacyV0Raw(rawObj);
    if (!normalized.ok) return normalized;
    workingRaw = normalized.value;
    migratedV0 = true;
    actions.push("migrated format_version 0 -> 1");
  } else {
    return err(fail("UNSUPPORTED_VERSION", `Unsupported format version: ${version}`, { version }));
  }

  const decoded = decodeDocumentValue(workingRaw);
  if (!decoded.ok) return decoded;
  const doc = decoded.value;

  const alreadyStrict = validateStrict(doc);
  if (alreadyStrict.ok) {
    const backup = migratedV0 ? (originalText ?? toJson(input as Document)) : null;
    return ok({
      document: alreadyStrict.value,
      repaired: false,
      migrated_v0: migratedV0,
      backup,
      actions,
    });
  }

  const structErr = validateDocumentStructure(doc);
  if (structErr) return err(structErr);

  const seenIds = new Set<string>();
  for (const id of [doc.manifest.document_id, doc.manifest.project_id]) {
    if (!isValidId(id.value)) return err(fail("INVALID_ID", `Invalid id "${id.value}"`, { id: id.value }));
    if (seenIds.has(id.value)) return err(fail("DUPLICATE_ID", `Duplicate id ${id.value}`, { id: id.value }));
    seenIds.add(id.value);
  }
  for (const page of doc.manifest.pages) {
    if (!isValidId(page.id.value)) return err(fail("INVALID_ID", `Invalid id "${page.id.value}"`));
    if (seenIds.has(page.id.value)) return err(fail("DUPLICATE_ID", `Duplicate id ${page.id.value}`));
    seenIds.add(page.id.value);
    for (const node of page.nodes) {
      if (!isValidId(node.id.value)) return err(fail("INVALID_ID", `Invalid id "${node.id.value}"`));
      if (seenIds.has(node.id.value)) return err(fail("DUPLICATE_ID", `Duplicate id ${node.id.value}`));
      seenIds.add(node.id.value);
    }
  }
  for (const token of [...doc.tokens, ...(doc.token_collections ?? []), ...(doc.styles ?? []), ...(doc.component_sets ?? [])]) {
    if (!isValidId(token.id.value)) return err(fail("INVALID_ID", `Invalid id "${token.id.value}"`));
    if (seenIds.has(token.id.value)) return err(fail("DUPLICATE_ID", `Duplicate id ${token.id.value}`));
    seenIds.add(token.id.value);
  }
  const componentIds = new Set<string>();
  for (const comp of doc.components) {
    if (!isValidId(comp.id.value)) return err(fail("INVALID_ID", `Invalid id "${comp.id.value}"`));
    if (seenIds.has(comp.id.value)) return err(fail("DUPLICATE_ID", `Duplicate id ${comp.id.value}`));
    seenIds.add(comp.id.value);
    componentIds.add(comp.id.value);
    for (const node of comp.nodes) {
      if (!isValidId(node.id.value)) return err(fail("INVALID_ID", `Invalid id "${node.id.value}"`));
      if (seenIds.has(node.id.value)) return err(fail("DUPLICATE_ID", `Duplicate id ${node.id.value}`));
      seenIds.add(node.id.value);
    }
  }

  let repaired = false;
  for (const page of doc.manifest.pages) {
    const res = repairUnambiguousNodeGraph(
      page.nodes,
      page.ordered_root_ids,
      componentIds,
      `page ${page.id.value}`,
      actions,
      "page",
      resolvedChoices
    );
    if (!res.ok) return res;
    if (res.value) repaired = true;
  }
  for (const comp of doc.components) {
    const componentRoots = [comp.root_node_id];
    const res = repairUnambiguousNodeGraph(
      comp.nodes,
      componentRoots,
      componentIds,
      `component ${comp.id.value}`,
      actions,
      "component",
      resolvedChoices
    );
    if (res.ok && (componentRoots.length !== 1 || componentRoots[0]!.value !== comp.root_node_id.value)) {
      return err(
        fail(
          "LEGACY_GRAPH_DIAGNOSIS",
          "component root list changed; refusing to invent a component root"
        )
      );
    }
    if (!res.ok) return res;
    if (res.value) repaired = true;
  }

  if (repaired && !migratedV0) {
    const rev = doc.manifest.revision;
    if (!Number.isSafeInteger(rev) || rev >= Number.MAX_SAFE_INTEGER) {
      return err(fail("INVALID_FORMAT", "manifest.revision overflow", { revision: rev }));
    }
    doc.manifest.revision = rev + 1;
  }

  const finalCheck = validateStrict(doc);
  if (!finalCheck.ok) return finalCheck;

  const backup = repaired || migratedV0 ? (originalText ?? toJson(input as Document)) : null;
  return ok({
    document: finalCheck.value,
    repaired,
    migrated_v0: migratedV0,
    backup,
    actions,
  });
}

export * from "./assetRefs";
export * from "./instanceValues";
export * from "./instanceLook";
export * from "./exportName";
export * from "./exportSettings";
export * from "./exportPlan";
export * from "./surface";
export * from "./shapes";
export * from "./pathBox";
export * from "./shapeLayer";
export * from "./placement";
export * from "./percentOfHug";
export * from "./percentOfNothing";
export * from "./distribution";
export * from "./gridPlace";
export * from "./layoutSpace";
export * from "./strokeRoom";
export * from "./layoutOrder";
export * from "./gridSpan";
export * from "./layoutItem";
export * from "./ownSize";
export * from "./withheld";
export { withheldWrites } from "./withheldWrites";
export { privateLibrary, type PrivateLibrary } from "./privateLibrary";
export * from "./withoutPrivateLayers";
export * from "./gridTracks";
export * from "./frameFromCells";
export * from "./colorChange";
export * from "./renameLayers";
export * from "./pageEdits";
export * from "./elements";
export {
  EXPORT_READING_FEATURE,
  MAX_ACCESSIBLE_LABEL,
  MAX_ALT_TEXT,
  MAX_LANGUAGE_TAG,
  accessibilityError,
  documentUsesLanguage,
  isPrivateLayer,
  keptAccessibility,
  languageError,
  lostDescriptions,
  mergedAccessibility,
  nodeUsesAccessibility,
  normalizedAccessibility,
  readingOperationIssue,
  shownAccessibility,
  type AccessibilitySettings,
} from "./reading";
export * from "./links";
export * from "./siteSearch";
export * from "./siteFiles";
export * from "./textParagraph";
export * from "./opacity";
export * from "./paintFields";
export * from "./icons";
export * from "./iconLayer";
export * from "./iconSets";
export { ICON_LICENSE_TEXTS } from "./iconLicenses";
export * from "./guides";
export * from "./textWeight";
export { CJK_FONTS, CJK_FONT_NOTICE, CJK_FONT_NOTICE_FILE, cjkFontFile, type CjkFont } from "./cjkFont";
export * from "./emojiFont";
export { cjkLanguageOf, cjkLanguagesOf, cjkWeight, isHangul, lettersSay, needsCjkFont, type LetterSigns } from "./cjkText";
export * from "./emojiText";
export * from "./emojiSwitch";
export * from "./textRuns";
export * from "./textLayout";
export * from "./textLists";
export * from "./widthOverrides";
export * from "./arrangeWidth";
export * from "./bidiCaret";
export * from "./snapshot";
export * from "./components";
export * from "./slots";
export { describeSlot, instanceSlotReport } from "./slotReport";
export * from "./componentSource";
export * from "./followComponents";
export * from "./followingStore";
export * from "./componentProperties";
export * from "./componentSets";
export * from "./widthVariant";
export * from "./componentDescription";
export { applyControlLooks, controlKey, controlsOfInstance, type ControlLook, type InstanceControl } from "./controlLooks";
export { directKeys, writeDefaults } from "./componentPropertyChange";
export * from "./tokens";
export * from "./tokenLibrary";
export * from "./surfaceTokens";
export * from "./variables";
export * from "./modes";
export * from "./styles";
export * from "./textStyleReset";
export * from "./hiddenByTokens";
export * from "./counterparts";
export * from "./variableRanges";
export * from "./dtcg";
export * from "./tokensStudio";
export * from "./dtcgModeFiles";
export * from "./tokenMerge";
export * from "./layout";
export * from "./selectionValues";
export * from "./turnedBox";
export * from "./pathRuns";

// M2-02: Assets and safe import/export archive.
export type {
  AssetDimensions,
  AssetEntry,
  AssetManifest,
  ArchiveDocumentSummary,
  ArchiveTokensSummary,
  ArchiveDependencySummary,
  ArchiveBriefSummary,
  SanitizeDiagnostic,
  SanitizedSvg,
  ImportArchive,
  ExportArchiveOptions,
} from "./types";

export {
  LHPROJ_ARCHIVE_VERSION,
  MAX_ASSET_BYTES,
  MAX_ARCHIVE_BYTES,
  MAX_ARCHIVE_DEPTH,
  MAX_ARCHIVE_ENTRIES,
  MAX_ARCHIVE_NAME_BYTES,
  MAX_SVG_BYTES,
  MAX_SVG_DEPTH,
  MAX_SVG_ELEMENTS,
  isUnsafeUri,
  isEventHandlerAttribute,
} from "./types";

export { sanitizeSvg, svgImportRejection } from "./svg";
export { svgSize, type SvgSize } from "./svgSize";
export { svgToLayers, MAX_SVG_SHAPES, type SvgLayerNames, type SvgLayers, type SvgPictureReason } from "./svgLayers";
export type { SvgSanitizeOptions } from "./svg";

export type { ArchiveLimits, SvgLimits, ParserBudget } from "./parserLimits";
export {
  ARCHIVE_LIMITS,
  SVG_LIMITS,
  ARCHIVE_PARSE_BUDGET_MS,
  SVG_PARSE_BUDGET_MS,
  budgetExceeded,
  normalizeEntryName,
} from "./parserLimits";

export type { GifInfo, ImageInfo, ImageValidationResult } from "./image";
export { isSvgText, validateImage, validateSvgXml, MAX_IMAGE_BYTES, MAX_GIF_FRAMES, GIF_LOOP_BLOCKS, gifInfo, gifPlayback } from "./image";

export type { ArchiveDecodeResult, ArchiveEntry, ArchiveResult, ArchiveParseOptions } from "./archive";
export {
  decodeArchiveBytes,
  encodeArchiveBytes,
  packArchive,
  packArchiveSync,
  unpackArchive,
  unpackArchiveBytes,
  hashBytes,
} from "./archive";

export type {
  ArchiveMigrationOptions,
  NewerFormatDetected,
  NewerFormatNotice,
} from "./migrations";
export {
  CURRENT_ARCHIVE_VERSION,
  CURRENT_DOCUMENT_FORMAT_VERSION,
  SUPPORTED_FORMAT_FEATURES,
  computeRequiredFeatures,
  createNewerFormatNotice,
  declaredInDocument,
  inspectRawDocumentForNewerFormat,
  listUnsupportedFeatures,
  readRequiredFeatures,
  withRequiredFeatures,
} from "./migrations";
export { PLANNED_FORMAT_FEATURES, type PlannedFeature } from "./plannedFeatures";

export { sha256Hex, sha256HexSync } from "./hash";
export { fileNamePart } from "./fileName";

export {
  compareLibraryToCode,
  componentContentHash,
  componentContractHash,
  componentVisualHash,
  componentDeprecationReport,
  createLibraryRelease,
  diffLibraryRecords,
  findLibraryDuplicates,
  libraryRecordsOf,
  parseCodeContracts,
  planInstanceMigration,
  sharedSet,
  libraryContentHash,
  normalizeComponentName,
  componentsInUse,
  documentInUse,
  setsForInstance,
  setsForValues,
  resolvePinnedLibrary,
  suggestComponentSelection,
  validateComponentDeprecation,
  validateLibraryVersion,
} from "./library";
export type {
  CodeComponentContract,
  CodeConsistencyMapping,
  CodeConsistencyReport,
  ComponentDeprecation,
  ComponentDeprecationReport,
  ComponentSelectionSuggestion,
  DocumentLibrary,
  LibraryContractChange,
  LibraryDiffChange,
  LibraryDiffEntry,
  LibraryContractFingerprint,
  LibraryDuplicateHit,
  LibraryDuplicateMember,
  InstanceMigrationItem,
  InstanceMigrationPlan,
  LibraryDuplicateReport,
  MigrationConflict,
  MigrationFieldMapEntry,
  LibraryRelease,
  LibraryReleaseComponentRecord,
  LibraryReleaseManifest,
  PinnedLibrary,
  RejectedNameMatch,
} from "./library";

export * from "./clipboard";
export * from "./exportAreas";
export * from "./pictureExport";
export * from "./prototype";

export type {
  AddActionInput,
  BriefAction,
  BriefAudience,
  BriefCoverage,
  BriefDecision,
  BriefDocument,
  BriefFlow,
  BriefIssue,
  BriefIssueCode,
  BriefPriority,
  BriefRequirement,
  BriefScenario,
  BriefScreen,
  BriefState,
  BriefStateException,
  BriefValidationOptions,
  BriefValidationResult,
  SupersedeDecisionInput,
} from "./brief";
export type { AddRequirementInput, AddScreenForRequirementInput, AddStateExceptionInput } from "./brief";
export {
  BRIEF_SCHEMA,
  BRIEF_STATE_EXCEPTIONS_FEATURE,
  addStateException,
  briefUsesStateExceptions,
  removeStateException,
  addAction,
  addAudience,
  addRequirement,
  addScenario,
  createEmptyBrief,
  isUntouchedStarterBrief,
  removeAudience,
  removeRequirement,
  removeScenario,
  updateAudience,
  updateScenario,
  createStarterBrief,
  currentAcceptedDecisions,
  isBriefDocument,
  linkScreenFrame,
  addScreenForRequirement,
  renameRequirement,
  updateBriefSummary,
  resolveRequirementReview,
  supersedeDecision,
  addDecision,
  updateRequirementAcceptance,
  validateBriefGraph,
} from "./brief";

export * from "./fontFile";
export * from "./privateLetters";
export * from "./missingFonts";
export * from "./projectFonts";
export * from "./fontUses";
export * from "./scriptFonts";
export * from "./animatedPictures";

