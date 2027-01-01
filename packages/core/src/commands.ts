// Atomic document commands and revision history — M1-03.
// All mutations go through `applyBatch` → `ApplyResult` (or `previewBatch` → `PreviewResult`),
// with strict graph validation, stale-revision conflict detection, idempotency replay and
// payload-mismatch checks, actor/permission hooks, locked-node protection, and undo/redo as
// new monotonic revisions. Framework-independent: no DOM, React, SDK, or network imports.
import { lookKeySpellings } from "./instanceLook";
import { pushImpact, type ImpactTarget } from "./pushImpact";
import { detachedLayerCount, MAX_DETACHED_LAYERS } from "./detachSize";
import { normalizedOwnSize, ownSizeError, ownsSide, type OwnSize } from "./ownSize";
import { markRedrawnIcon, styleIcon, swapIcon, type IconDrawing, type IconRef, type IconStyle } from "./icons";
import { detachedStylePatch, stylePlaces, type SavedStyle } from "./styles";
import { overrideProperty } from "./instanceValues";
import { changeModes, modeValuesIn, releaseModes, releaseUsing, type ModeMap, type ModesInUse, type ModeValue, type TokenMode } from "./modes";
import type {
  BaselineGrid,
  NodeSurface,
  Component,
  Document,
  FrameLayoutGrid,
  Node,
  Page,
  Layout,
  Paint,
  SizeMode,
  Geometry,
  Id,
  ExportAreaRect,
  PrototypeTrigger,
  PrototypeAction,
  PrototypeOverlay,
  PrototypeTransition,
  PrototypeVariantChange,
  TextBody,
  Token,
} from "./index";
import { deepFreeze, freezeSnapshotsByDefault, type DocumentSnapshot } from "./snapshot";
import {
  MAX_DOCUMENT_BYTES,
  MAX_QUALITY_REVIEWS,
  canonicalJson,
  componentsAsStored,
  documentWireByteLength,
  isValidId,
  nodePassesLocalChecks,
  nodeWireByteLength,
  validateStrict,
  wireValueByteLength,
} from "./index";
import { exportPresetsError, exportRowsError, normalizedExportPresets, normalizedExportRows, type ExportPreset, type ExportRow } from "./exportSettings";
import { normalizedPlacement, sizeModesForPlacement, type Placement } from "./placement";
import { gridCellError, normalizedGridCell, type GridCell } from "./gridPlace";
import { duplicatePage, moveToPage, type OperationDuplicatePage, type OperationMoveNodeToPage } from "./pageEdits";
import { holdPathBox } from "./pathBox";
import { gridSpanError, normalizedGridSpan, type GridSpan } from "./gridSpan";
import { gridRowsUsed, gridTracksError, sameRowTracks, storedGridLayout } from "./gridTracks";
import { normalizedStackOrder, stackOrderError } from "./layoutOrder";
import { layoutItemSetError, normalizedAlignSelf, normalizedKeepsSpace, normalizedMargin, normalizedSizeRel, type AlignSelf, type Margin, type SizeRel } from "./layoutItem";
import { opacityOperationIssue } from "./opacity";
import { elementOperationIssue, normalizedElement, type ElementSettings } from "./elements";
import { batchLinkIssue, isSiteTarget, linkOperationIssue, normalizedLayerLink, withoutSiteLinksInComponent, type LayerLink } from "./links";
import { normalizedAccessibility, readingOperationIssue, type AccessibilitySettings } from "./reading";
import { assignPagePaths, fixHomePagePath, normalizePageWeb, normalizeSite, pagePathsError, pageWebShapeError, reservedWebPath, siteShapeError, webPathShapeError, type PageWeb, type SiteSettings } from "./siteSearch";
import { MAX_SITE_FILES, MAX_SITE_FILES_TOTAL_BYTES, normalizeSiteFiles, siteFileByteLength, siteFileFolderError, siteFilePathError, siteFileTextError, withoutLeadingBom } from "./siteFiles";
import { canvasColorError, normalizedPaintFields } from "./paintFields";
import { cleanGuide, guidesError, type Guide, type GuideAxis } from "./guides";
import type { Rgba } from "./surface";
import { normalizedShape, type LayerShape } from "./shapes";
import { closeTextBlocks } from "./textLayout";
import { MAX_LIST_ITEMS_PER_TEXT, formatList, keepListItems, listFormatError, listItemsOf, paragraphCount, type TextListFormat } from "./textLists";
import { dropAbsentTextValues, textOperationIssue } from "./textParagraph";
import { textLanguageError, type TextLanguage } from "./scriptFonts";
import { MAX_ANIMATED_PICTURES, isSha256Hex, normalizedAnimatedPictures } from "./animatedPictures";
import { charLength, formatRuns, reconcileRuns, runFaceIssue, runsOf, sameStyle, textFormatError, tidyRuns, runsError, type TextFormat, type StyledRange } from "./textRuns";
import { resolveNodeTypography, effectiveArtworkTheme } from "./tokens";
import { LICENSE_NOT_STATED, projectFontsError, type ProjectFont } from "./projectFonts";
import { fontUses } from "./fontUses";
import {
  MAX_BREAKPOINTS,
  breakpointsError,
  clearOverrideValues,
  setOverrideValues,
  sortedBreakpoints,
  widthOverrideSetError,
  type BreakpointRange,
  type OverridableProperty,
  type WidthOverrideSet,
} from "./widthOverrides";
import {
  PROTOTYPE_MAX_LINKS,
  checkLinkAction,
  checkTriggerAndDelay,
  linkActionFields,
  normalizePagePrototype,
  owningFrame,
  syncOwnFrameTargets,
  variantChangeProblem,
} from "./prototype";
import {
  affectedInstanceIds,
  buildDetachedSubtree,
  componentUsage,
  parsePropertyPath,
  planInstanceSwap,
  resolveInstance,
  validateOverrideEntry,
  componentAtPath,
  findComponentProperty,
  type ComponentProperty,
  slotComponent,
  validateVariantSelection,
  overrideKeyAllowed,
  resolveNestedOverridePath,
  chosenComponentId,
  levelValues,
  type ComponentSlot,
  type ComponentVariant,
  type VariantAxis,
  seenInPlace,
  seenLayer,
  swapValues,
  writeOwnValues,
} from "./components";
import { resolvePinnedLibrary } from "./library";
import { tidyWords } from "./componentDescription";
import { applySlotKeys, followingSlots, keepBeside, placeInSlot, planSlotSettle, sameSlotOf, slotRefusalDetails } from "./slotCommands";
import { carrySlotContent, noSlotFor } from "./slots";
import { changedFields, componentSource, sameLayerValue, planComponentLayers, sourceLayers, sourceWaits, writeIntoSource } from "./componentSource";
import { propertyKey, propertyTargets } from "./componentProperties";
import {
  carriedChoices,
  carryAxisStates, carryWidthAxis,
  carryInnerValues,
  componentSetsIssue,
  dropResting,
  innerChoices,
  isRestingValue,
  memberFor,
  nearestMember,
  orphanedResting,
  ownRuleChoices,
  restingText,
  setOfComponent,
  siblingsOf,
  variantSwitch,
  type ComponentSet,
  type ComponentSetAxis,
  type ComponentSetMember,
} from "./componentSets";
import { dropDirectValues, followDefaults, planPropertyChange, propertyReferenceIssue, renamedChoicesIssue, writeDefaults, type RenamedChoice } from "./componentPropertyChange";
import { propertyDefinitionsIssue, tokenValueId } from "./componentProperties";
import {
  componentsInUse,
  createLibraryRelease,
  libraryContentHash,
  compareLibraryToCode,
  planInstanceMigration,
  mapOverrides,
  sharedSet,
  setsForInstance,
  setsForValues,
  validateLibraryVersion,
  type CodeComponentContract,
  type MigrationFieldMapEntry,
} from "./library";
import {
  bindingAccepts,
  bindingKinds,
  releasedTokenPlaces,
  tokenUsage,
  variantUsesToken,
  bindingKindsText,
  TEXT_BINDING_PROPERTIES,
  boundTokenId,
  type ArtworkTheme,
  type TokenBindingProperty,
  type TokenBindings,
  type TokenModes,
  type TokenTier,
} from "./tokens";
import { describeItem, itemTokenIds, itemTokenUses, withItemToken, type ItemTokenProperty, type SurfaceItemRef } from "./surfaceTokens";
import { scopeAllows, scopeOfBinding, type TokenCollection, type TokenScope } from "./tokenLibrary";

export type Revision = number;
export type UndoRef = number | null;
export type IdempotencyKey = string;
export const DEFAULT_MAX_HISTORY_ENTRIES = 50;

export type ActorKind = "owner" | "editor" | "viewer" | "ai_agent" | "mcp_tool" | "plugin";
export type PermissionScope = "preview" | "write" | "undo_redo";

export interface Actor {
  id: string;
  kind: ActorKind;
  scopes: PermissionScope[];
}

export function createOwnerActor(id = "local-owner"): Actor {
  return { id, kind: "owner", scopes: ["preview", "write", "undo_redo"] };
}

export function createEditorActor(id: string): Actor {
  return { id, kind: "editor", scopes: ["preview", "write", "undo_redo"] };
}

export function createViewerActor(id: string): Actor {
  return { id, kind: "viewer", scopes: ["preview"] };
}

export function createAiAgentActor(id: string): Actor {
  return { id, kind: "ai_agent", scopes: ["preview", "write"] };
}

export function createMcpToolActor(id: string): Actor {
  return { id, kind: "mcp_tool", scopes: ["preview", "write"] };
}

export interface Approval {
  id: string;
  actor_id: string;
  expected_revision: Revision;
  operations_digest: string;
  single_use: boolean;
}

export type CommandAction = "apply" | "preview" | "undo" | "redo";

export interface PermissionRequest {
  actor: Actor;
  action: CommandAction;
  document_id: Id;
  revision: Revision;
  operations: Operation[];
  target_ids: Id[];
  approval?: Approval;
  operations_digest: string;
}

export type PermissionDecision = { ok: true } | { ok: false; reason: string };
export type PermissionHook = (request: PermissionRequest) => PermissionDecision;

export function defaultPermissionPolicy(request: PermissionRequest): PermissionDecision {
  const { actor, action } = request;
  if (action === "preview") {
    if (!actor.scopes.includes("preview")) {
      return { ok: false, reason: `actor '${actor.id}' lacks preview scope` };
    }
    return { ok: true };
  }
  if (action === "apply") {
    if (!actor.scopes.includes("write")) {
      return { ok: false, reason: `actor '${actor.id}' lacks write scope` };
    }
    if (actor.kind === "owner" || actor.kind === "editor") {
      return { ok: true };
    }
    if (actor.kind === "viewer") {
      return { ok: false, reason: `viewer actor '${actor.id}' cannot apply mutations` };
    }
    const approval = request.approval;
    if (!approval) {
      return {
        ok: false,
        reason: `actor '${actor.id}' (${actor.kind}) requires explicit approval for apply`,
      };
    }
    if (approval.actor_id !== actor.id) {
      return { ok: false, reason: "approval actor_id mismatch" };
    }
    if (approval.expected_revision !== request.revision) {
      return { ok: false, reason: "approval expected_revision mismatch" };
    }
    if (approval.operations_digest !== request.operations_digest) {
      return { ok: false, reason: "approval operations_digest mismatch" };
    }
    return { ok: true };
  }
  // undo / redo
  if (!actor.scopes.includes("undo_redo")) {
    return { ok: false, reason: `actor '${actor.id}' lacks undo_redo scope` };
  }
  if (actor.kind === "owner" || actor.kind === "editor") {
    return { ok: true };
  }
  return {
    ok: false,
    reason: `actor '${actor.id}' (${actor.kind}) is not permitted to perform history operations`,
  };
}

export interface NodePatch {
  name?: string;
  visible?: boolean;
  locked?: boolean;
  geometry?: Geometry;
  layout?: Layout;
  size_mode?: [SizeMode, SizeMode];
  min?: [number, number];
  max?: [number, number];
  paint?: Paint;
  asset_ref?: string | null;
  component_ref?: Id | null;
  semantic_role?: string | null;
  text?: TextBody | null;
  overrides?: Record<string, unknown>;
  token_bindings?: TokenBindings | null;
  variant?: Record<string, string> | null;
  layout_grids?: FrameLayoutGrid[] | null;
  baseline_grid?: BaselineGrid | null;
  surface?: NodeSurface | null;
  /** `null` and 1 remove the field (`paint.opacity.1`). */
  opacity?: number | null;
  /** The factor of the fill token (`tokens.types.2`); `null` and 1 remove the field. */
  fill_color_opacity?: number | null;
  /** `false`: the frame no longer clips (`paint.clip.1`); `true` and `null` remove the field. */
  clip_content?: boolean | null;
  /** The modes the layer is seen in, by collection (`tokens.modes.2`); `null` and `{}` remove the field. */
  modes?: ModeMap | null;
  /** A saved appearance and a saved effect style (`styles.saved.1`); `null` takes it off. */
  style?: string | null;
  effect_style?: string | null;
  /** The variables that choose the variant of an instance; `null` and `{}` remove the field. */
  variant_tokens?: Record<string, string> | null;
  /** The icon record (`icons.1`); `null` removes it. A patch that redraws an icon without it marks the icon detached. */
  icon?: IconRef | null;
  /**
   * The sides whose size an instance says itself (`components.sizing.1`). `null` or two times false: both follow the
   * component again, and a side that is given back takes the component's size and mode unless the patch has them.
   */
  own_size?: OwnSize | null;
  /** All rows of the layer (`export.settings.1`); `null` and `[]` remove them. */
  export_settings?: ExportRow[] | null;
  /** Tag and role in exported code (`export.elements.1`); replaces the whole record, `null` removes it. */
  element?: ElementSettings | null;
  /** Replaces what a screen reader hears of the layer; `null` removes it (export.reading.1). */
  accessibility?: AccessibilitySettings | null;
  /** A polygon, star or arc (`shapes.1`); `null` removes it. */
  shape?: LayerShape | null;
  /** Where the layer goes on the site (`links.site.1`); replaces the whole record, `null` removes it. */
  link?: LayerLink | null;
  /** Drawing order among the siblings of an auto layout (`layout.order.1`); `null` and `0` remove it. */
  stack_order?: number | null;
}

/** Give an icon layer another drawing and keep its place, size, color, label and line width (`icons.1`). */
export interface OperationSwapIcon {
  kind: "SwapIcon";
  id: Id;
  drawing: IconDrawing;
}

/** Color, line width and label of one icon layer (`icons.1`). */
export interface OperationSetIconStyle {
  kind: "SetIconStyle";
  id: Id;
  style: IconStyle;
}

export interface ComponentNodePatch {
  id: Id;
  patch: NodePatch;
}

export interface ComponentPatch {
  name?: string;
  group?: string | null;
  /** Null or an empty text removes the description. */
  description?: string | null;
  /** All words to find the component by; null or an empty list removes them. */
  keywords?: string[] | null;
  overrides_whitelist?: string[];
  variant_axes?: VariantAxis[] | null;
  variants?: ComponentVariant[] | null;
  /** Replace or clear named content slots. A slot cycle is rejected by document validation. */
  slots?: ComponentSlot[] | null;
  /**
   * All properties of the component, in their order; null removes them. What instances lose by it is listed and
   * refused without `confirm` on the operation. A new default is written into the layers.
   */
  properties?: ComponentProperty[] | null;
  /** Choices that `properties` has under a new word: every instance that has the old word gets the new one. */
  renamed_choices?: RenamedChoice[] | null;
  /** Nested instances whose properties an instance of this component shows; null removes the list. */
  nested_properties?: string[] | null;
  /** Set or clear a deprecation notice (DS12). Null clears it. Instances are not deleted. */
  deprecation?: import("./library").ComponentDeprecation | null;
  /** Keys an instance may not newly set (`components.overrides.2`); null or [] removes them. */
  locked_overrides?: string[] | null;
  /** Turn on or off updating the component by hand (`components.follow.1`); null or false removes it. */
  update_by_hand?: true | null;
  node_patches?: ComponentNodePatch[];
  /**
   * All layers of the component, in place of the ones it has; the root keeps its id. Instances follow. What pointed to
   * a layer that is gone goes with it, and only with `confirm` on the operation. Applied before `node_patches`.
   */
  nodes?: Node[];
}

export interface TokenPatch {
  name?: string;
  value?: unknown;
  alias?: Id | null;
  modes?: TokenModes | null;
  /** DS01: set the tier (`null` clears it back to unclassified). */
  tier?: TokenTier | null;
  /** `null` takes the token out of its collection, or removes the description or the scopes. */
  collection?: Id | null;
  description?: string | null;
  scopes?: TokenScope[] | null;
  /** The values of the modes other than the default (`tokens.modes.2`); `null` and `{}` remove them. */
  mode_values?: Record<string, ModeValue> | null;
}

export interface OperationCreateTokenCollection {
  kind: "CreateTokenCollection";
  collection: TokenCollection;
}

export interface OperationUpdateTokenCollection {
  kind: "UpdateTokenCollection";
  id: Id;
  patch: { name?: string; description?: string | null; modes?: TokenMode[] | null; default_mode?: string | null };
  /** Removes modes that pages and layers name; they follow the default afterwards. */
  detach?: boolean;
}

/** Its tokens stay, in no collection. */
export interface OperationDeleteTokenCollection {
  kind: "DeleteTokenCollection";
  id: Id;
  /** Deletes a collection whose modes pages and layers name. */
  detach?: boolean;
}

/** Puts a collection before another one; `null` puts it last. */
export interface OperationMoveTokenCollection {
  kind: "MoveTokenCollection";
  id: Id;
  before: Id | null;
}

/** Puts tokens, in the given order, before another one; `null` puts them last. */
export interface OperationMoveTokens {
  kind: "MoveTokens";
  ids: Id[];
  before: Id | null;
}

export interface OperationCreateToken {
  kind: "CreateToken";
  token: Token;
}

export interface OperationUpdateToken {
  kind: "UpdateToken";
  id: Id;
  patch: TokenPatch;
}

export interface OperationDeleteToken {
  kind: "DeleteToken";
  id: Id;
}

/** A patch of `manifest.site` (`site.search.1`): a key that is absent stays, `null` (and `false` for `hidden`) clears. */
export interface OperationSetSite {
  kind: "SetSite";
  patch: { url?: string | null; icon?: SiteSettings["icon"] | null; hidden?: true | boolean | null };
}

/** A patch of a page's `web` (`site.search.1`): a key that is absent stays, `null` (and `false` for `hidden`) clears. */
export interface OperationSetPageWeb {
  kind: "SetPageWeb";
  id: Id;
  patch: { path?: string | null; title?: string | null; description?: string | null; image?: PageWeb["image"] | null; hidden?: true | boolean | null };
}

/** Add or replace a custom text file on the exported website (`site.files.1`). */
export interface OperationPutSiteFile {
  kind: "PutSiteFile";
  path: string;
  text: string;
}

/** Delete a custom text file from the exported website (`site.files.1`). */
export interface OperationDeleteSiteFile {
  kind: "DeleteSiteFile";
  path: string;
}

/** The language of the project, or of one page when it differs; `null` leaves it to be guessed (export.reading.1). */
export interface OperationSetLanguage {
  kind: "SetLanguage";
  page_id?: Id;
  language: string | null;
}

export interface OperationSetArtworkTheme {
  kind: "SetArtworkTheme";
  theme: ArtworkTheme;
}

export interface OperationBindToken {
  kind: "BindToken";
  node_id: Id;
  property: TokenBindingProperty;
  token_id: Id | null;
  override_key?: string | null;
}

/** V5-F05: the color of an item of a surface, or the width of a stroke, from a token. Null takes it away. */
export interface OperationBindItemToken extends SurfaceItemRef {
  kind: "BindItemToken";
  node_id: Id;
  property: ItemTokenProperty;
  token_id: Id | null;
}

export interface OperationCreateComponent {
  kind: "CreateComponent";
  component: Component;
}

export interface OperationUpdateComponent {
  kind: "UpdateComponent";
  id: Id;
  patch: ComponentPatch;
  /**
   * Must be true when `patch.nodes` takes away what instances, variants, properties or slots use, or when a change
   * of the slots removes content or moves it into a frame.
   */
  confirm?: true;
  /** Content of a slot that the change takes away stays next to its instance. */
  keep_content?: true;
}

export interface OperationDeleteComponent {
  kind: "DeleteComponent";
  id: Id;
  detach_instances?: boolean;
  /** For a variant of a set: must be true when instances use it (they move to the nearest variant) or values are lost. */
  confirm?: true;
}

export interface OperationCreateComponentSet {
  kind: "CreateComponentSet";
  set: ComponentSet;
}

export interface OperationUpdateComponentSet {
  kind: "UpdateComponentSet";
  id: Id;
  /** `width_axis: null` stops the set following the width. */
  patch: { name?: string; axes?: ComponentSetAxis[]; members?: ComponentSetMember[]; width_axis?: string | null };
  /** Must be true when values kept for another variant would have no variant left that takes them. */
  confirm?: true;
}

export interface OperationDeleteComponentSet {
  kind: "DeleteComponentSet";
  id: Id;
  confirm?: true;
}

export interface OperationCreateInstance {
  kind: "CreateInstance";
  id: Id;
  component_id: Id;
  parent_id?: Id | null;
  page_id?: Id | null;
  name?: string;
  geometry?: Geometry;
  variant?: Record<string, string>;
  overrides?: Record<string, unknown>;
  /** Under an instance: the id of the slot the new one goes into. Absent: the first. */
  slot?: string;
}

export interface OperationSetOverride {
  kind: "SetOverride";
  instance_id: Id;
  key: string;
  value: unknown;
}

export interface OperationResetOverride {
  kind: "ResetOverride";
  instance_id: Id;
  key?: string | null;
}

/** Give back an instance's own values: write them into the component, and the source, and take them off the instance. */
export interface OperationPushOverrides {
  kind: "PushOverrides";
  instance_id: Id;
  /** The keys to push; all of the instance's values when absent. */
  keys?: string[] | null;
  /** Without it, a push that changes other instances is refused, carrying the numbers. */
  confirm?: boolean;
}

export interface OperationSetInstanceVariant {
  kind: "SetInstanceVariant";
  instance_id: Id;
  variant: Record<string, string>;
}

export interface OperationDetachInstance {
  kind: "DetachInstance";
  instance_id: Id;
  /** Also every instance inside, the content of slots included. Refused over 10 000 resulting layers. */
  deep?: boolean;
}

export interface OperationSwapInstance {
  kind: "SwapInstance";
  instance_id: Id;
  target_component_id: Id;
  /** Required when the swap drops incompatible variant values or overrides (DS08). */
  confirm?: boolean;
}

export interface OperationPublishLibraryRelease {
  kind: "PublishLibraryRelease";
  version: string;
}

export interface OperationPinLibraryRelease {
  kind: "PinLibraryRelease";
  /** Null clears the pin and reproduces the live library. */
  version: string | null;
}

export interface OperationMigrateInstances {
  kind: "MigrateInstances";
  instance_ids: Id[];
  target_component_id: Id;
  field_map: MigrationFieldMapEntry[];
  /** Required to write. An unresolved conflict blocks the batch even when set. */
  confirm?: boolean;
}

export interface OperationRecordCodeConsistency {
  kind: "RecordCodeConsistency";
  /** Null means the repository source cannot be read. */
  code_contracts: CodeComponentContract[] | null;
}

export interface OperationCreatePage {
  kind: "CreatePage";
  id: Id;
  name: string;
}

export interface OperationRenamePage {
  kind: "RenamePage";
  id: Id;
  name: string;
}

/** The color behind the frames of a page in the editor (`page.canvas.1`); `null` takes it away. */
export interface OperationSetPageCanvas {
  kind: "SetPageCanvas";
  id: Id;
  color: Rgba | null;
}

export interface OperationCreateStyle {
  kind: "CreateStyle";
  style: SavedStyle;
}

/** `null` removes the description, a list or the blur. The kind of a style stays. */
export interface OperationUpdateStyle {
  kind: "UpdateStyle";
  id: Id;
  patch: { name?: string; description?: string | null; fills?: SavedStyle["fills"] | null; strokes?: SavedStyle["strokes"] | null; shadows?: SavedStyle["shadows"] | null; blur?: SavedStyle["blur"] | null; more_blur?: SavedStyle["more_blur"] | null; corners?: SavedStyle["corners"] | null };
}

export interface OperationDeleteStyle {
  kind: "DeleteStyle";
  id: Id;
  /** Deletes a style that layers have; they keep the look it gave them. */
  detach?: boolean;
}

/** Puts a style at `index` in the whole list of styles; the index counts the list after the move. */
export interface OperationMoveStyle {
  kind: "MoveStyle";
  id: Id;
  index: number;
}

/** The modes a page is seen in (`tokens.modes.2`); `null` and `{}` remove them. */
export interface OperationSetPageModes {
  kind: "SetPageModes";
  id: Id;
  modes: ModeMap | null;
}

/** Which fonts the app fetches the document uses: color emoji (`text.emoji.1`), Japanese or Korean (`text.cjk.1`). */
export interface OperationSetFallbackFonts {
  kind: "SetFallbackFonts";
  /** Each switch that is given is set; one that is left out stays. */
  emoji?: boolean;
  /** The language Han, kana and Hangul are drawn with; `null` takes the switch away. */
  cjk?: TextLanguage | null;
}

/** Name pictures that move, by their SHA-256. Each list that is given is applied; adding one that is there changes nothing. */
export interface OperationSetAnimatedPictures {
  kind: "SetAnimatedPictures";
  add?: string[];
  remove?: string[];
}

export interface OperationReorderPage {
  kind: "ReorderPage";
  id: Id;
  index: number;
}

export interface OperationDeletePage {
  kind: "DeletePage";
  id: Id;
  replacement_page?: { id: Id; name: string };
}

export interface OperationCreateSection {
  kind: "CreateSection";
  page_id: Id;
  id: Id;
  name: string;
  frame_ids?: Id[];
}

export interface OperationRenameSection {
  kind: "RenameSection";
  page_id: Id;
  id: Id;
  name: string;
}

export interface OperationDeleteSection {
  kind: "DeleteSection";
  page_id: Id;
  id: Id;
}

export interface OperationSetSectionFrames {
  kind: "SetSectionFrames";
  page_id: Id;
  id: Id;
  frame_ids: Id[];
}

/** A guide of the page, or with `node_id` of one of its frames. */
export interface OperationAddGuide {
  kind: "AddGuide";
  page_id: Id;
  node_id?: Id | null;
  guide: Guide;
}

export interface OperationUpdateGuide {
  kind: "UpdateGuide";
  page_id: Id;
  node_id?: Id | null;
  id: Id;
  axis?: GuideAxis;
  position?: number;
  locked?: boolean;
  /** `null` removes the color. */
  color?: Rgba | null;
  /** The frame that gets the guide, `null` for the page; `position` is then in the coordinates of the new owner. */
  to?: Id | null;
}

export interface OperationRemoveGuide {
  kind: "RemoveGuide";
  page_id: Id;
  node_id?: Id | null;
  id: Id;
}

export interface OperationCreateExportArea {
  kind: "CreateExportArea";
  page_id: Id;
  id: Id;
  name: string;
  rect: ExportAreaRect;
}

export interface OperationUpdateExportArea {
  kind: "UpdateExportArea";
  page_id: Id;
  id: Id;
  /** `export_settings` replaces all rows of the area; `null` and `[]` remove them. */
  patch: { name?: string; rect?: ExportAreaRect; export_settings?: ExportRow[] | null };
}

/** The export presets of the document (`export.settings.1`): the list takes the place of the one before. */
export interface OperationSetExportPresets {
  kind: "SetExportPresets";
  presets: ExportPreset[];
}

export interface OperationDeleteExportArea {
  kind: "DeleteExportArea";
  page_id: Id;
  id: Id;
}

export interface OperationSetPrototypeStartFrame {
  kind: "SetPrototypeStartFrame";
  page_id: Id;
  /** Frame to start from; null clears the start frame. */
  frame_id: Id | null;
}

export interface OperationCreatePrototypeLink {
  kind: "CreatePrototypeLink";
  page_id: Id;
  id: Id;
  source_node_id: Id;
  trigger: PrototypeTrigger;
  target_frame_id: Id;
  /** Required for `after_delay` (100..60000 ms), forbidden otherwise. */
  delay_ms?: number;
  /** Absent = navigate. For `close_overlay`/`set_variant` the target is the frame that owns the source. */
  action?: PrototypeAction;
  /** Required with `open_overlay`, forbidden otherwise. */
  overlay?: PrototypeOverlay;
  /** Required with `set_variant`, forbidden otherwise. */
  variant_change?: PrototypeVariantChange;
  /** Absent = instant. */
  transition?: PrototypeTransition;
}

export interface OperationDeletePrototypeLink {
  kind: "DeletePrototypeLink";
  page_id: Id;
  id: Id;
}

/** Persist a manual-review mark (`document.quality_reviews`). Replaces the mark for the same rule and node. */
export interface OperationSetQualityReview {
  kind: "SetQualityReview";
  rule: string;
  node_id: Id;
  /** Content fingerprint of the judged inputs; the mark stops counting when the node's fingerprint differs. */
  fingerprint: string;
  actor: string;
  /** ISO timestamp supplied by the caller so replaying a batch is deterministic. */
  at: string;
}

export interface OperationClearQualityReview {
  kind: "ClearQualityReview";
  rule: string;
  node_id: Id;
}

/** Keep a font file in the project. Its bytes are stored by the host as the asset of the same SHA-256. */
export interface OperationAddProjectFont {
  kind: "AddProjectFont";
  font: ProjectFont;
}

/** Refused while a layer or a text style is drawn with the file. */
export interface OperationRemoveProjectFont {
  kind: "RemoveProjectFont";
  sha256: string;
}

export interface OperationSetProjectFontLicense {
  kind: "SetProjectFontLicense";
  sha256: string;
  /** What the user states; empty is stored as "not stated". */
  license: string;
}

export interface OperationCreateNode {
  kind: "CreateNode";
  node: Node;
  page_id?: Id | null;
}

/** Style a part of a text. Positions count characters; the selection is widened to whole characters. */
export interface OperationFormatText {
  kind: "FormatText";
  id: Id;
  start: number;
  end: number;
  format: TextFormat;
}

/**
 * Make the paragraphs `from` to `to` (not included) of a text items of a list as `list` says, or plain again
 * (`null`). Paragraphs are what stands between line feeds, counted from 0.
 */
export interface OperationFormatList {
  kind: "FormatList";
  id: Id;
  from: number;
  to: number;
  list: TextListFormat | null;
}

/** Replace all ranges of a text. */
export interface OperationSetTextRuns {
  kind: "SetTextRuns";
  id: Id;
  runs: StyledRange[];
}

export interface OperationUpdateNode {
  kind: "UpdateNode";
  id: Id;
  patch: NodePatch;
}

export interface OperationMoveNode {
  kind: "MoveNode";
  id: Id;
  parent_id: Id | null;
  index?: number;
  /** Under an instance: the id of the slot the layer goes into. */
  slot?: string;
}

export interface OperationDeleteNode {
  kind: "DeleteNode";
  id: Id;
}

export interface OperationSetLayout {
  kind: "SetLayout";
  id: Id;
  layout: Layout;
}

/**
 * Take a node out of its parent's flow and pin it to the parent's border box
 * (`layout.out-of-flow.1`), or put it back in flow with `placement: null`. One revision.
 * `size_mode` is normalised so the stored node is valid (stretch -> fill, other anchors never
 * fill). `position` (parent-relative) is written to `geometry.x/y` in the same revision, so a
 * detach can leave the layer where it is. Instances inherit the field from their component;
 * there is no instance override of it in v1.
 */
export interface OperationSetPlacement {
  kind: "SetPlacement";
  id: Id;
  placement: Placement | null;
  position?: { x: number; y: number };
}

/** Columns a grid child occupies (`layout.grid-span.1`); null or 1 removes the field. One revision. */
export interface OperationSetGridSpan {
  kind: "SetGridSpan";
  id: Id;
  grid_span: GridSpan | null;
}

/** The cell, row span and alignment of a grid child (`layout.grid-place.1`); null removes them. One revision. */
export interface OperationSetGridCell {
  kind: "SetGridCell";
  id: Id;
  grid_cell: GridCell | null;
}

/**
 * The layout item settings of a layer inside a row, a column, a wrapping row or a grid
 * (`layout.item.1`). Each key of `set` sets or clears one field; `null` clears and a key left out
 * leaves the field as it is. One revision. Instances inherit the fields from their component and
 * may not override them; width ranges may override them.
 */
export interface OperationSetLayoutItem {
  kind: "SetLayoutItem";
  id: Id;
  set: { align_self?: AlignSelf | null; margin?: Margin | null; keeps_space?: boolean | null; size_rel?: SizeRel | null };
}

/** Add a width range (`layout.width-overrides.1`). Ranges are half-open and must not overlap. */
export interface OperationDefineBreakpoint {
  kind: "DefineBreakpoint";
  breakpoint: BreakpointRange;
}

/** Replace the range with the same id. Node overrides keep pointing at it. */
export interface OperationUpdateBreakpoint {
  kind: "UpdateBreakpoint";
  breakpoint: BreakpointRange;
}

/** Delete a range and, in the same revision, every override reference to it. */
export interface OperationDeleteBreakpoint {
  kind: "DeleteBreakpoint";
  id: Id;
}

/** Merge `set` into the node's override of every listed range (`layout.width-overrides.1`). */
export interface OperationSetWidthOverride {
  kind: "SetWidthOverride";
  id: Id;
  range_ids: Id[];
  set: WidthOverrideSet;
}

/** Back to inherited: remove `properties` (all when omitted) from the listed ranges' override. */
export interface OperationClearWidthOverride {
  kind: "ClearWidthOverride";
  id: Id;
  range_ids: Id[];
  properties?: OverridableProperty[] | null;
}

export interface OperationSetStyle {
  kind: "SetStyle";
  id: Id;
  paint: Paint;
}

export type Operation =
  | OperationCreatePage
  | OperationRenamePage
  | OperationSetPageCanvas
  | OperationSetPageModes
  | OperationCreateStyle
  | OperationUpdateStyle
  | OperationDeleteStyle
  | OperationMoveStyle
  | OperationSetFallbackFonts
  | OperationSetAnimatedPictures
  | OperationReorderPage
  | OperationDeletePage
  | OperationDuplicatePage
  | OperationMoveNodeToPage
  | OperationCreateSection
  | OperationRenameSection
  | OperationDeleteSection
  | OperationSetSectionFrames
  | OperationAddGuide
  | OperationUpdateGuide
  | OperationRemoveGuide
  | OperationCreateExportArea
  | OperationUpdateExportArea
  | OperationDeleteExportArea
  | OperationSetExportPresets
  | OperationSetPrototypeStartFrame
  | OperationCreatePrototypeLink
  | OperationDeletePrototypeLink
  | OperationSetQualityReview
  | OperationClearQualityReview
  | OperationFormatText
  | OperationFormatList
  | OperationSetTextRuns
  | OperationAddProjectFont
  | OperationRemoveProjectFont
  | OperationSetProjectFontLicense
  | OperationCreateNode
  | OperationUpdateNode
  | OperationSwapIcon
  | OperationSetIconStyle
  | OperationMoveNode
  | OperationDeleteNode
  | OperationSetLayout
  | OperationSetPlacement
  | OperationSetGridSpan
  | OperationSetGridCell
  | OperationSetLayoutItem
  | OperationDefineBreakpoint
  | OperationUpdateBreakpoint
  | OperationDeleteBreakpoint
  | OperationSetWidthOverride
  | OperationClearWidthOverride
  | OperationSetStyle
  | OperationCreateToken
  | OperationUpdateToken
  | OperationDeleteToken
  | OperationCreateTokenCollection
  | OperationUpdateTokenCollection
  | OperationDeleteTokenCollection
  | OperationMoveTokenCollection
  | OperationMoveTokens
  | OperationSetArtworkTheme
  | OperationSetSite
  | OperationSetPageWeb
  | OperationPutSiteFile
  | OperationDeleteSiteFile
  | OperationSetLanguage
  | OperationBindToken
  | OperationBindItemToken
  | OperationCreateComponent
  | OperationUpdateComponent
  | OperationDeleteComponent
  | OperationCreateComponentSet
  | OperationUpdateComponentSet
  | OperationDeleteComponentSet
  | OperationCreateInstance
  | OperationSetOverride
  | OperationResetOverride
  | OperationPushOverrides
  | OperationSetInstanceVariant
  | OperationDetachInstance
  | OperationSwapInstance
  | OperationPublishLibraryRelease
  | OperationPinLibraryRelease
  | OperationMigrateInstances
  | OperationRecordCodeConsistency;

export interface Batch {
  expected_revision: Revision;
  idempotency_key?: IdempotencyKey;
  operations: Operation[];
  actor?: Actor;
  approval?: Approval;
}

export interface ApplyResult {
  revision: Revision;
  changed_ids: Id[];
  undo_ref: UndoRef;
  /**
   * What was applied, when a store added to the batch (`createFollowingStore`). Whoever writes the edit
   * down to play it again writes these, not the batch it handed over.
   */
  operations?: readonly Operation[];
}

export interface PreviewDiff {
  added_ids: Id[];
  removed_ids: Id[];
  modified_ids: Id[];
  affected_instance_ids?: Id[];
  dependency_counts?: Record<string, number>;
  affected_page_ids?: Id[];
  affected_frame_ids?: Id[];
}

export interface PreviewResult {
  base_revision: Revision;
  revision: Revision;
  changed_ids: Id[];
  valid: boolean;
  diff: PreviewDiff;
}

export class CommandError extends Error {
  readonly code:
    | "REVISION_CONFLICT"
    | "VALIDATION"
    | "NODE_NOT_FOUND"
    | "TOKEN_NOT_FOUND"
    | "TOKEN_IN_USE"
    | "TOKEN_OUT_OF_SCOPE"
    | "MODE_IN_USE"
    | "STYLE_IN_USE"
    | "COMPONENT_NOT_FOUND"
    | "MISSING_SOURCE"
    | "INVALID_VARIANT"
    | "INVALID_OVERRIDE"
    | "OVERRIDE_LOCKED"
    | "PUSH_CONFIRM"
    | "INVALID_SWAP"
    | "LIBRARY_VERSION"
    | "MIGRATION_BLOCKED"
    | "FONT_IN_USE"
    | "SLOT_VIOLATION"
    | "IDEMPOTENCY_MISMATCH"
    | "NOTHING_TO_UNDO"
    | "NOTHING_TO_REDO"
    | "FORBIDDEN"
    | "LOCKED";
  readonly details?: unknown;

  constructor(
    code: CommandError["code"],
    message: string,
    details?: unknown
  ) {
    super(message);
    this.name = "CommandError";
    this.code = code;
    this.details = details;
  }
}

export type CommandResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: CommandError };

/**
 * Why `node` may not use what its surface now refers to: a token taken at a place outside its scope. A use
 * that the layer had at such a place before may move, be copied or stay.
 */
function itemScopeError(document: Document, node: Node, before: Node["surface"]): CommandError | null {
  const held = new Set(itemTokenUses(before).map((use) => `${use.scope} ${use.token_id}`));
  for (const use of itemTokenUses(node.surface)) {
    if (held.has(`${use.scope} ${use.token_id}`)) continue;
    const token = document.tokens.find((t) => t.id.value === use.token_id);
    if (!token || scopeAllows(token, use.scope)) continue;
    return commandError(
      "TOKEN_OUT_OF_SCOPE",
      `Token '${token.name}' is for ${token.scopes!.join(", ")} only, not for ${use.scope} of layer '${node.name}'`,
      { tokenId: use.token_id, tokenName: token.name, property: use.property, scope: use.scope, allowed: token.scopes },
    );
  }
  return null;
}

/** Where a token is used, by name: layers, layers of components, variants, published releases and other tokens. */
export function tokenPlaces(document: Document, tokenId: Id): string[] {
  const { aliased_by, node_bindings } = tokenUsage(document, tokenId);
  const places = new Set<string>();
  for (const ref of node_bindings) {
    const component = ref.component_id && document.components.find((c) => c.id.value === ref.component_id!.value);
    const nodes = component ? component.nodes : (document.manifest.pages.find((p) => p.id.value === ref.page_id?.value)?.nodes ?? []);
    const name = nodes.find((n) => n.id.value === ref.node_id.value)?.name ?? ref.node_id.value;
    places.add(component ? `${component.name} › ${name}` : name);
  }
  for (const component of document.components) {
    if (variantUsesToken(component, tokenId)) places.add(`${component.name} (variant)`);
  }
  for (const style of document.styles ?? []) {
    if (itemTokenIds({ fills: style.fills, strokes: style.strokes, shadows: style.shadows }).includes(tokenId.value)) places.add(`style ${style.name}`);
  }
  for (const { version, layer } of releasedTokenPlaces(document, tokenId)) places.add(`release ${version}: ${layer}`);
  for (const id of aliased_by) {
    places.add(`token ${document.tokens.find((t) => t.id.value === id.value)?.name ?? id.value}`);
  }
  return [...places];
}

const shownPlaces = (names: readonly string[]): string => (names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : names.join(", "));

/** A token that a batch deletes and something still uses: the refusal names where. */
function tokenInUseError(before: Document, after: Document, operations: readonly Operation[]): CommandError | null {
  for (const op of operations) {
    if (op.kind !== "DeleteToken" || after.tokens.some((t) => t.id.value === op.id.value)) continue;
    const layers = tokenPlaces(after, op.id);
    if (layers.length === 0) continue;
    const name = before.tokens.find((t) => t.id.value === op.id.value)?.name ?? op.id.value;
    return commandError("TOKEN_IN_USE", `Token '${name}' is still used by: ${shownPlaces(layers)}`, {
      id: op.id.value,
      tokenName: name,
      layers,
    });
  }
  return null;
}

/**
 * A layer that another one is masked by, or that is a part of a boolean shape, was taken away without it: the error
 * names both. Null when the document fails for another reason.
 */
function layerInUseError(before: Document, after: Document): CommandError | null {
  const names = new Map([...before.manifest.pages, ...before.components].flatMap((holder) => holder.nodes.map((node) => [node.id.value, node.name] as const)));
  for (const { nodes } of [...after.manifest.pages, ...after.components]) {
    const byId = new Map(nodes.map((node) => [node.id.value, node]));
    for (const { id, name: by, surface } of nodes) {
      const mask = surface?.mask?.mask_id;
      const lost = mask !== undefined && !byId.has(mask)
        ? ([mask, "mask"] as const)
        : surface?.boolean?.argument_ids.filter((part) => byId.get(part)?.parent_id?.value !== id.value).map((part) => [part, "part"] as const)[0];
      const name = lost && names.get(lost[0]);
      if (lost && name !== undefined) {
        return commandError("VALIDATION", `Layer '${name}' is ${lost[1] === "mask" ? "the mask of" : "a part of the boolean shape"} '${by}'`, { id: lost[0], kind: "layer-in-use", as: lost[1], name, by });
      }
    }
  }
  return null;
}

function commandError(
  code: CommandError["code"],
  message: string,
  details?: unknown
): CommandError {
  return new CommandError(code, message, details);
}

export function operationsDigest(operations: Operation[]): string {
  return canonicalJson(operations);
}

interface ContainerLoc {
  kind: "page" | "component";
  index: number;
}

export interface DocumentHistoryEntry {
  document: Document;
  target_revision: Revision;
  changed_ids: Id[];
  idempotency_key?: string;
}

export interface DocumentHistorySnapshot {
  past: DocumentHistoryEntry[];
  future: DocumentHistoryEntry[];
}

function isHistoryEntry(raw: unknown): raw is DocumentHistoryEntry {
  if (!raw || typeof raw !== "object") return false;
  const entry = raw as Partial<DocumentHistoryEntry>;
  if (!Number.isSafeInteger(entry.target_revision) || (entry.target_revision ?? 0) < 1) return false;
  if (!Array.isArray(entry.changed_ids)) return false;
  if (!entry.changed_ids.every((id) => typeof id?.value === "string" && id.value.length > 0)) return false;
  if (entry.idempotency_key !== undefined && typeof entry.idempotency_key !== "string") return false;
  if (!entry.document || typeof entry.document !== "object") return false;
  return entry.document.manifest?.revision === entry.target_revision;
}

function cloneHistoryEntries(raw: unknown, maxEntries: number): DocumentHistoryEntry[] {
  if (!Array.isArray(raw) || maxEntries <= 0) return [];
  const valid = raw.filter(isHistoryEntry).map((entry) => deepClone(entry));
  return valid.slice(-maxEntries);
}

interface IdempotencyEntry {
  expected_revision: Revision;
  operations_digest: string;
  result: ApplyResult;
  undone_revision?: Revision;
}

/** Takes the variables off the axes of an instance. */
function releaseVariantTokens(node: Node, axes: readonly string[]): void {
  if (!node.variant_tokens) return;
  const left = Object.fromEntries(Object.entries(node.variant_tokens).filter(([axis]) => !axes.includes(axis)));
  if (Object.keys(left).length > 0) node.variant_tokens = left;
  else delete node.variant_tokens;
}

/** After a change of component, only the axes it has keep their variable. */
function keepVariantTokens(node: Node, component: Component): void {
  const axes = new Set((component.variant_axes ?? []).map((axis) => axis.name));
  releaseVariantTokens(node, Object.keys(node.variant_tokens ?? {}).filter((axis) => !axes.has(axis)));
}

function isUnlockOnlyPatch(patch: NodePatch): boolean {
  return (
    patch.locked === false &&
    patch.name === undefined &&
    patch.visible === undefined &&
    patch.geometry === undefined &&
    patch.layout === undefined &&
    patch.size_mode === undefined &&
    patch.min === undefined &&
    patch.max === undefined &&
    patch.paint === undefined &&
    patch.asset_ref === undefined &&
    patch.component_ref === undefined &&
    patch.semantic_role === undefined &&
    patch.text === undefined &&
    patch.overrides === undefined &&
    patch.token_bindings === undefined &&
    patch.variant === undefined &&
    patch.layout_grids === undefined &&
    patch.baseline_grid === undefined &&
    patch.opacity === undefined &&
    patch.fill_color_opacity === undefined &&
    patch.clip_content === undefined &&
    patch.modes === undefined &&
    patch.style === undefined &&
    patch.effect_style === undefined &&
    patch.variant_tokens === undefined &&
    patch.own_size === undefined &&
    patch.element === undefined &&
    patch.accessibility === undefined &&
    patch.link === undefined
  );
}

/**
 * The document of a history entry as a new revision: a new document and manifest object that
 * share every page, node, token and component with `entry`, so undo, redo and restore keep the
 * identity of everything they did not change. `entry` is never written to (history documents are
 * immutable). Key order is that of the entry, so the bytes are what a deep copy gave.
 */
function rebase(entry: Document, revision: Revision): Document {
  return {
    ...entry,
    manifest: { ...entry.manifest, revision, updated_at: new Date().toISOString() },
  };
}

function deepClone<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    out[key] = deepClone((value as Record<string, unknown>)[key]);
  }
  return out as T;
}

/**
 * Node properties an incremental edit may change. None of them is read by a check that spans
 * nodes: ids, parent/child links, component and token references, slots, surfaces and sections
 * stay as they were, so the previous validation of those still holds.
 */
const INCREMENTAL_PATCH_FIELDS: ReadonlySet<string> = new Set([
  "name",
  "visible",
  "locked",
  "geometry",
  "layout",
  "size_mode",
  "min",
  "max",
  "paint",
]);

const MAX_PAGE_NAME_LENGTH = 80;

function validatePageName(name: unknown): string | null {
  if (typeof name !== "string") return "Page name must be a string";
  const trimmed = name.trim();
  if (trimmed.length === 0) return "Page name cannot be empty";
  if (trimmed.length > MAX_PAGE_NAME_LENGTH) {
    return `Page name cannot exceed ${MAX_PAGE_NAME_LENGTH} characters`;
  }
  return null;
}

function validateExportAreaRect(rect: ExportAreaRect): string | null {
  if (!rect || typeof rect !== "object") return "Export area rect must be an object";
  for (const field of ["x", "y", "width", "height"] as const) {
    const value = rect[field];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return `Export area rect ${field} must be a finite number`;
    }
    if (Math.abs(value) > 1_000_000_000) {
      return `Export area rect ${field} exceeds the coordinate limit`;
    }
  }
  if (rect.width <= 0 || rect.height <= 0) {
    return "Export area rect width and height must be positive";
  }
  return null;
}

function idExistsInDocument(doc: Document, id: Id): boolean {
  if (doc.manifest.document_id.value === id.value || doc.manifest.project_id.value === id.value) {
    return true;
  }
  if (
    doc.manifest.pages.some(
      (p) =>
        p.id.value === id.value ||
        p.nodes.some((n) => n.id.value === id.value) ||
        (p.sections?.some((s) => s.id.value === id.value) ?? false) ||
        (p.export_areas?.some((a) => a.id.value === id.value) ?? false) ||
        (p.prototype?.links.some((l) => l.id.value === id.value) ?? false)
    )
  ) {
    return true;
  }
  if (doc.tokens.some((t) => t.id.value === id.value) || (doc.token_collections ?? []).some((c) => c.id.value === id.value)) {
    return true;
  }
  if (doc.component_sets?.some((set) => set.id.value === id.value)) {
    return true;
  }
  if (doc.manifest.breakpoints?.some((r) => r.id.value === id.value)) {
    return true;
  }
  if (
    doc.components.some(
      (c) => c.id.value === id.value || c.nodes.some((n) => n.id.value === id.value)
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Where each layer stands in a list of layers, while a batch of many operations is staged: an edit of thousands of
 * layers looks every one of them up, several times. A place is checked against the layer that stands there, and any
 * other answer is searched for, so the list may change under it.
 */
const places = new WeakMap<readonly Node[], ReadonlyMap<string, number>>();

/** From this many operations on, finding the layers one by one costs more than listing all of them once. */
const MANY_OPERATIONS = 32;

function withPlaces<T>(doc: Document, operations: readonly Operation[], stage: () => T): T {
  if (operations.length < MANY_OPERATIONS) return stage();
  const lists = [...doc.manifest.pages, ...doc.components].map((owner) => owner.nodes);
  for (const nodes of lists) places.set(nodes, new Map(nodes.map((node, at) => [node.id.value, at])));
  try {
    return stage();
  } finally {
    for (const nodes of lists) places.delete(nodes);
  }
}

/** The position of the layer in the list; -1 when it is not there. */
function placeOf(nodes: readonly Node[], id: string): number {
  const at = places.get(nodes)?.get(id);
  return at !== undefined && nodes[at]?.id.value === id ? at : nodes.findIndex((n) => n.id.value === id);
}

function findNodeContainer(doc: Document, id: Id): ContainerLoc | undefined {
  for (let i = 0; i < doc.manifest.pages.length; i++) {
    if (placeOf(doc.manifest.pages[i]!.nodes, id.value) >= 0) {
      return { kind: "page", index: i };
    }
  }
  for (let i = 0; i < doc.components.length; i++) {
    if (placeOf(doc.components[i]!.nodes, id.value) >= 0) {
      return { kind: "component", index: i };
    }
  }
  return undefined;
}

function getContainerNodes(doc: Document, loc: ContainerLoc): Node[] {
  return loc.kind === "page"
    ? doc.manifest.pages[loc.index]!.nodes
    : doc.components[loc.index]!.nodes;
}

function findNodeInContainer(doc: Document, loc: ContainerLoc, id: Id): Node | undefined {
  const nodes = getContainerNodes(doc, loc);
  return nodes[placeOf(nodes, id.value)];
}

function ensureAncestorsUnlocked(doc: Document, loc: ContainerLoc, id: Id): CommandError | null {
  const visited = new Set<string>();
  let currentParent = findNodeInContainer(doc, loc, id)?.parent_id ?? null;
  while (currentParent !== null) {
    if (visited.has(currentParent.value)) break;
    visited.add(currentParent.value);
    const parentNode = findNodeInContainer(doc, loc, currentParent);
    if (!parentNode) break;
    if (parentNode.locked) {
      return commandError("LOCKED", `Node ${parentNode.id.value} is locked`, {
        id: parentNode.id.value,
      });
    }
    currentParent = parentNode.parent_id;
  }
  return null;
}

function ensureUnlocked(doc: Document, loc: ContainerLoc, id: Id): CommandError | null {
  const node = findNodeInContainer(doc, loc, id);
  if (node && node.locked) {
    return commandError("LOCKED", `Node ${id.value} is locked`, { id: id.value });
  }
  return ensureAncestorsUnlocked(doc, loc, id);
}

/** What holds the guides an operation names: the page, or one frame of it that may be changed. */
function guideOwner(
  doc: Document,
  pageId: Id,
  nodeId: Id | null | undefined,
): { ok: true; holder: { guides?: Guide[] }; id: Id } | { ok: false; error: CommandError } {
  const index = doc.manifest.pages.findIndex((item) => item.id.value === pageId?.value);
  const page = doc.manifest.pages[index];
  if (!page) {
    return { ok: false, error: commandError("NODE_NOT_FOUND", `Page ${pageId?.value} not found`) };
  }
  if (nodeId === undefined || nodeId === null) return { ok: true, holder: page, id: page.id };
  const frame = page.nodes.find((item) => item.id.value === nodeId.value);
  if (!frame) {
    return { ok: false, error: commandError("NODE_NOT_FOUND", `Frame ${nodeId.value} not found on page`, { id: nodeId.value }) };
  }
  if (frame.kind !== "frame") {
    return { ok: false, error: commandError("VALIDATION", `Only frames have guides, got ${frame.kind}`, { id: nodeId.value }) };
  }
  const locked = ensureUnlocked(doc, { kind: "page", index }, frame.id);
  return locked ? { ok: false, error: locked } : { ok: true, holder: frame, id: frame.id };
}

/** Puts a checked list of guides into its owner; an empty one leaves no key. */
function setGuides(holder: { guides?: Guide[] }, guides: Guide[]): CommandError | null {
  const wrong = guidesError(guides, "owner");
  if (wrong) return commandError("VALIDATION", wrong);
  if (guides.length === 0) delete holder.guides;
  else holder.guides = guides.map(cleanGuide);
  return null;
}

function applyGuideOperation(
  doc: Document,
  op: OperationAddGuide | OperationUpdateGuide | OperationRemoveGuide,
  changedIds: Id[],
): CommandError | null {
  const from = guideOwner(doc, op.page_id, op.node_id);
  if (!from.ok) return from.error;
  const guides = from.holder.guides ?? [];
  const changed = (error: CommandError | null, ...ids: Id[]): CommandError | null => {
    if (!error) changedIds.push(...ids.map((id) => deepClone(id)));
    return error;
  };
  if (op.kind === "AddGuide") {
    if (typeof op.guide !== "object" || op.guide === null) return commandError("VALIDATION", "AddGuide needs a guide");
    return changed(setGuides(from.holder, [...guides, op.guide]), from.id);
  }
  const at = guides.findIndex((item) => item.id.value === op.id?.value);
  const found = guides[at];
  if (!found) return commandError("NODE_NOT_FOUND", `Guide ${op.id?.value} not found`, { id: op.id?.value });
  if (op.kind === "RemoveGuide") return changed(setGuides(from.holder, guides.toSpliced(at, 1)), from.id);
  const next: Guide = {
    ...found,
    ...(op.axis !== undefined ? { axis: op.axis } : {}),
    ...(op.position !== undefined ? { position: op.position } : {}),
    ...(op.locked !== undefined ? { locked: op.locked as true } : {}),
  };
  if (op.color === null) delete next.color;
  else if (op.color !== undefined) next.color = op.color;
  const to = op.to === undefined ? from : guideOwner(doc, op.page_id, op.to);
  if (!to.ok) return to.error;
  if (to.holder === from.holder) return changed(setGuides(from.holder, guides.toSpliced(at, 1, next)), from.id);
  const added = setGuides(to.holder, [...(to.holder.guides ?? []), next]);
  return changed(added ?? setGuides(from.holder, guides.toSpliced(at, 1)), from.id, to.id);
}

function isAncestorInContainer(
  doc: Document,
  loc: ContainerLoc,
  candidateAncestor: Id,
  nodeId: Id
): boolean {
  const visited = new Set<string>();
  let current: Id | null = nodeId;
  while (current !== null) {
    if (current.value === candidateAncestor.value) return true;
    if (visited.has(current.value)) break;
    visited.add(current.value);
    current = findNodeInContainer(doc, loc, current)?.parent_id ?? null;
  }
  return false;
}

function detachFromParentOrRoots(
  doc: Document,
  loc: ContainerLoc,
  id: Id,
  oldParentId: Id | null
): void {
  if (oldParentId !== null) {
    const parent = findNodeInContainer(doc, loc, oldParentId);
    if (parent) {
      parent.children = parent.children.filter((c) => c.value !== id.value);
    }
  } else if (loc.kind === "page") {
    const page = doc.manifest.pages[loc.index]!;
    page.ordered_root_ids = page.ordered_root_ids.filter((r) => r.value !== id.value);
  }
}

function insertChildAt(
  doc: Document,
  loc: ContainerLoc,
  parentId: Id,
  childId: Id,
  index?: number
): void {
  const parent = findNodeInContainer(doc, loc, parentId);
  if (!parent) return;
  parent.children = parent.children.filter((c) => c.value !== childId.value);
  const pos = index === undefined ? parent.children.length : Math.min(index, parent.children.length);
  parent.children.splice(pos, 0, childId);
}

function collectSubtreeIds(doc: Document, loc: ContainerLoc, rootId: Id): Id[] {
  const result: Id[] = [];
  const visited = new Set<string>();
  const stack: Id[] = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (visited.has(id.value)) continue;
    visited.add(id.value);
    result.push(id);
    const node = findNodeInContainer(doc, loc, id);
    if (node) {
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push(node.children[i]!);
      }
    }
  }
  return result;
}

function collectAllNodeIds(doc: Document): Set<string> {
  const ids = new Set<string>();
  for (const page of doc.manifest.pages) {
    for (const node of page.nodes) {
      ids.add(node.id.value);
    }
  }
  for (const comp of doc.components) {
    for (const node of comp.nodes) {
      ids.add(node.id.value);
    }
  }
  return ids;
}

function collectNodesMap(doc: Document): Map<string, Node> {
  const map = new Map<string, Node>();
  for (const page of doc.manifest.pages) {
    for (const node of page.nodes) {
      map.set(node.id.value, node);
    }
  }
  for (const comp of doc.components) {
    for (const node of comp.nodes) {
      map.set(node.id.value, node);
    }
  }
  return map;
}

/**
 * Whether two values have the same canonical JSON (`canonicalJson(a) === canonicalJson(b)`):
 * object key order does not matter, keys holding `undefined` do not exist, `undefined` and
 * non-finite numbers inside arrays read as `null`. It builds no string and sorts no key, which
 * is what made diffing every node of a 500-node page on each preview and commit cost 10 to 40 ms
 * (K07).
 */
export function sameCanonicalJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  // JSON writes a non-finite number as null.
  if (typeof a === "number" && !Number.isFinite(a)) a = null;
  if (typeof b === "number" && !Number.isFinite(b)) b = null;
  if (a === b) return true;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!sameCanonicalElement(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === "object" && a !== null) {
    if (typeof b !== "object" || b === null || Array.isArray(b)) return false;
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    let defined = 0;
    for (const key of Object.keys(left)) {
      const value = left[key];
      if (value === undefined) continue;
      defined += 1;
      if (!sameCanonicalJson(value, right[key])) return false;
    }
    for (const key of Object.keys(right)) {
      if (right[key] !== undefined) defined -= 1;
    }
    return defined === 0;
  }
  return false;
}

function sameCanonicalElement(a: unknown, b: unknown): boolean {
  return sameCanonicalJson(arrayElement(a), arrayElement(b));
}

/** What `JSON.stringify` writes for an array slot. */
function arrayElement(value: unknown): unknown {
  if (value === undefined || typeof value === "function" || typeof value === "symbol") return null;
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value;
}

/** A node an incremental edit replaced: where it sits (page, index in the page) and both versions. */
interface StagedNodeEdit {
  page: number;
  index: number;
  before: Node;
  after: Node;
}

/**
 * `computePreviewDiff` for an incremental edit (`stagePropertyBatch`), without walking the
 * document. Such an edit only replaces page nodes that are not instances: no node is added or
 * removed, pages, tokens, components and the artwork theme are the same objects, so no page,
 * token or component is modified and no instance resolves differently. What is left is the touched
 * nodes whose content changed, in the document order `computePreviewDiff` reports them in.
 */
function computeStagedEditDiff(edits: StagedNodeEdit[]): PreviewDiff {
  const modified_ids: Id[] = [];
  const ordered = [...edits].sort((a, b) => a.page - b.page || a.index - b.index);
  for (const edit of ordered) {
    if (!sameCanonicalJson(edit.before, edit.after)) modified_ids.push(edit.after.id);
  }
  return { added_ids: [], removed_ids: [], modified_ids };
}

function computePreviewDiff(prev: Document, next: Document): PreviewDiff {
  const prevMap = collectNodesMap(prev);
  const nextMap = collectNodesMap(next);
  const added_ids: Id[] = [];
  const removed_ids: Id[] = [];
  const modified_ids: Id[] = [];

  const prevPages = new Map(prev.manifest.pages.map((page, index) => [page.id.value, { page, index }]));
  const nextPages = new Map(next.manifest.pages.map((page, index) => [page.id.value, { page, index }]));
  for (const [idStr, nextEntry] of nextPages.entries()) {
    const prevEntry = prevPages.get(idStr);
    if (!prevEntry) {
      added_ids.push(nextEntry.page.id);
    } else if (
      prevEntry.page.name !== nextEntry.page.name ||
      prevEntry.page.language !== nextEntry.page.language ||
      prevEntry.index !== nextEntry.index ||
      !sameCanonicalJson(prevEntry.page.sections ?? [], nextEntry.page.sections ?? []) ||
      !sameCanonicalJson(prevEntry.page.export_areas ?? [], nextEntry.page.export_areas ?? []) ||
      !sameCanonicalJson(prevEntry.page.guides ?? [], nextEntry.page.guides ?? []) ||
      !sameCanonicalJson(prevEntry.page.prototype ?? null, nextEntry.page.prototype ?? null) ||
      !sameCanonicalJson(prevEntry.page.canvas_color ?? null, nextEntry.page.canvas_color ?? null)
    ) {
      modified_ids.push(nextEntry.page.id);
    }
  }
  for (const [idStr, prevEntry] of prevPages.entries()) {
    if (!nextPages.has(idStr)) {
      removed_ids.push(prevEntry.page.id);
    }
  }

  for (const [idStr, nextNode] of nextMap.entries()) {
    const prevNode = prevMap.get(idStr);
    if (!prevNode) {
      added_ids.push(nextNode.id);
    } else if (!sameCanonicalJson(prevNode, nextNode)) {
      modified_ids.push(nextNode.id);
    }
  }
  for (const [idStr, prevNode] of prevMap.entries()) {
    if (!nextMap.has(idStr)) {
      removed_ids.push(prevNode.id);
    }
  }
  const prevTokens = new Map(prev.tokens.map((t) => [t.id.value, t]));
  const nextTokens = new Map(next.tokens.map((t) => [t.id.value, t]));
  for (const [idStr, nextTok] of nextTokens.entries()) {
    const prevTok = prevTokens.get(idStr);
    if (!prevTok) {
      added_ids.push(nextTok.id);
    } else if (!sameCanonicalJson(prevTok, nextTok)) {
      modified_ids.push(nextTok.id);
    }
  }
  for (const [idStr, prevTok] of prevTokens.entries()) {
    if (!nextTokens.has(idStr)) {
      removed_ids.push(prevTok.id);
    }
  }
  const prevCollections = new Map((prev.token_collections ?? []).map((c) => [c.id.value, c]));
  const nextCollections = new Map((next.token_collections ?? []).map((c) => [c.id.value, c]));
  for (const [idStr, collection] of nextCollections) {
    const before = prevCollections.get(idStr);
    if (!before) added_ids.push(collection.id);
    else if (!sameCanonicalJson(before, collection)) modified_ids.push(collection.id);
  }
  for (const [idStr, collection] of prevCollections) {
    if (!nextCollections.has(idStr)) removed_ids.push(collection.id);
  }
  // A new order of tokens or collections changes no entry of its own.
  const reordered = (before: Map<string, unknown>, after: Map<string, unknown>) =>
    !sameCanonicalJson([...before.keys()].filter((id) => after.has(id)), [...after.keys()].filter((id) => before.has(id)));
  if (
    reordered(prevTokens, nextTokens) ||
    reordered(prevCollections, nextCollections) ||
    (prev.manifest.artwork_theme ?? "light") !== (next.manifest.artwork_theme ?? "light") ||
    prev.manifest.language !== next.manifest.language ||
    !sameCanonicalJson(prev.manifest.breakpoints ?? [], next.manifest.breakpoints ?? [])
  ) {
    modified_ids.push(next.manifest.document_id);
  } else if (
    !sameCanonicalJson(prev.fonts ?? [], next.fonts ?? []) ||
    !sameCanonicalJson(prev.animated_pictures ?? [], next.animated_pictures ?? []) ||
    !sameCanonicalJson(prev.script_fonts ?? null, next.script_fonts ?? null) ||
    !sameCanonicalJson(prev.export_presets ?? [], next.export_presets ?? [])
  ) {
    modified_ids.push(next.manifest.document_id);
  }
  const prevComps = new Map(prev.components.map((c) => [c.id.value, c]));
  const nextComps = new Map(next.components.map((c) => [c.id.value, c]));
  for (const [idStr, nextComp] of nextComps.entries()) {
    const prevComp = prevComps.get(idStr);
    if (!prevComp) {
      added_ids.push(nextComp.id);
    } else if (!sameCanonicalJson(prevComp, nextComp)) {
      modified_ids.push(nextComp.id);
    }
  }
  for (const [idStr, prevComp] of prevComps.entries()) {
    if (!nextComps.has(idStr)) {
      removed_ids.push(prevComp.id);
    }
  }

  const prevSets = new Map((prev.component_sets ?? []).map((set) => [set.id.value, set]));
  const nextSets = new Map((next.component_sets ?? []).map((set) => [set.id.value, set]));
  for (const [idStr, set] of nextSets) {
    const before = prevSets.get(idStr);
    if (!before) added_ids.push(set.id);
    else if (!sameCanonicalJson(before, set)) modified_ids.push(set.id);
  }
  for (const [idStr, set] of prevSets) {
    if (!nextSets.has(idStr)) removed_ids.push(set.id);
  }

  const affected_instance_ids = affectedInstanceIds(prev, next);
  const dependency_counts: Record<string, number> = {};
  if (affected_instance_ids.length > 0 || !sameCanonicalJson(prev.components, next.components)) {
    for (const comp of next.components) {
      const usage = componentUsage(next, comp.id);
      if (usage.instance_ids.length > 0) {
        dependency_counts[comp.id.value] = usage.instance_ids.length;
      }
    }
  }

  return {
    added_ids,
    removed_ids,
    modified_ids,
    ...(affected_instance_ids.length > 0 ? { affected_instance_ids } : {}),
    ...(Object.keys(dependency_counts).length > 0 ? { dependency_counts } : {}),
  };
}

/** An instance value that names a deleted style becomes the covered values of that style.
 * A value the instance already has for one of the covered keys wins. A field the style does not
 * have but the component's layer does is written empty, so the layer's own value does not come back.
 * Gives what the component has to let instances change so that the written values count: a component that
 * lets a copy choose a style only would ignore them.
 * `onInstance` is for a style put on the instance itself: it is drawn on the component's main layer whatever the
 * component lets a copy change, and covers the values the instance holds there, so it replaces them. */
function detachInstanceStyleValue(doc: Document, node: Node, key: string, style: SavedStyle, onInstance = false): { component: Component; key: string }[] {
  const segments = key.split("/");
  const final = segments[segments.length - 1]!;
  const dot = final.indexOf(".");
  const templateId = final.slice(0, dot);
  const property = final.slice(dot + 1);
  let targetComponent = node.component_ref ? doc.components.find((item) => item.id.value === node.component_ref!.value) : undefined;
  // Whether the instance shows the style now: a value that nothing reads must not start to count.
  let seen = targetComponent !== undefined && (onInstance || overrideKeyAllowed(targetComponent, key, property));
  if (segments.length > 1 && targetComponent) {
    const resolved = resolveNestedOverridePath(targetComponent, key, doc.components, node.overrides);
    seen = resolved.ok;
    if (resolved.ok) targetComponent = resolved.targetComponent;
  }
  const layer = targetComponent?.nodes.find((item) => item.id.value === templateId);
  const fields = property === "style" ? ["fills", "strokes", "corners"] : ["shadows", "blur", "more_blur"];
  const written: string[] = [];
  const write = (name: string, value: unknown): void => {
    const destKey = key.slice(0, key.length - final.length) + `${templateId}.${name}`;
    if (!onInstance && Object.prototype.hasOwnProperty.call(node.overrides, destKey)) return;
    node.overrides[destKey] = value;
    written.push(name);
  };
  for (const field of fields) {
    const styleValue = (style as unknown as Record<string, unknown>)[field];
    if (field === "corners") {
      // A style without corners leaves the layer's own, and a text or an ellipse takes none. An instance holds one
      // radius for a layer, so only corners that are all alike and not smoothed.
      const corners = layer?.kind === "text" || layer?.kind === "ellipse" ? undefined : style.corners;
      const radius = corners?.radii[0];
      if (radius !== undefined && corners!.radii.every((item) => item === radius) && !corners!.smooth && !layer?.surface?.corners?.smooth) write("radius", radius);
    } else if (styleValue !== undefined) write(`surface.${field}`, deepClone(styleValue));
    else if (field === "blur") {
      if (layer?.surface?.blur) write("surface.blur", null);
    } else if ((layer?.surface?.[field as "fills" | "strokes" | "shadows" | "more_blur"]?.length ?? 0) > 0) {
      write(`surface.${field}`, []);
    }
  }
  if (!onInstance) delete node.overrides[key];
  if (!seen || !targetComponent) return [];
  const component = targetComponent;
  return written
    .filter((name) => !overrideKeyAllowed(component, `${templateId}.${name}`, name))
    .map((name) => ({ component, key: `${templateId}.${name}` }));
}

function collectTargetIds(operations: Operation[]): Id[] {
  return operations.map((op) => {
    switch (op.kind) {
      case "CreatePage":
      case "RenamePage":
      case "SetPageCanvas":
      case "SetPageModes":
      case "ReorderPage":
      case "DeletePage":
      case "CreateSection":
      case "RenameSection":
      case "DeleteSection":
      case "SetSectionFrames":
      case "CreateExportArea":
      case "UpdateExportArea":
      case "DeleteExportArea":
      case "CreatePrototypeLink":
      case "DeletePrototypeLink":
        return op.id;
      case "SetPrototypeStartFrame":
        return op.page_id;
      case "AddGuide":
      case "UpdateGuide":
      case "RemoveGuide":
        // A guide id is unique among its owner's guides only: the owner names what the operation aims at.
        return op.node_id ?? op.page_id;
      case "SetLanguage":
        return op.page_id ?? { value: "language" };
      case "SetSite":
      case "PutSiteFile":
      case "DeleteSiteFile":
        return { value: "site" };
      case "SetPageWeb":
        return op.id;
      case "CreateNode":
        return op.node.id;
      case "CreateToken":
        return op.token.id;
      case "CreateTokenCollection":
        return op.collection.id;
      case "CreateStyle":
        return op.style.id;
      case "MoveTokens":
        return op.ids[0] ?? { value: "tokens" };
      case "BindToken":
      case "BindItemToken":
        return op.node_id;
      case "SetArtworkTheme":
        return { value: "artwork-theme" };
      case "DefineBreakpoint":
      case "UpdateBreakpoint":
        return op.breakpoint.id;
      case "CreateComponent":
        return op.component.id;
      case "CreateComponentSet":
        return op.set.id;
      case "CreateInstance":
        return op.id;
      case "SetOverride":
      case "ResetOverride":
      case "PushOverrides":
      case "SetInstanceVariant":
      case "DetachInstance":
      case "SwapInstance":
        return op.instance_id;
      case "SetQualityReview":
      case "ClearQualityReview":
        return { value: "quality-reviews" };
      case "AddProjectFont":
      case "RemoveProjectFont":
      case "SetProjectFontLicense":
        return { value: "fonts" };
      case "SetFallbackFonts":
        return { value: "fallback-fonts" };
      case "SetAnimatedPictures":
        return { value: "animated-pictures" };
      case "SetExportPresets":
        return { value: "export-presets" };
      case "PublishLibraryRelease":
      case "PinLibraryRelease":
      case "MigrateInstances":
      case "RecordCodeConsistency":
        return { value: "library" };
      default:
        return op.id;
    }
  });
}

export interface DocumentStoreOptions {
  document: Document;
  history?: DocumentHistorySnapshot;
  maxHistoryEntries?: number;
  defaultActor?: Actor;
  permissionHook?: PermissionHook;
  /**
   * `"incremental"` (default) validates an edit that only changes plain node properties (name,
   * visibility, lock, geometry, layout, size mode, min/max, paint) by re-checking the touched
   * nodes, and falls back to the full check for everything else. `"full"` always runs
   * `validateStrict` over the whole document (tests, debugging). Loading a document, undo, redo
   * and restore always validate the whole document.
   */
  validation?: "incremental" | "full";
  /**
   * Freeze every document the store holds (current and history), so that a write through a
   * `getSnapshot()` result throws instead of corrupting history. Default: on unless
   * `NODE_ENV` is `production`. Freezing is incremental (an object that is already frozen is not
   * visited again), so an edit pays only for the nodes it copied.
   */
  freezeSnapshots?: boolean;
}

export interface UndoRedoOptions {
  expected_revision?: Revision;
  undo_ref?: UndoRef;
  actor?: Actor;
}

export interface RestoreOptions {
  expected_revision: Revision;
  target_revision: Revision;
  actor?: Actor;
}

/** The layer and field a pushed key names on its target component. A key without a layer stands on the main layer. */
function pushLayerAndSuffix(component: Component, finalKey: string): { layerId: string; suffix: string } | null {
  const first = finalKey.split(".")[0]!;
  if (component.nodes.some((node) => node.id.value === first)) {
    return { layerId: first, suffix: finalKey.slice(first.length + 1) };
  }
  // Another dotted key whose first part names neither a layer nor a field names no layer at all.
  if (first === finalKey || FIELD_GROUPS.has(first)) return { layerId: component.root_node_id.value, suffix: finalKey };
  return null;
}

/** The first part of a key that names a value inside a field: `surface.fills`, `text.align`, `token_bindings.fill`. */
const FIELD_GROUPS = new Set(["surface", "text", "token_bindings"]);

interface PushTarget {
  key: string;
  finalKey: string;
  component: Component;
  property?: ComponentProperty;
  layerId?: string;
  suffix?: string;
  value: unknown;
}

/** Every key under which an instance or a variant can hold this value: the main layer has two. */
function pushTargetKeys(target: PushTarget): string[] {
  if (target.property || !target.layerId || !target.suffix) return [target.finalKey];
  return [...new Set([target.finalKey, ...lookKeySpellings(target.component, target.layerId, target.suffix)])];
}

/** Classifies one pushed key: a property default, a layer field, or kept on the instance. */
function classifyPushKey(doc: Document, component: Component, key: string, values: Record<string, unknown>): PushTarget | null {
  const value = values[key];
  let targetComponent = component;
  let finalKey = key;
  if (key.includes("/")) {
    const resolved = resolveNestedOverridePath(component, key, doc.components, values);
    if (!resolved.ok) return null;
    targetComponent = resolved.targetComponent;
    finalKey = resolved.finalKey;
  }
  // The property is named by its own key, or by a layer value it sets.
  const property = (targetComponent.properties ?? []).find((item) => propertyKey(item) === finalKey || propertyTargets(item).includes(finalKey));
  if (property && (typeof value === "boolean" || typeof value === "string")) return { key, finalKey, component: targetComponent, property, value };
  const split = pushLayerAndSuffix(targetComponent, finalKey);
  if (!split) return null;
  const layer = targetComponent.nodes.find((node) => node.id.value === split.layerId);
  if (!layer) return null;
  return { key, finalKey, component: targetComponent, layerId: split.layerId, suffix: split.suffix, value };
}

/** Whether a source layer or one around it is locked. */
function pushSourceLocked(page: Page, layer: Node): boolean {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const seen = new Set<string>();
  for (let at: Node | undefined = layer; at && !seen.has(at.id.value); at = at.parent_id ? byId.get(at.parent_id.value) : undefined) {
    if (at.locked) return true;
    seen.add(at.id.value);
  }
  return false;
}

/** Whether the source of the layer holds a change the component does not show yet, in a field this push writes. */
function pushWaits(doc: Document, target: PushTarget): boolean {
  const layer = target.property ? undefined : target.component.nodes.find((node) => node.id.value === target.layerId);
  if (!layer) return false;
  const after = deepClone(layer);
  return writeOwnValues(doc, after, [{ propName: target.suffix!, value: target.value }])[0]! && sourceWaits(doc, target.component, after);
}

/**
 * The components as the push leaves them, written on copies. All values of a layer go in together, so that their order
 * does not matter. `kept`: what the component has no place for.
 */
function writePush(doc: Document, targets: readonly PushTarget[]): { written: Array<{ before: Component; after: Component }>; pushed: PushTarget[]; kept: PushTarget[] } {
  const written = new Map<string, { before: Component; after: Component }>();
  const pushed: PushTarget[] = [];
  const kept: PushTarget[] = [];
  const byLayer = new Map<Node, PushTarget[]>();
  for (const target of targets) {
    const id = target.component.id.value;
    const entry = written.get(id) ?? { before: target.component, after: deepClone(target.component) };
    written.set(id, entry);
    if (target.property) {
      const property = entry.after.properties?.find((item) => item.name === target.property!.name);
      if (property) property.default = target.value as boolean | string;
      (property ? pushed : kept).push(target);
      continue;
    }
    const layer = entry.after.nodes.find((item) => item.id.value === target.layerId);
    if (!layer || !target.suffix || !writeOwnValues(doc, deepClone(layer), [{ propName: target.suffix, value: target.value }])[0]) {
      kept.push(target);
      continue;
    }
    pushed.push(target);
    byLayer.set(layer, [...(byLayer.get(layer) ?? []), target]);
  }
  for (const [layer, own] of byLayer) writeOwnValues(doc, layer, own.map((target) => ({ propName: target.suffix!, value: target.value })));
  return { written: [...written.values()], pushed, kept };
}

/** What the count of a push needs of each value: who holds it as their own, and whether it shows anything new. */
function impactTargets(doc: Document, pushed: readonly PushTarget[]): ImpactTarget[] {
  return pushed.map((target) => {
    const componentId = target.component.id.value;
    const property = target.property;
    if (property) {
      return { componentId, ownKeys: [target.finalKey, propertyKey(property), ...propertyTargets(property)], differs: property.default !== target.value };
    }
    const layer = target.component.nodes.find((node) => node.id.value === target.layerId)!;
    const written = deepClone(layer);
    writeOwnValues(doc, written, [{ propName: target.suffix!, value: target.value }]);
    return { componentId, ownKeys: pushTargetKeys(target), differs: !sameLayerValue(written, layer) };
  });
}

export interface PushPreviewValue {
  key: string;
  kind: "property" | "layer";
  /** The property's name, for a property value. */
  propertyName?: string;
  /** Layer names from the outside in, for a layer value. */
  layerNames: string[];
  /** The field on the last layer, for a layer value. */
  suffix: string;
}

export interface PushPreviewKept extends PushPreviewValue {
  reason: "no-layer" | "property-value" | "unwritable";
}

export type PushPreview =
  | {
      ok: true;
      componentId: Id;
      componentName: string;
      /** The set and member this instance shows, when it stands in a set. */
      memberOf?: { setName: string; memberName: string };
      values: PushPreviewValue[];
      changes: number;
      keepsOwn: number;
      kept: PushPreviewKept[];
    }
  | {
      ok: false;
      reason: "pinned" | "source-waiting" | "variant-rule" | "locked-source" | "nothing-to-push" | "not-found";
      componentId?: Id;
      componentName?: string;
      version?: string;
      /** The key that refused, in words (layer names and field), never a raw id. */
      keyValue?: PushPreviewValue;
      kept?: PushPreviewKept[];
    };

/** What a push would do, before anything happens: the same checks the command makes, read-only. */
export function previewPushOverrides(document: Document, instanceId: Id, keys?: readonly string[]): PushPreview {
  const page = document.manifest.pages.find((item) => item.nodes.some((node) => node.id.value === instanceId.value));
  const node = page?.nodes.find((item) => item.id.value === instanceId.value);
  if (!node || node.kind !== "instance" || !node.component_ref) return { ok: false, reason: "not-found" };
  const component = document.components.find((item) => item.id.value === node.component_ref?.value);
  if (!component) return { ok: false, reason: "not-found", componentId: node.component_ref };
  const wanted = keys ?? Object.keys(node.overrides);
  // In the order the values are drawn in: where two set one thing, the later key is the one seen.
  const present = [...new Set(wanted)].filter((key) => Object.prototype.hasOwnProperty.call(node.overrides, key)).sort();
  if (present.length === 0) return { ok: false, reason: "nothing-to-push", componentId: component.id, componentName: component.name };
  const targets: PushTarget[] = [];
  const kept: PushPreviewKept[] = [];
  /**
   * The layer names of a nested path, walked from the outer component inwards: each segment belongs to the
   * component reached so far, and a swap value on the way chooses the next one. A segment whose name cannot
   * be found is left out, never shown as an id.
   */
  const layerNamesOf = (key: string, lastLayerId?: string): string[] => {
    const segments = key.split("/");
    const names: string[] = [];
    let current: Component | undefined = component;
    let level = node.overrides;
    for (const segment of segments.slice(0, -1)) {
      const layer = current?.nodes.find((item) => item.id.value === segment);
      if (!layer) return names;
      names.push(layer.name);
      const chosen = chosenComponentId(current!, layer, level, document.components);
      current = document.components.find((item) => item.id.value === chosen);
      level = levelValues(layer, level);
      if (!current) return names;
    }
    const lastId = lastLayerId ?? key.split("/").at(-1)!.split(".")[0];
    const last = current?.nodes.find((item) => item.id.value === lastId);
    if (last) names.push(last.name);
    return names;
  };
  const describe = (target: PushTarget): PushPreviewValue => {
    if (target.property) return { key: target.key, kind: "property", propertyName: target.property.name, layerNames: [], suffix: "" };
    return { key: target.key, kind: "layer", layerNames: layerNamesOf(target.key, target.layerId), suffix: target.suffix ?? "" };
  };
  /** Best words for a key that names no target: the layer names on the way when they exist, else the field alone. */
  const describeUnclassified = (key: string): PushPreviewKept => {
    const last = key.split("/").at(-1)!;
    const [first, ...rest] = last.split(".");
    return { key, kind: "layer", layerNames: layerNamesOf(key, first), suffix: rest.join(".") || first!, reason: "no-layer" };
  };
  for (const key of present) {
    const classified = classifyPushKey(document, component, key, node.overrides);
    if (!classified) {
      kept.push(describeUnclassified(key));
      continue;
    }
    targets.push(classified);
  }
  const pinned = resolvePinnedLibrary(document);
  if (pinned.pinned) {
    const pinnedIds = new Set(pinned.components.map((item) => item.id.value));
    const written = targets.find((target) => pinnedIds.has(target.component.id.value));
    if (written) return { ok: false, reason: "pinned", componentId: written.component.id, componentName: written.component.name, version: pinned.version ?? "" };
  }
  const waits = targets.find((target) => pushWaits(document, target));
  if (waits) {
    return { ok: false, reason: "source-waiting", componentId: waits.component.id, componentName: waits.component.name, keyValue: describe(waits) };
  }
  for (const target of targets) {
    if (target.component.variants?.some((variant) => pushTargetKeys(target).some((key) => Object.prototype.hasOwnProperty.call(variant.properties, key)))) {
      return { ok: false, reason: "variant-rule", componentId: target.component.id, componentName: target.component.name, keyValue: describe(target) };
    }
  }
  // Attempt the writes on clones: an unwritable field stays, and a locked source refuses.
  const { written, pushed: pushable, kept: unwritable } = writePush(document, targets);
  for (const target of unwritable) kept.push({ ...describe(target), reason: target.property ? "property-value" : "unwritable" });
  if (pushable.length === 0) return { ok: false, reason: "nothing-to-push", componentId: component.id, componentName: component.name, kept };
  for (const { before, after } of written) {
    const source = componentSource(document, before);
    if (!source) continue;
    const layers = sourceLayers(before, source);
    for (const layer of after.nodes) {
      const old = before.nodes.find((item) => item.id.value === layer.id.value);
      if (!old || JSON.stringify(old) === JSON.stringify(layer)) continue;
      const sourceLayer = layers.get(layer.id.value);
      if (sourceLayer && pushSourceLocked(source.page, sourceLayer)) {
        return { ok: false, reason: "locked-source", componentId: before.id, componentName: before.name };
      }
    }
  }
  const impact = pushImpact(document, impactTargets(document, pushable), instanceId, [component, ...written.map(({ before }) => before)]);
  const set = (document.component_sets ?? []).find((item) => item.members.some((member) => member.component_id.value === component.id.value));
  return {
    ok: true,
    componentId: component.id,
    componentName: component.name,
    ...(set ? { memberOf: { setName: set.name, memberName: component.name } } : {}),
    values: pushable.map(describe),
    changes: impact.changes,
    keepsOwn: impact.keepsOwn,
    kept,
  };
}


/** Links a layer removal took with it in this batch, by page id and then link id, so a link id on
 * another page and a layer id that merely spells the same are not confused with them. */
type BatchUnlinked = Map<string, Set<string>>;

function noteUnlinked(batchUnlinked: BatchUnlinked, pageId: string, linkId: string): void {
  let links = batchUnlinked.get(pageId);
  if (!links) batchUnlinked.set(pageId, (links = new Set()));
  links.add(linkId);
}

function takeUnlinked(batchUnlinked: BatchUnlinked, pageId: string, linkId: string): boolean {
  const links = batchUnlinked.get(pageId);
  if (!links?.delete(linkId)) return false;
  if (links.size === 0) batchUnlinked.delete(pageId);
  return true;
}

export class DocumentStore {
  private currentDoc: Document;
  private revision: Revision;
  private past: DocumentHistoryEntry[];
  private future: DocumentHistoryEntry[];
  private readonly maxHistoryEntries: number;
  private idempotent: Map<string, IdempotencyEntry>;
  private deletedIds: Set<string>;
  private consumedApprovals: Set<string>;
  private defaultActor: Actor;
  private permissionHook: PermissionHook;
  private readonly validationMode: "incremental" | "full";
  private readonly freezeSnapshots: boolean;
  /** Wire size of `currentDoc` as `validate` counts it, kept across incremental commits. */
  private wireBytes: { doc: Document; bytes: number } | null = null;

  constructor(options: DocumentStoreOptions) {
    const initial = deepClone(options.document);
    const validation = validateStrict(initial);
    if (!validation.ok) {
      throw commandError(
        "VALIDATION",
        `Invalid initial document: ${validation.error.message}`,
        validation.error.details
      );
    }
    const maxHistory = options.maxHistoryEntries ?? DEFAULT_MAX_HISTORY_ENTRIES;
    if (!Number.isInteger(maxHistory) || maxHistory < 0) {
      throw commandError(
        "VALIDATION",
        `maxHistoryEntries must be a non-negative integer, got ${String(options.maxHistoryEntries)}`
      );
    }
    this.freezeSnapshots = options.freezeSnapshots ?? freezeSnapshotsByDefault();
    this.currentDoc = initial;
    this.revision = initial.manifest.revision;
    this.maxHistoryEntries = maxHistory;
    this.past = cloneHistoryEntries(options.history?.past, maxHistory);
    this.future = cloneHistoryEntries(options.history?.future, maxHistory);
    if (this.freezeSnapshots) {
      this.freeze(initial);
      for (const entry of this.past) this.freeze(entry.document);
      for (const entry of this.future) this.freeze(entry.document);
    }
    this.idempotent = new Map();
    this.deletedIds = new Set();
    this.consumedApprovals = new Set();
    this.defaultActor = options.defaultActor
      ? deepClone(options.defaultActor)
      : createOwnerActor("local-owner");
    this.permissionHook = options.permissionHook ?? defaultPermissionPolicy;
    this.validationMode = options.validation ?? "incremental";
  }

  /** A mutable deep copy of the current document (see {@link getSnapshot} for the shared one). */
  get current(): Document {
    return this.getDocument();
  }

  getRevision(): Revision {
    return this.revision;
  }

  /**
   * A mutable deep copy of the current document. Every call copies the whole document and shares
   * nothing with the store or with earlier calls. Kept as it always was; prefer
   * {@link getSnapshot} when the caller only reads, and {@link cloneDocument} when it really needs
   * a copy it may edit.
   */
  getDocument(): Document {
    return deepClone(this.currentDoc);
  }

  /** Same as {@link getDocument}, under the name that says what it costs. */
  cloneDocument(): Document {
    return deepClone(this.currentDoc);
  }

  /**
   * The store's current document itself: no copy, deeply readonly. Between two commits the same
   * object comes back, and after an edit every node, page, token and component the edit did not
   * touch is the same object as before (for plain node property edits, and for undo, redo and
   * restore). Never write to it: the store freezes it in tests and in development (see
   * `freezeSnapshots`), where a write throws; in production it would silently corrupt history.
   */
  getSnapshot(): DocumentSnapshot {
    return this.currentDoc as DocumentSnapshot;
  }

  /** Freezes a document the store is about to keep (no-op when freezing is off). */
  private freeze(document: Document): void {
    if (this.freezeSnapshots) deepFreeze(document);
  }

  setPermissionHook(hook: PermissionHook): void {
    this.permissionHook = hook;
  }

  setDefaultActor(actor: Actor): void {
    this.defaultActor = deepClone(actor);
  }

  /// Export the bounded undo/redo cursor for persistence, with no shared references.
  exportHistory(): DocumentHistorySnapshot {
    return deepClone({ past: this.past, future: this.future });
  }

  /**
   * The same cursor as {@link exportHistory} without copying it: new `past`/`future` arrays whose
   * entries (and the documents in them) are the store's own. The store never writes to an entry or
   * to a replaced document, and freezes them in tests and development, so reading is safe; writing
   * is not. A caller that keeps it or hands it to code that may write must use `exportHistory()`.
   * Costs O(entries) instead of O(entries x document size): with 50 entries of 500 nodes the copy
   * took 123 ms (load 22), this takes microseconds.
   */
  getHistorySnapshot(): DocumentHistorySnapshot {
    return { past: this.past.slice(), future: this.future.slice() };
  }

  /// Apply a validated batch atomically. `beforeCommit` gets the finished next document while the
  /// store still holds the old one; when it throws, the store stays exactly as it was.
  applyBatch(
    batch: Batch,
    actorOverride?: Actor,
    approvalOverride?: Approval,
    beforeCommit?: (next: DocumentSnapshot) => void
  ): CommandResult<ApplyResult> {
    const actor = deepClone(actorOverride ?? batch.actor ?? this.defaultActor);
    const approval = approvalOverride
      ? deepClone(approvalOverride)
      : batch.approval
        ? deepClone(batch.approval)
        : undefined;
    const operations = deepClone(batch.operations);
    const digest = operationsDigest(operations);

    let cacheKey: string | undefined;
    if (batch.idempotency_key !== undefined) {
      if (batch.idempotency_key.length === 0) {
        return {
          ok: false,
          error: commandError("VALIDATION", "idempotency_key cannot be empty"),
        };
      }
      cacheKey = `${actor.id}\0${batch.idempotency_key}`;
      const cached = this.idempotent.get(cacheKey);
      if (cached) {
        if (cached.expected_revision === batch.expected_revision) {
          if (cached.operations_digest !== digest) {
            return {
              ok: false,
              error: commandError(
                "IDEMPOTENCY_MISMATCH",
                "Idempotency key mismatch: batch operations differ from cached apply",
                { key: batch.idempotency_key, expected: batch.expected_revision, current: this.revision }
              ),
            };
          }
          if (cached.undone_revision !== undefined) {
            return {
              ok: false,
              error: commandError(
                "REVISION_CONFLICT",
                `Revision conflict: cached batch for idempotency_key '${batch.idempotency_key}' was undone at revision ${cached.undone_revision}`,
                {
                  key: batch.idempotency_key,
                  expected: batch.expected_revision,
                  current: this.revision,
                  undone_revision: cached.undone_revision,
                }
              ),
            };
          }
          return { ok: true, value: deepClone(cached.result) };
        }
        if (batch.expected_revision !== this.revision) {
          return {
            ok: false,
            error: commandError(
              "REVISION_CONFLICT",
              `Revision conflict: expected ${batch.expected_revision}, current ${this.revision}`,
              { expected: batch.expected_revision, current: this.revision }
            ),
          };
        }
        return {
          ok: false,
          error: commandError(
            "IDEMPOTENCY_MISMATCH",
            "Idempotency key mismatch: key already used at another revision",
            { key: batch.idempotency_key, expected: batch.expected_revision, current: this.revision }
          ),
        };
      }
    }

    if (batch.expected_revision !== this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision conflict: expected ${batch.expected_revision}, current ${this.revision}`,
          { expected: batch.expected_revision, current: this.revision }
        ),
      };
    }

    if (this.currentDoc.manifest.revision !== this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision mismatch: document revision ${this.currentDoc.manifest.revision} does not match store revision ${this.revision}`,
          { expected: this.revision, current: this.currentDoc.manifest.revision }
        ),
      };
    }

    if (approval?.single_use && this.consumedApprovals.has(approval.id)) {
      return {
        ok: false,
        error: commandError("FORBIDDEN", `Approval '${approval.id}' has already been consumed`, {
          approvalId: approval.id,
        }),
      };
    }

    const authErr = this.authorize(actor, "apply", operations, approval, digest);
    if (authErr) {
      return { ok: false, error: authErr };
    }

    const staged = this.stageBatch(operations);
    if (!staged.ok) return staged;

    const { next, changedIds, wireBytes } = staged.value;
    if (!Number.isSafeInteger(this.revision) || this.revision >= Number.MAX_SAFE_INTEGER) {
      return {
        ok: false,
        error: commandError("VALIDATION", "Revision overflow"),
      };
    }

    const newRevision = this.revision + 1;
    const priorRevision = this.revision;
    const priorUpdatedAt = this.currentDoc.manifest.updated_at;
    next.manifest.revision = newRevision;
    next.manifest.updated_at = new Date().toISOString();
    this.freeze(next);
    beforeCommit?.(next as DocumentSnapshot);

    // An incremental edit never adds or removes an id.
    if (wireBytes === undefined) this.updateDeletedIds(this.currentDoc, next);
    if (approval?.single_use) {
      this.consumedApprovals.add(approval.id);
    }

    // K07: the replaced document is never written to again (an edit clones what it changes), so
    // history keeps it as it is instead of copying it.
    this.past.push({
      document: this.currentDoc,
      target_revision: priorRevision,
      changed_ids: deepClone(changedIds),
      idempotency_key: cacheKey,
    });
    this.trimPast();
    this.future = [];
    this.currentDoc = next;
    this.revision = newRevision;
    this.wireBytes =
      wireBytes === undefined
        ? null
        : {
            doc: next,
            bytes:
              wireBytes +
              wireValueByteLength(newRevision) -
              wireValueByteLength(priorRevision) +
              wireValueByteLength(next.manifest.updated_at) -
              wireValueByteLength(priorUpdatedAt),
          };

    const result: ApplyResult = {
      revision: newRevision,
      changed_ids: deepClone(changedIds),
      undo_ref: priorRevision,
    };
    if (cacheKey !== undefined) {
      this.idempotent.set(cacheKey, {
        expected_revision: batch.expected_revision,
        operations_digest: digest,
        result: deepClone(result),
        undone_revision: undefined,
      });
    }
    return { ok: true, value: deepClone(result) };
  }

  /**
   * Apply a batch as more of the last undo step, the one that goes back to `stepStart`: a key held down is one step.
   * Where the last step is another one, the batch is a step of its own. The history keeps its shape: one entry fewer.
   */
  applyToStep(batch: Batch, stepStart: Revision): CommandResult<ApplyResult> {
    const before = this.past.slice();
    const step = before[before.length - 1];
    const result = this.applyBatch(batch);
    // A batch with a key of its own can be asked for again and must keep its own place.
    if (!result.ok || batch.idempotency_key !== undefined || step?.target_revision !== stepStart) return result;
    const known = new Set(step.changed_ids.map((id) => id.value));
    const added = result.value.changed_ids.filter((id) => !known.has(id.value));
    // Entries are shared with whoever saves them: a new one, never a write into the old one.
    this.past = [...before.slice(0, -1), { ...step, changed_ids: [...step.changed_ids, ...added] }];
    return { ok: true, value: { ...result.value, undo_ref: stepStart } };
  }

  /// Preview a batch without mutating the store. Returns proposed revision, changed IDs, and diff.
  previewBatch(batch: Batch, actorOverride?: Actor): CommandResult<PreviewResult> {
    const actor = deepClone(actorOverride ?? batch.actor ?? this.defaultActor);
    const operations = deepClone(batch.operations);
    const digest = operationsDigest(operations);
    const authErr = this.authorize(actor, "preview", operations, undefined, digest);
    if (authErr) {
      return { ok: false, error: authErr };
    }

    if (batch.expected_revision !== this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision conflict: expected ${batch.expected_revision}, current ${this.revision}`,
          { expected: batch.expected_revision, current: this.revision }
        ),
      };
    }

    if (this.currentDoc.manifest.revision !== this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision mismatch: document revision ${this.currentDoc.manifest.revision} does not match store revision ${this.revision}`,
          { expected: this.revision, current: this.currentDoc.manifest.revision }
        ),
      };
    }

    const staged = this.stageBatch(operations);
    if (!staged.ok) return staged;

    const { next, changedIds, edits } = staged.value;
    // K07 stage 4: an incremental edit shares every other node, page, token and component with the
    // current document, so only the touched nodes can differ (see `computeStagedEditDiff`).
    const diff = edits ? computeStagedEditDiff(edits) : computePreviewDiff(this.currentDoc, next);

    return {
      ok: true,
      value: deepClone({
        base_revision: this.revision,
        revision: this.revision + 1,
        changed_ids: changedIds,
        valid: true,
        diff,
      }),
    };
  }

  /// Undo the last applied batch, publishing a new monotonic revision.
  undo(options?: UndoRedoOptions): CommandResult<ApplyResult> {
    const actor = deepClone(options?.actor ?? this.defaultActor);
    const authErr = this.authorize(actor, "undo", [], undefined, "");
    if (authErr) return { ok: false, error: authErr };

    if (options?.expected_revision !== undefined && options.expected_revision !== this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision conflict: expected ${options.expected_revision}, current ${this.revision}`,
          { expected: options.expected_revision, current: this.revision }
        ),
      };
    }

    if (this.currentDoc.manifest.revision !== this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision mismatch: document revision ${this.currentDoc.manifest.revision} does not match store revision ${this.revision}`,
          { expected: this.revision, current: this.currentDoc.manifest.revision }
        ),
      };
    }

    const top = this.past[this.past.length - 1];
    if (!top) {
      return { ok: false, error: commandError("NOTHING_TO_UNDO", "Nothing to undo") };
    }
    if (options?.undo_ref !== undefined && top.target_revision !== options.undo_ref) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Undo conflict: undo_ref ${options.undo_ref} superseded by newer edits at revision ${this.revision}`,
          { undo_ref: options.undo_ref, current: this.revision }
        ),
      };
    }
    if (!Number.isSafeInteger(this.revision) || this.revision >= Number.MAX_SAFE_INTEGER) {
      return {
        ok: false,
        error: commandError("VALIDATION", "Revision overflow"),
      };
    }

    const entry = this.past.pop()!;
    if (entry.document.manifest.revision !== entry.target_revision) {
      this.past.push(entry);
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `History revision mismatch: expected ${entry.target_revision}, found ${entry.document.manifest.revision}`,
          { expected: entry.target_revision, current: entry.document.manifest.revision }
        ),
      };
    }

    const newRevision = this.revision + 1;
    const next = rebase(entry.document, newRevision);

    const validation = validateStrict(next);
    if (!validation.ok) {
      this.past.push(entry);
      return {
        ok: false,
        error: commandError("VALIDATION", validation.error.message, validation.error.details),
      };
    }

    const priorRevision = this.revision;
    this.updateDeletedIds(this.currentDoc, next);
    if (entry.idempotency_key !== undefined) {
      const cached = this.idempotent.get(entry.idempotency_key);
      if (cached) {
        cached.undone_revision = newRevision;
      }
    }
    this.future.push({
      document: this.currentDoc,
      target_revision: priorRevision,
      changed_ids: deepClone(entry.changed_ids),
      idempotency_key: entry.idempotency_key,
    });
    this.trimFuture();
    this.freeze(next);
    this.currentDoc = next;
    this.revision = newRevision;

    return {
      ok: true,
      value: {
        revision: newRevision,
        changed_ids: deepClone(entry.changed_ids),
        undo_ref: entry.target_revision,
      },
    };
  }

  /// Redo the last undone batch, publishing a new monotonic revision.
  redo(options?: UndoRedoOptions): CommandResult<ApplyResult> {
    const actor = deepClone(options?.actor ?? this.defaultActor);
    const authErr = this.authorize(actor, "redo", [], undefined, "");
    if (authErr) return { ok: false, error: authErr };

    if (options?.expected_revision !== undefined && options.expected_revision !== this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision conflict: expected ${options.expected_revision}, current ${this.revision}`,
          { expected: options.expected_revision, current: this.revision }
        ),
      };
    }

    if (this.currentDoc.manifest.revision !== this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision mismatch: document revision ${this.currentDoc.manifest.revision} does not match store revision ${this.revision}`,
          { expected: this.revision, current: this.currentDoc.manifest.revision }
        ),
      };
    }
    if (!Number.isSafeInteger(this.revision) || this.revision >= Number.MAX_SAFE_INTEGER) {
      return {
        ok: false,
        error: commandError("VALIDATION", "Revision overflow"),
      };
    }

    const entry = this.future.pop();
    if (!entry) {
      return { ok: false, error: commandError("NOTHING_TO_REDO", "Nothing to redo") };
    }
    if (entry.document.manifest.revision !== entry.target_revision) {
      this.future.push(entry);
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `History revision mismatch: expected ${entry.target_revision}, found ${entry.document.manifest.revision}`,
          { expected: entry.target_revision, current: entry.document.manifest.revision }
        ),
      };
    }

    const newRevision = this.revision + 1;
    const next = rebase(entry.document, newRevision);

    const validation = validateStrict(next);
    if (!validation.ok) {
      this.future.push(entry);
      return {
        ok: false,
        error: commandError("VALIDATION", validation.error.message, validation.error.details),
      };
    }

    const priorRevision = this.revision;
    this.updateDeletedIds(this.currentDoc, next);
    if (entry.idempotency_key !== undefined) {
      const cached = this.idempotent.get(entry.idempotency_key);
      if (cached) {
        cached.undone_revision = undefined;
      }
    }
    this.past.push({
      document: this.currentDoc,
      target_revision: priorRevision,
      changed_ids: deepClone(entry.changed_ids),
      idempotency_key: entry.idempotency_key,
    });
    this.trimPast();
    this.freeze(next);
    this.currentDoc = next;
    this.revision = newRevision;

    return {
      ok: true,
      value: {
        revision: newRevision,
        changed_ids: deepClone(entry.changed_ids),
        undo_ref: entry.target_revision,
      },
    };
  }

  /// Publish one older in-memory snapshot as a single new revision.
  /// The previous history stays on the undo stack, so one undo returns to the pre-restore document.
  restore(options: RestoreOptions): CommandResult<ApplyResult> {
    const actor = deepClone(options.actor ?? this.defaultActor);
    const authErr = this.authorize(actor, "undo", [], undefined, "");
    if (authErr) return { ok: false, error: authErr };

    if (options.expected_revision !== this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision conflict: expected ${options.expected_revision}, current ${this.revision}`,
          { expected: options.expected_revision, current: this.revision }
        ),
      };
    }

    if (this.currentDoc.manifest.revision !== this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision mismatch: document revision ${this.currentDoc.manifest.revision} does not match store revision ${this.revision}`,
          { expected: this.revision, current: this.currentDoc.manifest.revision }
        ),
      };
    }

    if (options.target_revision === this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision conflict: restore target ${options.target_revision} is the current revision`,
          { expected: options.target_revision, current: this.revision }
        ),
      };
    }

    if (!Number.isSafeInteger(this.revision) || this.revision >= Number.MAX_SAFE_INTEGER) {
      return {
        ok: false,
        error: commandError("VALIDATION", "Revision overflow"),
      };
    }

    const source = this.findHistorySnapshot(options.target_revision);
    if (!source) {
      return {
        ok: false,
        error: commandError(
          "NOTHING_TO_UNDO",
          `Nothing to restore for revision ${options.target_revision}`
        ),
      };
    }
    if (source.document.manifest.revision !== source.target_revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `History revision mismatch: expected ${source.target_revision}, found ${source.document.manifest.revision}`,
          { expected: source.target_revision, current: source.document.manifest.revision }
        ),
      };
    }

    const newRevision = this.revision + 1;
    const next = rebase(source.document, newRevision);

    const validation = validateStrict(next);
    if (!validation.ok) {
      return {
        ok: false,
        error: commandError("VALIDATION", validation.error.message, validation.error.details),
      };
    }

    const priorRevision = this.revision;
    const diff = computePreviewDiff(this.currentDoc, next);
    const changedIds = [...diff.added_ids, ...diff.removed_ids, ...diff.modified_ids];
    this.updateDeletedIds(this.currentDoc, next);
    this.past.push({
      document: this.currentDoc,
      target_revision: priorRevision,
      changed_ids: deepClone(changedIds),
    });
    this.trimPast();
    this.future = [];
    this.freeze(next);
    this.currentDoc = next;
    this.revision = newRevision;

    return {
      ok: true,
      value: {
        revision: newRevision,
        changed_ids: deepClone(changedIds),
        undo_ref: source.target_revision,
      },
    };
  }

  /**
   * Replace the whole content with another document, as one step that undo takes back. The project keeps its
   * identity (project id, document id, time of creation); the revision goes on. Used when a person takes the
   * version of a project from a file.
   */
  replaceDocument(options: { expected_revision: Revision; document: Document; actor?: Actor }): CommandResult<ApplyResult> {
    const actor = deepClone(options.actor ?? this.defaultActor);
    const authErr = this.authorize(actor, "undo", [], undefined, "");
    if (authErr) return { ok: false, error: authErr };

    if (options.expected_revision !== this.revision) {
      return {
        ok: false,
        error: commandError(
          "REVISION_CONFLICT",
          `Revision conflict: expected ${options.expected_revision}, current ${this.revision}`,
          { expected: options.expected_revision, current: this.revision }
        ),
      };
    }
    if (!Number.isSafeInteger(this.revision) || this.revision >= Number.MAX_SAFE_INTEGER) {
      return { ok: false, error: commandError("VALIDATION", "Revision overflow") };
    }

    const incoming = deepClone(options.document);
    const { project_id, document_id, created_at } = this.currentDoc.manifest;
    const next = rebase(
      { ...incoming, manifest: { ...incoming.manifest, project_id, document_id, created_at } },
      this.revision + 1
    );
    const validation = validateStrict(next);
    if (!validation.ok) {
      return {
        ok: false,
        error: commandError("VALIDATION", validation.error.message, validation.error.details),
      };
    }

    const priorRevision = this.revision;
    const diff = computePreviewDiff(this.currentDoc, next);
    const changedIds = [...diff.added_ids, ...diff.removed_ids, ...diff.modified_ids];
    this.updateDeletedIds(this.currentDoc, next);
    this.past.push({
      document: this.currentDoc,
      target_revision: priorRevision,
      changed_ids: deepClone(changedIds),
    });
    this.trimPast();
    this.future = [];
    this.freeze(next);
    this.currentDoc = next;
    this.revision = priorRevision + 1;
    this.wireBytes = null;
    return {
      ok: true,
      value: { revision: this.revision, changed_ids: changedIds, undo_ref: priorRevision },
    };
  }

  private trimPast(): void {
    this.past = this.maxHistoryEntries === 0 ? [] : this.past.slice(-this.maxHistoryEntries);
  }

  private trimFuture(): void {
    this.future = this.maxHistoryEntries === 0 ? [] : this.future.slice(-this.maxHistoryEntries);
  }

  private findHistorySnapshot(target: Revision): DocumentHistoryEntry | null {
    for (let i = this.past.length - 1; i >= 0; i -= 1) {
      const entry = this.past[i];
      if (entry?.target_revision === target) return entry;
    }
    for (let i = this.future.length - 1; i >= 0; i -= 1) {
      const entry = this.future[i];
      if (entry?.target_revision === target) return entry;
    }
    return null;
  }

  private authorize(
    actor: Actor,
    action: CommandAction,
    operations: Operation[],
    approval: Approval | undefined,
    digest: string
  ): CommandError | null {
    const decision = this.permissionHook({
      actor: deepClone(actor),
      action,
      document_id: deepClone(this.currentDoc.manifest.document_id),
      revision: this.revision,
      operations: deepClone(operations),
      target_ids: deepClone(collectTargetIds(operations)),
      approval: approval ? deepClone(approval) : undefined,
      operations_digest: digest,
    });
    if (!decision.ok) {
      return commandError("FORBIDDEN", decision.reason, { actorId: actor.id, action });
    }
    return null;
  }

  /** Wire size of `doc` (the store's current document) as `validate` counts it, cached. */
  private currentWireBytes(): number {
    const doc = this.currentDoc;
    if (this.wireBytes?.doc !== doc) {
      this.wireBytes = { doc, bytes: documentWireByteLength(doc) };
    }
    return this.wireBytes.bytes;
  }

  /**
   * K07 stage 2. Stages a batch made only of plain node property edits (see
   * `INCREMENTAL_PATCH_FIELDS`) without copying or validating the whole document: the result
   * shares every untouched node, page, token and component with `currentDoc`, the touched nodes
   * are copies, and only they are re-checked. Returns `null` whenever anything is unusual (another
   * operation kind, a node that is missing, locked or an instance, an operation error, a failed
   * check, a document near the size limit): the caller then runs the full path, which produces
   * the same document or the exact error the full path always produced. It never returns an
   * error itself, so a document it accepts is one `validateStrict` accepts.
   */
  private stagePropertyBatch(
    operations: Operation[]
  ): { next: Document; changedIds: Id[]; wireBytes: number; edits: StagedNodeEdit[] } | null {
    if (operations.length === 0) return null;
    const touched = new Set<string>();
    for (const op of operations) {
      if (op.kind !== "UpdateNode" && op.kind !== "SetLayout" && op.kind !== "SetStyle") return null;
      if (typeof op.id?.value !== "string") return null;
      if (op.kind === "UpdateNode") {
        const patch: unknown = op.patch;
        if (typeof patch !== "object" || patch === null || Array.isArray(patch)) return null;
        for (const key of Object.keys(patch)) {
          if (!INCREMENTAL_PATCH_FIELDS.has(key)) return null;
        }
      }
      touched.add(op.id.value);
    }

    const doc = this.currentDoc;
    const pages = doc.manifest.pages.slice();
    const copiedPages = new Map<number, Node[]>();
    const before: Node[] = [];
    const after: Node[] = [];
    const edits: StagedNodeEdit[] = [];
    for (const id of touched) {
      let found = false;
      for (let pi = 0; pi < pages.length && !found; pi += 1) {
        const page = pages[pi]!;
        // In the list as it was: a page copied for an earlier layer has the same order.
        const ni = placeOf(doc.manifest.pages[pi]!.nodes, id);
        if (ni < 0) continue;
        found = true;
        const old = page.nodes[ni]!;
        if (old.kind === "instance") return null;
        let nodes = copiedPages.get(pi);
        if (!nodes) {
          nodes = page.nodes.slice();
          copiedPages.set(pi, nodes);
          pages[pi] = { ...page, nodes };
        }
        const copy = deepClone(old);
        nodes[ni] = copy;
        before.push(old);
        after.push(copy);
        edits.push({ page: pi, index: ni, before: old, after: copy });
      }
      if (!found) return null;
    }

    const next: Document = { ...doc, manifest: { ...doc.manifest, pages } };
    const changedIds: Id[] = [];
    const batchDeleted = new Set<string>();
    const batchUnlinked: BatchUnlinked = new Map();
    const refused = withPlaces(next, operations, () => operations.some((op) => this.applyOperation(next, op, changedIds, batchDeleted, batchUnlinked) !== null));
    if (refused) return null;

    let bytes = this.currentWireBytes();
    for (let i = 0; i < after.length; i += 1) {
      if (!nodePassesLocalChecks(after[i]!)) return null;
      bytes += nodeWireByteLength(after[i]!) - nodeWireByteLength(before[i]!);
    }
    if (!(bytes <= MAX_DOCUMENT_BYTES)) return null;
    return { next, changedIds, wireBytes: bytes, edits };
  }

  private stageBatch(
    operations: Operation[]
  ): CommandResult<{ next: Document; changedIds: Id[]; wireBytes?: number; edits?: StagedNodeEdit[] }> {
    if (this.validationMode === "incremental") {
      const fast = withPlaces(this.currentDoc, operations, () => this.stagePropertyBatch(operations));
      if (fast) return { ok: true, value: fast };
    }
    const next = deepClone(this.currentDoc);
    const changedIds: Id[] = [];
    const batchDeleted = new Set(this.deletedIds);
    const batchUnlinked: BatchUnlinked = new Map();

    const opErr = withPlaces(next, operations, () => {
      for (const op of operations) {
        const refused = this.applyOperation(next, op, changedIds, batchDeleted, batchUnlinked);
        if (refused) return refused;
      }
      return null;
    });
    if (opErr) return { ok: false, error: opErr };
    for (const page of next.manifest.pages) syncOwnFrameTargets(page);
    // A change of a layer of a component is a change of the default of a property that drives it.
    for (const component of next.components) {
      // Not checked yet: a new component from an agent can hold anything here.
      if (!Array.isArray(component.properties) || !component.properties.some((property) => property?.id !== undefined)) continue;
      const before = this.currentDoc.components.find((c) => c.id.value === component.id.value);
      if (before && JSON.stringify(before.nodes) !== JSON.stringify(component.nodes)) followDefaults(component, next.components);
    }

    // Before the check of the whole document, which would only say that a reference dangles.
    const inUse = tokenInUseError(this.currentDoc, next, operations);
    if (inUse) return { ok: false, error: inUse };

    const link = batchLinkIssue(this.currentDoc, next);
    if (link) {
      const { node_id, key } = link.place;
      const override = operations.some((op) => op.kind === "SetOverride" && op.instance_id.value === node_id && op.key === key);
      return {
        ok: false,
        error: override
          ? commandError("INVALID_OVERRIDE", link.message, { instanceId: node_id, key })
          : commandError("VALIDATION", link.message),
      };
    }

    const validation = validateStrict(next);
    if (!validation.ok) {
      return {
        ok: false,
        error: layerInUseError(this.currentDoc, next) ?? commandError("VALIDATION", validation.error.message, validation.error.details),
      };
    }

    return { ok: true, value: { next, changedIds } };
  }

  private updateDeletedIds(prev: Document, next: Document): void {
    const prevIds = collectAllNodeIds(prev);
    const nextIds = collectAllNodeIds(next);
    for (const id of prevIds) {
      if (!nextIds.has(id)) {
        this.deletedIds.add(id);
      }
    }
    for (const id of nextIds) {
      this.deletedIds.delete(id);
    }
  }

  /** A layout as stored: `align_content: "start"` is the meaning of a missing key, so it is dropped;
   * a grid takes no negative gap, so switching to one sets a negative gap or row_gap to 0, and a grid
   * takes no `reverse`, so switching to one drops it in the same step. */
  static storedLayout(layout: Layout): Layout {
    if (layout.kind !== "none" && (layout as { strokes_take_space?: unknown }).strokes_take_space === false) {
      const { strokes_take_space: _false, ...rest } = layout as Layout & { strokes_take_space?: unknown };
      return DocumentStore.storedLayout(rest as Layout);
    }
    if (layout.kind === "wrap" && layout.align_content === "start") {
      const { align_content: _start, ...rest } = layout;
      return DocumentStore.storedLayout(rest);
    }
    if ((layout.kind === "row" || layout.kind === "column" || layout.kind === "wrap") && (layout as Layout & { reverse?: unknown }).reverse === false) {
      const { reverse: _false, ...rest } = layout;
      return DocumentStore.storedLayout(rest);
    }
    if (layout.kind === "grid") {
      const { reverse: _reverse, ...rest } = layout as Extract<Layout, { kind: "grid" }> & { reverse?: unknown };
      return { ...rest, gap: Math.max(0, layout.gap), row_gap: Math.max(0, layout.row_gap) };
    }
    return layout;
  }

  private applyOperation(
    doc: Document,
    op: Operation,
    changedIds: Id[],
    batchDeleted: Set<string>,
    batchUnlinked: BatchUnlinked
  ): CommandError | null {
    const textIssue = textOperationIssue(doc, op) ?? opacityOperationIssue(doc, op) ?? elementOperationIssue(doc, op, () => componentsInUse(doc)) ?? readingOperationIssue(doc, op) ?? linkOperationIssue(doc, op);
    if (textIssue) {
      return op.kind === "SetOverride"
        ? commandError("INVALID_OVERRIDE", textIssue, { instanceId: op.instance_id.value, key: op.key })
        : commandError("VALIDATION", textIssue);
    }
    switch (op.kind) {
      case "CreatePage": {
        const nameError = validatePageName(op.name);
        if (nameError) {
          return commandError("VALIDATION", nameError, { id: op.id.value });
        }
        if (idExistsInDocument(doc, op.id) || batchDeleted.has(op.id.value)) {
          return commandError("VALIDATION", `Duplicate or deleted page id ${op.id.value}`, {
            id: op.id.value,
          });
        }
        const previousFirstId = doc.manifest.pages[0]?.id.value;
        doc.manifest.pages.push({
          id: deepClone(op.id),
          name: op.name.trim(),
          nodes: [],
          ordered_root_ids: [],
        });
        changedIds.push(deepClone(op.id));
        for (const id of fixHomePagePath(doc.manifest.pages, previousFirstId)) changedIds.push({ value: id });
        return null;
      }
      case "DuplicatePage": {
        const nameError = validatePageName(op.name);
        if (nameError) return commandError("VALIDATION", nameError, { id: op.id.value });
        const previousFirstId = doc.manifest.pages[0]?.id.value;
        const result = duplicatePage(doc, op, batchDeleted);
        if (!result.ok) return commandError(result.code, result.message, { id: op.id.value });
        changedIds.push(...result.changed);
        for (const id of fixHomePagePath(doc.manifest.pages, previousFirstId)) changedIds.push({ value: id });
        return null;
      }
      case "MoveNodeToPage": {
        const result = moveToPage(doc, op);
        if (!result.ok) return commandError(result.code, result.message, { id: op.id.value });
        changedIds.push(...result.changed);
        return null;
      }
      case "RenamePage": {
        const nameError = validatePageName(op.name);
        if (nameError) {
          return commandError("VALIDATION", nameError, { id: op.id.value });
        }
        const page = doc.manifest.pages.find((item) => item.id.value === op.id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        page.name = op.name.trim();
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetPageCanvas": {
        const colorError = op.color === null ? null : canvasColorError(op.color, "canvas color");
        if (colorError) {
          return commandError("VALIDATION", colorError, { id: op.id.value });
        }
        const page = doc.manifest.pages.find((item) => item.id.value === op.id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        if (op.color === null) delete page.canvas_color;
        else page.canvas_color = { r: op.color.r, g: op.color.g, b: op.color.b, a: op.color.a };
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetAnimatedPictures": {
        const bad = (list: string[] | undefined) => list?.find((entry) => !isSha256Hex(entry));
        const refused =
          bad(op.add) !== undefined
            ? "SetAnimatedPictures.add holds a value that is no SHA-256"
            : bad(op.remove) !== undefined
              ? "SetAnimatedPictures.remove holds a value that is no SHA-256"
              : null;
        if (refused) return commandError("VALIDATION", refused, { id: "animated-pictures" });
        const next = new Set(doc.animated_pictures ?? []);
        for (const entry of op.remove ?? []) next.delete(entry);
        for (const entry of op.add ?? []) next.add(entry);
        if (next.size > MAX_ANIMATED_PICTURES) {
          return commandError("VALIDATION", `animated_pictures has more than ${MAX_ANIMATED_PICTURES.toLocaleString("en-US")} pictures`, { id: "animated-pictures" });
        }
        if (next.size === 0) delete doc.animated_pictures;
        else doc.animated_pictures = normalizedAnimatedPictures([...next]);
        changedIds.push({ value: "animated-pictures" });
        return null;
      }
      case "SetFallbackFonts": {
        const refused =
          op.emoji === undefined && op.cjk === undefined
            ? "SetFallbackFonts needs emoji or cjk"
            : op.emoji !== undefined && typeof op.emoji !== "boolean"
              ? "SetFallbackFonts.emoji must be true or false"
              : op.cjk !== undefined
                ? textLanguageError(op.cjk, "SetFallbackFonts.cjk")
                : null;
        if (refused) return commandError("VALIDATION", refused, { id: "fallback-fonts" });
        const emoji = op.emoji ?? doc.script_fonts?.emoji === true;
        const cjk = op.cjk === undefined ? doc.script_fonts?.cjk : op.cjk;
        // Without a switch the key goes, so the file is as it was.
        if (emoji || cjk) doc.script_fonts = { ...(emoji ? { emoji: true as const } : {}), ...(cjk ? { cjk } : {}) };
        else delete doc.script_fonts;
        changedIds.push({ value: "fallback-fonts" });
        return null;
      }
      case "ReorderPage": {
        const fromIndex = doc.manifest.pages.findIndex((item) => item.id.value === op.id.value);
        if (fromIndex < 0) {
          return commandError("NODE_NOT_FOUND", `Page ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        if (
          !Number.isInteger(op.index) ||
          op.index < 0 ||
          op.index >= doc.manifest.pages.length
        ) {
          return commandError("VALIDATION", `Invalid page index ${op.index}`, {
            id: op.id.value,
            index: op.index,
          });
        }
        const previousFirstId = doc.manifest.pages[0]?.id.value;
        if (fromIndex !== op.index) {
          const [moved] = doc.manifest.pages.splice(fromIndex, 1);
          doc.manifest.pages.splice(op.index, 0, moved!);
        }
        changedIds.push(deepClone(op.id));
        for (const id of fixHomePagePath(doc.manifest.pages, previousFirstId)) changedIds.push({ value: id });
        return null;
      }
      case "DeletePage": {
        const pageIdx = doc.manifest.pages.findIndex((item) => item.id.value === op.id.value);
        if (pageIdx < 0) {
          return commandError("NODE_NOT_FOUND", `Page ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        const target = doc.manifest.pages[pageIdx]!;
        if (doc.manifest.pages.length <= 1) {
          if (!op.replacement_page) {
            return commandError(
              "VALIDATION",
              "Cannot delete the last page without a safe empty replacement page",
              { id: op.id.value }
            );
          }
          const replNameErr = validatePageName(op.replacement_page.name);
          if (replNameErr) {
            return commandError("VALIDATION", replNameErr, { id: op.replacement_page.id.value });
          }
          if (!isValidId(op.replacement_page.id.value)) {
            return commandError("VALIDATION", `Invalid replacement page id ${op.replacement_page.id.value}`, {
              id: op.replacement_page.id.value,
            });
          }
          if (
            idExistsInDocument(doc, op.replacement_page.id) ||
            batchDeleted.has(op.replacement_page.id.value)
          ) {
            return commandError(
              "VALIDATION",
              `Duplicate or deleted replacement page id ${op.replacement_page.id.value}`,
              { id: op.replacement_page.id.value }
            );
          }
          for (const node of target.nodes) {
            batchDeleted.add(node.id.value);
            changedIds.push(deepClone(node.id));
          }
          for (const section of target.sections ?? []) {
            batchDeleted.add(section.id.value);
            changedIds.push(deepClone(section.id));
          }
          for (const area of target.export_areas ?? []) {
            batchDeleted.add(area.id.value);
            changedIds.push(deepClone(area.id));
          }
          for (const link of target.prototype?.links ?? []) {
            batchDeleted.add(link.id.value);
            changedIds.push(deepClone(link.id));
          }
          batchDeleted.add(target.id.value);
          changedIds.push(deepClone(target.id));
          doc.manifest.pages[0] = {
            id: deepClone(op.replacement_page.id),
            name: op.replacement_page.name.trim(),
            nodes: [],
            ordered_root_ids: [],
          };
          changedIds.push(deepClone(op.replacement_page.id));
          for (const id of fixHomePagePath(doc.manifest.pages, op.id.value)) changedIds.push({ value: id });
          return null;
        }
        for (const node of target.nodes) {
          batchDeleted.add(node.id.value);
          changedIds.push(deepClone(node.id));
        }
        for (const section of target.sections ?? []) {
          batchDeleted.add(section.id.value);
          changedIds.push(deepClone(section.id));
        }
        for (const area of target.export_areas ?? []) {
          batchDeleted.add(area.id.value);
          changedIds.push(deepClone(area.id));
        }
        for (const link of target.prototype?.links ?? []) {
          batchDeleted.add(link.id.value);
          changedIds.push(deepClone(link.id));
        }
        batchDeleted.add(target.id.value);
        const previousFirstId = doc.manifest.pages[0]?.id.value;
        doc.manifest.pages.splice(pageIdx, 1);
        changedIds.push(deepClone(op.id));
        for (const id of fixHomePagePath(doc.manifest.pages, previousFirstId)) changedIds.push({ value: id });
        return null;
      }
      case "CreateSection": {
        const page = doc.manifest.pages.find((item) => item.id.value === op.page_id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.page_id.value} not found`, {
            id: op.page_id.value,
          });
        }
        const nameError = validatePageName(op.name);
        if (nameError) {
          return commandError("VALIDATION", nameError.replace("Page", "Section"), { id: op.id.value });
        }
        if (!isValidId(op.id.value)) {
          return commandError("VALIDATION", `Invalid section id ${op.id.value}`, { id: op.id.value });
        }
        if (idExistsInDocument(doc, op.id) || batchDeleted.has(op.id.value)) {
          return commandError("VALIDATION", `Duplicate or deleted section id ${op.id.value}`, {
            id: op.id.value,
          });
        }
        const frameIds = op.frame_ids ?? [];
        const seenFrameIds = new Set<string>();
        for (const frameId of frameIds) {
          if (seenFrameIds.has(frameId.value)) {
            return commandError("VALIDATION", `Duplicate frame id ${frameId.value} in section`, {
              id: frameId.value,
            });
          }
          seenFrameIds.add(frameId.value);
          const node = page.nodes.find((n) => n.id.value === frameId.value);
          if (!node) {
            return commandError("NODE_NOT_FOUND", `Frame ${frameId.value} not found on page`, {
              id: frameId.value,
            });
          }
          if (node.kind !== "frame") {
            return commandError("VALIDATION", `Section can only group frame nodes, got ${node.kind}`, {
              id: frameId.value,
            });
          }
        }
        if (seenFrameIds.size > 0 && page.sections) {
          for (const existing of page.sections) {
            existing.frame_ids = existing.frame_ids.filter((id) => !seenFrameIds.has(id.value));
          }
        }
        if (!page.sections) page.sections = [];
        page.sections.push({
          id: deepClone(op.id),
          name: op.name.trim(),
          frame_ids: deepClone(frameIds),
        });
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "RenameSection": {
        const page = doc.manifest.pages.find((item) => item.id.value === op.page_id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.page_id.value} not found`, {
            id: op.page_id.value,
          });
        }
        const nameError = validatePageName(op.name);
        if (nameError) {
          return commandError("VALIDATION", nameError.replace("Page", "Section"), { id: op.id.value });
        }
        const section = page.sections?.find((item) => item.id.value === op.id.value);
        if (!section) {
          return commandError("NODE_NOT_FOUND", `Section ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        section.name = op.name.trim();
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "DeleteSection": {
        const page = doc.manifest.pages.find((item) => item.id.value === op.page_id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.page_id.value} not found`, {
            id: op.page_id.value,
          });
        }
        const idx = page.sections?.findIndex((item) => item.id.value === op.id.value) ?? -1;
        if (idx < 0) {
          return commandError("NODE_NOT_FOUND", `Section ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        page.sections!.splice(idx, 1);
        if (page.sections!.length === 0) {
          delete page.sections;
        }
        batchDeleted.add(op.id.value);
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetSectionFrames": {
        const page = doc.manifest.pages.find((item) => item.id.value === op.page_id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.page_id.value} not found`, {
            id: op.page_id.value,
          });
        }
        const section = page.sections?.find((item) => item.id.value === op.id.value);
        if (!section) {
          return commandError("NODE_NOT_FOUND", `Section ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        const seenFrameIds = new Set<string>();
        for (const frameId of op.frame_ids) {
          if (seenFrameIds.has(frameId.value)) {
            return commandError("VALIDATION", `Duplicate frame id ${frameId.value} in section`, {
              id: frameId.value,
            });
          }
          seenFrameIds.add(frameId.value);
          const node = page.nodes.find((n) => n.id.value === frameId.value);
          if (!node) {
            return commandError("NODE_NOT_FOUND", `Frame ${frameId.value} not found on page`, {
              id: frameId.value,
            });
          }
          if (node.kind !== "frame") {
            return commandError("VALIDATION", `Section can only group frame nodes, got ${node.kind}`, {
              id: frameId.value,
            });
          }
        }
        for (const other of page.sections ?? []) {
          if (other.id.value !== section.id.value) {
            other.frame_ids = other.frame_ids.filter((id) => !seenFrameIds.has(id.value));
          }
        }
        section.frame_ids = deepClone(op.frame_ids);
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "AddGuide":
      case "UpdateGuide":
      case "RemoveGuide":
        return applyGuideOperation(doc, op, changedIds);
      case "CreateExportArea": {
        const page = doc.manifest.pages.find((item) => item.id.value === op.page_id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.page_id.value} not found`, {
            id: op.page_id.value,
          });
        }
        const nameError = validatePageName(op.name);
        if (nameError) {
          return commandError(
            "VALIDATION",
            nameError.replace("Page name", "Export area name"),
            { id: op.id.value }
          );
        }
        if (!isValidId(op.id.value)) {
          return commandError("VALIDATION", `Invalid export area id ${op.id.value}`, {
            id: op.id.value,
          });
        }
        if (idExistsInDocument(doc, op.id) || batchDeleted.has(op.id.value)) {
          return commandError("VALIDATION", `Duplicate or deleted export area id ${op.id.value}`, {
            id: op.id.value,
          });
        }
        const rectError = validateExportAreaRect(op.rect);
        if (rectError) {
          return commandError("VALIDATION", rectError, { id: op.id.value });
        }
        if (!page.export_areas) page.export_areas = [];
        page.export_areas.push({
          id: deepClone(op.id),
          name: op.name.trim(),
          rect: {
            x: op.rect.x,
            y: op.rect.y,
            width: op.rect.width,
            height: op.rect.height,
          },
        });
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "UpdateExportArea": {
        const page = doc.manifest.pages.find((item) => item.id.value === op.page_id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.page_id.value} not found`, {
            id: op.page_id.value,
          });
        }
        const area = page.export_areas?.find((item) => item.id.value === op.id.value);
        if (!area) {
          return commandError("NODE_NOT_FOUND", `Export area ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        if (op.patch.name !== undefined) {
          const nameError = validatePageName(op.patch.name);
          if (nameError) {
            return commandError(
              "VALIDATION",
              nameError.replace("Page name", "Export area name"),
              { id: op.id.value }
            );
          }
          area.name = op.patch.name.trim();
        }
        if (op.patch.rect !== undefined) {
          const rectError = validateExportAreaRect(op.patch.rect);
          if (rectError) {
            return commandError("VALIDATION", rectError, { id: op.id.value });
          }
          area.rect = {
            x: op.patch.rect.x,
            y: op.patch.rect.y,
            width: op.patch.rect.width,
            height: op.patch.rect.height,
          };
        }
        if (op.patch.export_settings !== undefined) {
          const rows = op.patch.export_settings;
          if (rows === null || (Array.isArray(rows) && rows.length === 0)) {
            delete area.export_settings;
          } else {
            const rowsError = exportRowsError(rows);
            if (rowsError) return commandError("VALIDATION", rowsError, { id: op.id.value });
            area.export_settings = normalizedExportRows(rows);
          }
        }
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetExportPresets": {
        const presetsError = exportPresetsError(op.presets);
        if (presetsError) return commandError("VALIDATION", presetsError);
        if (op.presets.length === 0) delete doc.export_presets;
        else doc.export_presets = normalizedExportPresets(op.presets);
        changedIds.push(deepClone(doc.manifest.document_id));
        return null;
      }
      case "DeleteExportArea": {
        const page = doc.manifest.pages.find((item) => item.id.value === op.page_id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.page_id.value} not found`, {
            id: op.page_id.value,
          });
        }
        const idx = page.export_areas?.findIndex((item) => item.id.value === op.id.value) ?? -1;
        if (idx < 0) {
          return commandError("NODE_NOT_FOUND", `Export area ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        page.export_areas!.splice(idx, 1);
        if (page.export_areas!.length === 0) {
          delete page.export_areas;
        }
        batchDeleted.add(op.id.value);
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetPrototypeStartFrame": {
        const page = doc.manifest.pages.find((item) => item.id.value === op.page_id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.page_id.value} not found`, {
            id: op.page_id.value,
          });
        }
        if (op.frame_id === null) {
          if (page.prototype) delete page.prototype.start_frame_id;
          normalizePagePrototype(page);
          changedIds.push(deepClone(op.page_id));
          return null;
        }
        const frame = page.nodes.find((item) => item.id.value === op.frame_id!.value);
        if (!frame) {
          return commandError("NODE_NOT_FOUND", `Frame ${op.frame_id.value} not found on page`, {
            id: op.frame_id.value,
          });
        }
        if (frame.kind !== "frame") {
          return commandError("VALIDATION", `Start of a prototype must be a frame, got ${frame.kind}`, {
            id: op.frame_id.value,
          });
        }
        if (!page.prototype) page.prototype = { links: [] };
        page.prototype.start_frame_id = deepClone(op.frame_id);
        changedIds.push(deepClone(op.page_id));
        return null;
      }
      case "CreatePrototypeLink": {
        const page = doc.manifest.pages.find((item) => item.id.value === op.page_id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.page_id.value} not found`, {
            id: op.page_id.value,
          });
        }
        if (!isValidId(op.id.value)) {
          return commandError("VALIDATION", `Invalid prototype link id ${op.id.value}`, {
            id: op.id.value,
          });
        }
        if (idExistsInDocument(doc, op.id) || batchDeleted.has(op.id.value)) {
          return commandError("VALIDATION", `Duplicate or deleted prototype link id ${op.id.value}`, {
            id: op.id.value,
          });
        }
        const pairingError = checkTriggerAndDelay(op.trigger, op.delay_ms);
        if (pairingError) return commandError("VALIDATION", pairingError, { id: op.id.value });
        const actionError = checkLinkAction(op);
        if (actionError) return commandError("VALIDATION", actionError, { id: op.id.value });
        if (!page.nodes.some((item) => item.id.value === op.source_node_id.value)) {
          return commandError(
            "NODE_NOT_FOUND",
            `Link source ${op.source_node_id.value} not found on page`,
            { id: op.source_node_id.value }
          );
        }
        const target = page.nodes.find((item) => item.id.value === op.target_frame_id.value);
        if (!target) {
          return commandError(
            "NODE_NOT_FOUND",
            `Link target ${op.target_frame_id.value} not found on page`,
            { id: op.target_frame_id.value }
          );
        }
        if (target.kind !== "frame") {
          return commandError("VALIDATION", `Link target must be a frame, got ${target.kind}`, {
            id: op.target_frame_id.value,
          });
        }
        if (op.action === "close_overlay" || op.action === "set_variant") {
          const source = page.nodes.find((item) => item.id.value === op.source_node_id.value)!;
          if (owningFrame(page, source)?.id.value !== target.id.value) {
            return commandError("VALIDATION", `${op.action} must target the frame that owns the source layer`, {
              id: op.target_frame_id.value,
            });
          }
        }
        const variantProblem = variantChangeProblem(page, op, doc.components);
        if (variantProblem) {
          return commandError("VALIDATION", `set_variant cannot be applied (${variantProblem})`, {
            id: op.variant_change!.instance_node_id.value,
          });
        }
        if ((page.prototype?.links.length ?? 0) >= PROTOTYPE_MAX_LINKS) {
          return commandError("VALIDATION", `A page holds at most ${PROTOTYPE_MAX_LINKS} links`, {
            id: op.page_id.value,
          });
        }
        if (!page.prototype) page.prototype = { links: [] };
        page.prototype.links.push({
          id: deepClone(op.id),
          source_node_id: deepClone(op.source_node_id),
          trigger: op.trigger,
          target_frame_id: deepClone(op.target_frame_id),
          ...(op.trigger === "after_delay" ? { delay_ms: op.delay_ms! } : {}),
          ...linkActionFields(op),
        });
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "DeletePrototypeLink": {
        const page = doc.manifest.pages.find((item) => item.id.value === op.page_id.value);
        if (!page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.page_id.value} not found`, {
            id: op.page_id.value,
          });
        }
        const idx = page.prototype?.links.findIndex((item) => item.id.value === op.id.value) ?? -1;
        if (idx < 0 && takeUnlinked(batchUnlinked, op.page_id.value, op.id.value)) return null;
        if (idx < 0) {
          return commandError("NODE_NOT_FOUND", `Prototype link ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        page.prototype!.links.splice(idx, 1);
        normalizePagePrototype(page);
        batchDeleted.add(op.id.value);
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetQualityReview": {
        for (const key of ["rule", "fingerprint", "actor", "at"] as const) {
          const value = op[key];
          if (typeof value !== "string" || value.length === 0 || value.length > 512) {
            return commandError("VALIDATION", `Quality review ${key} must be a non-empty string up to 512 characters`, {
              field: key,
            });
          }
        }
        if (!doc.manifest.pages.some((page) => page.nodes.some((item) => item.id.value === op.node_id.value))) {
          return commandError("NODE_NOT_FOUND", `Node ${op.node_id.value} not found`, { id: op.node_id.value });
        }
        // Marks of layers that no longer exist cannot match any finding: dropped here, undone with the batch.
        const live = new Set(doc.manifest.pages.flatMap((page) => page.nodes.map((item) => item.id.value)));
        const kept = (doc.quality_reviews ?? []).filter(
          (item) => live.has(item.node_id.value) && !(item.rule === op.rule && item.node_id.value === op.node_id.value),
        );
        if (kept.length >= MAX_QUALITY_REVIEWS) {
          return commandError("VALIDATION", `A document holds at most ${MAX_QUALITY_REVIEWS} quality reviews`, {});
        }
        kept.push({
          rule: op.rule,
          node_id: deepClone(op.node_id),
          fingerprint: op.fingerprint,
          actor: op.actor,
          at: op.at,
        });
        doc.quality_reviews = kept;
        changedIds.push({ value: "quality-reviews" });
        return null;
      }
      case "ClearQualityReview": {
        const current = doc.quality_reviews ?? [];
        const next = current.filter((item) => !(item.rule === op.rule && item.node_id.value === op.node_id.value));
        if (next.length === current.length) {
          return commandError("NODE_NOT_FOUND", `No quality review for ${op.rule} on ${op.node_id.value}`, {
            id: op.node_id.value,
          });
        }
        if (next.length > 0) doc.quality_reviews = next;
        else delete doc.quality_reviews;
        changedIds.push({ value: "quality-reviews" });
        return null;
      }
      case "AddProjectFont": {
        const next = [...(doc.fonts ?? []), deepClone(op.font)];
        const error = projectFontsError(next);
        if (error) return commandError("VALIDATION", error, { field: "font" });
        doc.fonts = next;
        changedIds.push({ value: "fonts" });
        return null;
      }
      case "RemoveProjectFont":
      case "SetProjectFontLicense": {
        const font = doc.fonts?.find((entry) => entry.sha256 === op.sha256);
        if (!font) return commandError("VALIDATION", `The project has no font ${op.sha256}`, { field: "sha256" });
        if (op.kind === "SetProjectFontLicense") {
          if (typeof op.license !== "string") return commandError("VALIDATION", "The licence must be a text", { field: "license" });
          const next = (doc.fonts ?? []).map((entry) =>
            entry === font ? { ...entry, license: op.license.trim() || LICENSE_NOT_STATED } : entry,
          );
          const error = projectFontsError(next);
          if (error) return commandError("VALIDATION", error, { field: "license" });
          doc.fonts = next;
        } else {
          const uses = fontUses(doc, op.sha256);
          if (uses.layers.length > 0 || uses.styles.length > 0) {
            const names = [...uses.layers, ...uses.styles].map((entry) => entry.name).join(", ");
            return commandError("FONT_IN_USE", `"${font.family}" is used by: ${names}`, uses);
          }
          const next = doc.fonts!.filter((entry) => entry !== font);
          if (next.length > 0) doc.fonts = next;
          else delete doc.fonts;
        }
        changedIds.push({ value: "fonts" });
        return null;
      }
      case "CreateNode": {
        if (idExistsInDocument(doc, op.node.id) || batchDeleted.has(op.node.id.value)) {
          return commandError(
            "VALIDATION",
            `Duplicate or deleted node id ${op.node.id.value}`,
            { id: op.node.id.value }
          );
        }
        const newNode = deepClone(op.node);
        dropAbsentTextValues(newNode);
        if (newNode.layout) newNode.layout = storedGridLayout(newNode.layout, 0);
        if (newNode.shape !== undefined) storeShape(newNode, newNode.shape);
        if (newNode.parent_id !== null) {
          const loc = findNodeContainer(doc, newNode.parent_id);
          if (!loc) {
            return commandError(
              "NODE_NOT_FOUND",
              `Parent node ${newNode.parent_id.value} not found`,
              { id: newNode.parent_id.value }
            );
          }
          const lockErr = ensureUnlocked(doc, loc, newNode.parent_id);
          if (lockErr) return lockErr;

          getContainerNodes(doc, loc).push(newNode);
          const parent = findNodeInContainer(doc, loc, newNode.parent_id);
          if (parent && parent.kind === "instance") {
            // A copy of an instance already names its content.
            const comes = parent.children.some((c) => c.value === newNode.id.value);
            const existing = getContainerNodes(doc, loc).filter(
              (n) => n !== newNode && parent.children.some((c) => c.value === n.id.value)
            );
            const refused = placeInSlot(doc, parent, existing, newNode, newNode.slot, comes);
            if (refused) {
              return commandError("SLOT_VIOLATION", refused, {
                instanceId: parent.id.value,
                nodeId: newNode.id.value,
                ...slotRefusalDetails(doc, parent, existing, newNode, newNode.slot),
              });
            }
          } else {
            delete newNode.slot;
          }
          if (parent && !parent.children.some((c) => c.value === newNode.id.value)) {
            parent.children.push(deepClone(newNode.id));
          }
        } else {
          if (doc.manifest.pages.length === 0) {
            return commandError("VALIDATION", "Document has no pages");
          }
          const pageIdx = op.page_id
            ? doc.manifest.pages.findIndex((p) => p.id.value === op.page_id!.value)
            : 0;
          if (pageIdx < 0) {
            return commandError("NODE_NOT_FOUND", `Page ${op.page_id!.value} not found`, {
              id: op.page_id!.value,
            });
          }
          const page = doc.manifest.pages[pageIdx]!;
          delete newNode.slot;
          page.nodes.push(newNode);
          if (!page.ordered_root_ids.some((r) => r.value === newNode.id.value)) {
            page.ordered_root_ids.push(deepClone(newNode.id));
          }
        }
        changedIds.push(deepClone(newNode.id));
        return null;
      }
      case "CreateStyle": {
        if (idExistsInDocument(doc, op.style.id)) return commandError("VALIDATION", `Duplicate style id ${op.style.id.value}`, { id: op.style.id.value });
        doc.styles = [...(doc.styles ?? []), deepClone(op.style)];
        changedIds.push(deepClone(op.style.id));
        return null;
      }
      case "MoveStyle": {
        const styles = [...(doc.styles ?? [])];
        const from = styles.findIndex((item) => item.id.value === op.id.value);
        if (from < 0) return commandError("VALIDATION", `Style ${op.id.value} not found`, { id: op.id.value });
        if (!Number.isInteger(op.index) || op.index < 0 || op.index >= styles.length) {
          return commandError("VALIDATION", `Invalid style index ${op.index}`, { id: op.id.value, index: op.index });
        }
        if (from !== op.index) {
          const [moved] = styles.splice(from, 1);
          styles.splice(op.index, 0, moved!);
        }
        doc.styles = styles;
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "UpdateStyle":
      case "DeleteStyle": {
        const styles = [...(doc.styles ?? [])];
        const index = styles.findIndex((item) => item.id.value === op.id.value);
        if (index < 0) return commandError("VALIDATION", `Style ${op.id.value} not found`, { id: op.id.value });
        if (op.kind === "UpdateStyle") {
          const next: Record<string, unknown> = { ...styles[index]! };
          for (const [key, value] of Object.entries(deepClone(op.patch))) {
            if (value === null) delete next[key];
            else if (value !== undefined) next[key] = value;
          }
          styles[index] = next as unknown as SavedStyle;
        } else {
          const published = releaseUsing(doc, (node) => node.style === op.id.value || node.effect_style === op.id.value);
          if (published) {
            return commandError("STYLE_IN_USE", `Style '${styles[index]!.name}' is used by the published release ${published.version}`, {
              id: op.id.value,
              release: published.version,
              layers: published.nodes.map((node) => node.name),
              node_ids: published.nodes.map((node) => node.id.value),
            });
          }
          const layers = stylePlaces(doc, op.id.value);
          if (layers.length > 0 && op.detach !== true) {
            return commandError("STYLE_IN_USE", `Style '${styles[index]!.name}' is still used by: ${shownPlaces(layers.map((node) => node.name))}`, {
              id: op.id.value,
              layers: layers.map((node) => node.name),
              node_ids: layers.map((node) => node.id.value),
            });
          }
          const lets: { component: Component; key: string }[] = [];
          const detached = new Set<Node>();
          for (const node of layers) {
            const fields = (["style", "effect_style"] as const).filter((field) => node[field] === op.id.value);
            applyNodePatchFields(node, detachedStylePatch(doc, node, fields));
            const main = node.kind === "instance" ? doc.components.find((item) => item.id.value === node.component_ref?.value)?.root_node_id.value : undefined;
            for (const field of main === undefined ? [] : fields) {
              lets.push(...detachInstanceStyleValue(doc, node, `${main}.${field}`, styles[index]!, true));
              detached.add(node);
            }
            // An instance's own look names the style in a value: the value is replaced by the
            // covered values of the style, so the layer keeps how it looks.
            for (const [key, value] of Object.entries(node.overrides)) {
              const property = overrideProperty(key);
              if ((property === "style" || property === "effect_style") && value === op.id.value) {
                lets.push(...detachInstanceStyleValue(doc, node, key, styles[index]!));
                detached.add(node);
              }
            }
          }
          // The component lets copies change what the style gave them, unless that would wake a value another copy
          // holds under the same key and that nothing reads today.
          const holders = [...doc.manifest.pages, ...doc.components].flatMap((holder) => holder.nodes);
          for (const { component, key } of lets) {
            if (component.overrides_whitelist.includes(key)) continue;
            if (holders.some((node) => !detached.has(node) && node.component_ref?.value === component.id.value && key in node.overrides)) continue;
            component.overrides_whitelist.push(key);
            changedIds.push(deepClone(component.id));
          }
          styles.splice(index, 1);
        }
        if (styles.length > 0) doc.styles = styles;
        else delete doc.styles;
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetPageModes": {
        const page = doc.manifest.pages.find((item) => item.id.value === op.id.value);
        if (!page) return commandError("NODE_NOT_FOUND", `Page ${op.id.value} not found`, { id: op.id.value });
        if (op.modes && Object.keys(op.modes).length > 0) page.modes = { ...op.modes };
        else delete page.modes;
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "UpdateNode": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = isUnlockOnlyPatch(op.patch)
          ? ensureAncestorsUnlocked(doc, loc, op.id)
          : ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;

        const node = findNodeInContainer(doc, loc, op.id)!;
        const surface = node.surface;
        const sizeErr = ownSizeError({ own_size: op.patch.own_size, kind: node.kind }, `node ${op.id.value}`);
        if (sizeErr) return commandError("VALIDATION", sizeErr, { id: op.id.value });
        const stackErr = stackOrderError(op.patch.stack_order, `node ${op.id.value}`);
        if (stackErr) return commandError("VALIDATION", stackErr, { id: op.id.value });
        const owned = node.own_size;
        const layoutBefore = node.layout;
        const before = { ...node };
        applyNodePatchFields(node, op.patch);
        if (owned) followSizeAgain(doc, loc, node, owned, op.patch);
        holdPathBox(before, node);
        if (op.patch.layout !== undefined) node.layout = storedLayoutOf(getContainerNodes(doc, loc), node, node.layout, [layoutBefore]);
        if (op.patch.surface !== undefined) {
          const outside = itemScopeError(doc, node, surface);
          if (outside) return outside;
        }
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "FormatText":
      case "SetTextRuns": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.id)!;
        const next = op.kind === "FormatText" ? formattedRuns(doc, node, op) : replacedRuns(doc, node, op.runs);
        if (typeof next === "string") return commandError("VALIDATION", next, { id: op.id.value });
        if (next.length === 0) delete node.text!.runs;
        else node.text!.runs = next;
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SwapIcon":
      case "SetIconStyle": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.id)!;
        const issue = op.kind === "SwapIcon" ? swapIcon(node, op.drawing) : styleIcon(node, op.style ?? {});
        if (issue) return commandError("VALIDATION", issue, { id: op.id.value });
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "FormatList": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.id)!;
        const issue = applyFormatList(node, op);
        if (issue) return commandError("VALIDATION", issue, { id: op.id.value });
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "MoveNode": {
        if (op.index !== undefined && (!Number.isInteger(op.index) || op.index < 0)) {
          return commandError("VALIDATION", `Invalid move index ${op.index}`, { index: op.index });
        }
        const srcLoc = findNodeContainer(doc, op.id);
        if (!srcLoc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = ensureUnlocked(doc, srcLoc, op.id);
        if (lockErr) return lockErr;

        if (
          srcLoc.kind === "component" &&
          doc.components[srcLoc.index]!.root_node_id.value === op.id.value
        ) {
          return commandError(
            "VALIDATION",
            `Cannot move component root node ${op.id.value}`,
            { id: op.id.value }
          );
        }

        const oldParentId = findNodeInContainer(doc, srcLoc, op.id)?.parent_id ?? null;
        if (op.slot !== undefined) {
          const into = op.parent_id && findNodeContainer(doc, op.parent_id);
          const parent = into ? findNodeInContainer(doc, into, op.parent_id!) : undefined;
          if (parent?.kind !== "instance") {
            return commandError("VALIDATION", "`slot` says where in an instance a layer goes, and the target is not an instance", { id: op.id.value });
          }
        }

        if (op.parent_id !== null) {
          if (op.parent_id.value === op.id.value) {
            return commandError("VALIDATION", `Cannot move node ${op.id.value} into itself`, {
              id: op.id.value,
            });
          }
          const dstLoc = findNodeContainer(doc, op.parent_id);
          if (!dstLoc) {
            return commandError(
              "NODE_NOT_FOUND",
              `Target parent ${op.parent_id.value} not found`,
              { id: op.parent_id.value }
            );
          }
          const dstLockErr = ensureUnlocked(doc, dstLoc, op.parent_id);
          if (dstLockErr) return dstLockErr;

          const dstParentNode = findNodeInContainer(doc, dstLoc, op.parent_id);
          if (dstParentNode && dstParentNode.kind === "instance") {
            const ancestorChain = collectAncestorChain(doc, op.parent_id);
            const movedIndex = ancestorChain.findIndex((aid) => aid.value === op.id.value);
            if (movedIndex >= 0) {
              const chain = [op.id.value, ...ancestorChain.slice(0, movedIndex).map((aid) => aid.value)];
              return commandError(
                "SLOT_VIOLATION",
                `Cannot insert own ancestor ${op.id.value} into slot of instance ${op.parent_id.value}; chain: ${chain.join(" -> ")}`,
                { id: op.id.value, instanceId: op.parent_id.value, chain }
              );
            }
            const containerNodes = getContainerNodes(doc, dstLoc);
            const existing = containerNodes.filter(
              (n) =>
                n.id.value !== op.id.value &&
                dstParentNode.children.some((c) => c.value === n.id.value)
            );
            const movedNode = findNodeInContainer(doc, srcLoc, op.id);
            if (movedNode) {
              const within = oldParentId?.value === op.parent_id.value;
              // A layer that comes from elsewhere has no slot of this component yet.
              const asked = op.slot ?? (within ? movedNode.slot : undefined);
              const stays = within && (op.slot === undefined || sameSlotOf(doc, dstParentNode, movedNode, op.slot));
              // Reordering an older slot was checked like an insert, and still is.
              const refused = placeInSlot(doc, dstParentNode, existing, movedNode, asked, stays);
              if (refused) {
                return commandError("SLOT_VIOLATION", refused, {
                  instanceId: dstParentNode.id.value,
                  nodeId: op.id.value,
                  ...slotRefusalDetails(doc, dstParentNode, existing, movedNode, asked),
                });
              }
              if (!within && op.slot === undefined) delete movedNode.slot;
            }
          }

          if (srcLoc.kind === "page" && dstLoc.kind === "page" && srcLoc.index !== dstLoc.index) {
            if (isAncestorInContainer(doc, srcLoc, op.id, op.parent_id)) {
              return commandError("VALIDATION", `Move would create hierarchy cycle`, {
                id: op.id.value,
              });
            }
            detachFromParentOrRoots(doc, srcLoc, op.id, oldParentId);
            const subtreeIds = collectSubtreeIds(doc, srcLoc, op.id);
            const subtreeSet = new Set(subtreeIds.map((s) => s.value));
            const srcPage = doc.manifest.pages[srcLoc.index]!;
            const dstPage = doc.manifest.pages[dstLoc.index]!;
            const movedNodes: Node[] = [];
            const remaining: Node[] = [];
            for (const n of srcPage.nodes) {
              if (subtreeSet.has(n.id.value)) {
                movedNodes.push(n);
              } else {
                remaining.push(n);
              }
            }
            srcPage.nodes = remaining;
            if (srcPage.sections) {
              for (const sec of srcPage.sections) {
                sec.frame_ids = sec.frame_ids.filter((id) => !subtreeSet.has(id.value));
              }
            }
            dstPage.nodes.push(...movedNodes);
            const movedNode = findNodeInContainer(doc, dstLoc, op.id);
            if (movedNode) movedNode.parent_id = deepClone(op.parent_id);
            insertChildAt(doc, dstLoc, op.parent_id, deepClone(op.id), op.index);
          } else if (srcLoc.kind === dstLoc.kind && srcLoc.index === dstLoc.index) {
            if (isAncestorInContainer(doc, dstLoc, op.id, op.parent_id)) {
              return commandError("VALIDATION", `Move would create hierarchy cycle`, {
                id: op.id.value,
              });
            }
            detachFromParentOrRoots(doc, srcLoc, op.id, oldParentId);
            const node = findNodeInContainer(doc, srcLoc, op.id);
            if (node) node.parent_id = deepClone(op.parent_id);
            insertChildAt(doc, dstLoc, op.parent_id, deepClone(op.id), op.index);
          } else {
            return commandError(
              "VALIDATION",
              `Cannot move node ${op.id.value} across page/component boundary`,
              { id: op.id.value }
            );
          }
        } else {
          if (srcLoc.kind === "component") {
            return commandError(
              "VALIDATION",
              `Cannot move component node ${op.id.value} to page roots`,
              { id: op.id.value }
            );
          }
          detachFromParentOrRoots(doc, srcLoc, op.id, oldParentId);
          const node = findNodeInContainer(doc, srcLoc, op.id);
          if (node) node.parent_id = null;
          const page = doc.manifest.pages[srcLoc.index]!;
          const pos =
            op.index === undefined
              ? page.ordered_root_ids.length
              : Math.min(op.index, page.ordered_root_ids.length);
          page.ordered_root_ids.splice(pos, 0, deepClone(op.id));
        }

        // A layer that leaves an instance leaves its slot.
        const placed = findNodeContainer(doc, op.id);
        const node = placed && findNodeInContainer(doc, placed, op.id);
        if (node?.slot !== undefined && (!node.parent_id || findNodeInContainer(doc, placed!, node.parent_id)?.kind !== "instance")) delete node.slot;

        changedIds.push(deepClone(op.id));
        return null;
      }
      case "DeleteNode": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        if (
          loc.kind === "component" &&
          doc.components[loc.index]!.root_node_id.value === op.id.value
        ) {
          return commandError(
            "VALIDATION",
            `Cannot delete component root node ${op.id.value}`,
            { id: op.id.value }
          );
        }
        const lockErr = ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;

        return removeSubtree(doc, loc, op.id, changedIds, batchDeleted, batchUnlinked);
      }
      case "SetLayout": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.id)!;
        // `baseline` and `strokes_take_space` are kept when the layout kind changes; without effect,
        // `baseline` in a column or a grid.
        const next = deepClone(op.layout);
        if (next.kind !== "none" && next.kind !== node.layout.kind && node.layout.kind !== "none" && node.layout.strokes_take_space === true) next.strokes_take_space = true;
        if (next.kind !== "none" && next.baseline === undefined && node.layout.kind !== "none" && node.layout.baseline === true) next.baseline = true;
        node.layout = DocumentStore.storedLayout(storedLayoutOf(getContainerNodes(doc, loc), node, next, [node.layout]));
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetPlacement": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.id)!;
        const before = { ...node };
        const placement = normalizedPlacement(op.placement);
        if (placement) {
          node.placement = placement;
        } else {
          delete node.placement;
        }
        node.size_mode = sizeModesForPlacement(placement ?? null, node.size_mode);
        if (op.position) {
          node.geometry = { ...node.geometry, x: op.position.x, y: op.position.y };
        }
        holdPathBox(before, node);
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetGridSpan": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;
        const spanErr = gridSpanError(op, `node ${op.id.value}`);
        if (spanErr) return commandError("VALIDATION", spanErr, { id: op.id.value });
        const node = findNodeInContainer(doc, loc, op.id)!;
        const span = normalizedGridSpan(op.grid_span);
        if (span) {
          node.grid_span = span;
        } else {
          delete node.grid_span;
        }
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetGridCell": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;
        const cellErr = gridCellError(op, `node ${op.id.value}`);
        if (cellErr) return commandError("VALIDATION", cellErr, { id: op.id.value });
        const node = findNodeInContainer(doc, loc, op.id)!;
        const cell = normalizedGridCell(op.grid_cell);
        if (cell) {
          node.grid_cell = cell;
        } else {
          delete node.grid_cell;
        }
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetLayoutItem": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;
        const setErr = layoutItemSetError(op.set, `node ${op.id.value}.set`);
        if (setErr) return commandError("VALIDATION", setErr, { id: op.id.value });
        const node = findNodeInContainer(doc, loc, op.id)!;
        const sizeRelOnly = op.set.size_rel !== undefined && op.set.align_self === undefined && op.set.margin === undefined && op.set.keeps_space === undefined;
        if (node.kind === "instance" && !sizeRelOnly) {
          return commandError(
            "VALIDATION",
            `Layer ${op.id.value} is an instance, so its layout item settings come from its component; change the component layer instead.`,
            { id: op.id.value, layoutItem: "instance" },
          );
        }
        const parent = node.parent_id ? findNodeInContainer(doc, loc, node.parent_id) : undefined;
        if (sizeRelOnly && op.set.size_rel === null) {
          // Taking a percent away is always possible, also where a layer was moved to a place that gives none.
        } else if (sizeRelOnly) {
          if (!parent) {
            return commandError("VALIDATION", `Layer ${op.id.value} has no parent, so size_rel has nothing to take a percent of.`, { id: op.id.value, layoutItem: "no-parent" });
          }
          if (node.placement != null) {
            return commandError("VALIDATION", `Layer ${op.id.value} is anchored, so size_rel does not apply to it.`, { id: op.id.value, layoutItem: "anchored" });
          }
          const inFlow = parent.layout.kind === "row" || parent.layout.kind === "column" || parent.layout.kind === "wrap" || parent.layout.kind === "grid";
          if (!inFlow) {
            const hugAxes = (["width", "height"] as const).filter((axis) =>
              op.set.size_rel?.[axis] !== undefined && parent.size_mode[axis === "width" ? 0 : 1] === "hug",
            );
            if (hugAxes.length > 0) {
              return commandError("VALIDATION", `Layer ${op.id.value} sits outside auto layout and its parent hugs ${hugAxes.join(" and ")}, so size_rel has no definite size to take a percent of.`, { id: op.id.value, layoutItem: "hugging-parent" });
            }
          }
        } else if (
          !parent ||
          (parent.layout.kind !== "row" && parent.layout.kind !== "column" && parent.layout.kind !== "wrap" && parent.layout.kind !== "grid") ||
          node.placement != null
        ) {
          return commandError(
            "VALIDATION",
            `Layer ${op.id.value} is not an item of a row, column, wrapping or grid auto layout, so its layout item settings do not apply.`,
            { id: op.id.value, layoutItem: "not-an-item" },
          );
        }
        if (op.set.align_self !== undefined) {
          const alignSelf = normalizedAlignSelf(op.set.align_self);
          if (alignSelf) node.align_self = alignSelf;
          else delete node.align_self;
        }
        if (op.set.margin !== undefined) {
          const margin = normalizedMargin(op.set.margin);
          if (margin) node.margin = margin;
          else delete node.margin;
        }
        if (op.set.keeps_space !== undefined) {
          if (normalizedKeepsSpace(op.set.keeps_space)) node.keeps_space = true;
          else delete node.keeps_space;
        }
        if (op.set.size_rel !== undefined) {
          const sizeRel = normalizedSizeRel(op.set.size_rel);
          if (sizeRel) node.size_rel = sizeRel;
          else delete node.size_rel;
        }
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "DefineBreakpoint":
      case "UpdateBreakpoint": {
        const ranges = doc.manifest.breakpoints ?? [];
        const id = op.breakpoint?.id?.value;
        if (typeof id !== "string" || !isValidId(id)) {
          return commandError("VALIDATION", "A breakpoint needs a valid id");
        }
        const index = ranges.findIndex((r) => r.id.value === id);
        if (op.kind === "DefineBreakpoint") {
          if (index >= 0 || idExistsInDocument(doc, op.breakpoint.id)) {
            return commandError("VALIDATION", `Id ${id} already exists`, { id });
          }
          if (ranges.length >= MAX_BREAKPOINTS) {
            return commandError("VALIDATION", `A document holds at most ${MAX_BREAKPOINTS} breakpoints`, { id });
          }
        } else if (index < 0) {
          return commandError("VALIDATION", `Breakpoint ${id} not found`, { id });
        }
        const next = sortedBreakpoints([...ranges.filter((r) => r.id.value !== id), deepClone(op.breakpoint)]);
        const rangeErr = breakpointsError(next);
        if (rangeErr) return commandError("VALIDATION", rangeErr, { id });
        doc.manifest.breakpoints = next;
        changedIds.push(deepClone(doc.manifest.document_id));
        return null;
      }
      case "DeleteBreakpoint": {
        const ranges = doc.manifest.breakpoints ?? [];
        if (!ranges.some((r) => r.id.value === op.id.value)) {
          return commandError("VALIDATION", `Breakpoint ${op.id.value} not found`, { id: op.id.value });
        }
        const next = ranges.filter((r) => r.id.value !== op.id.value);
        if (next.length > 0) doc.manifest.breakpoints = next;
        else delete doc.manifest.breakpoints;
        const nodes = [...doc.manifest.pages.flatMap((p) => p.nodes), ...doc.components.flatMap((c) => c.nodes)];
        for (const node of nodes) {
          if (!node.width_overrides?.some((o) => o.range_ids.some((r) => r.value === op.id.value))) continue;
          const stripped = clearOverrideValues(node.width_overrides, [op.id]);
          if (stripped) node.width_overrides = stripped;
          else delete node.width_overrides;
          changedIds.push(deepClone(node.id));
        }
        changedIds.push(deepClone(doc.manifest.document_id));
        return null;
      }
      case "SetWidthOverride":
      case "ClearWidthOverride": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;
        if (!Array.isArray(op.range_ids) || op.range_ids.length === 0) {
          return commandError("VALIDATION", `${op.kind} needs at least one range`, { id: op.id.value });
        }
        const known = new Set((doc.manifest.breakpoints ?? []).map((r) => r.id.value));
        const missing = op.range_ids.find((r) => !known.has(r.value));
        if (missing) {
          return commandError("VALIDATION", `WIDTH_OVERRIDE_UNKNOWN_RANGE: no breakpoint ${missing.value}`, {
            id: op.id.value,
          });
        }
        const node = findNodeInContainer(doc, loc, op.id)!;
        let next;
        if (op.kind === "SetWidthOverride") {
          const setErr = widthOverrideSetError(op.set, `node ${op.id.value}.set`);
          if (setErr) return commandError("VALIDATION", setErr, { id: op.id.value });
          const set = deepClone(op.set);
          if (set.layout !== undefined) {
            const ids = new Set(op.range_ids.map((range) => range.value));
            const replaced = (node.width_overrides ?? []).filter((item) => item.range_ids.some((range) => ids.has(range.value))).map((item) => item.set.layout);
            set.layout = storedLayoutOf(getContainerNodes(doc, loc), node, set.layout, [node.layout, ...replaced]);
          }
          next = setOverrideValues(node.width_overrides, op.range_ids, set);
          // A size for one width range stretches the path there, and leaves it as it was elsewhere.
          const { size, size_mode, placement } = op.set;
          holdPathBox(node, node, size !== undefined || size_mode !== undefined || placement !== undefined);
        } else {
          next = clearOverrideValues(node.width_overrides, op.range_ids, op.properties);
        }
        if (next) node.width_overrides = next;
        else delete node.width_overrides;
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetStyle": {
        const loc = findNodeContainer(doc, op.id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.id.value} not found`, { id: op.id.value });
        }
        const lockErr = ensureUnlocked(doc, loc, op.id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.id)!;
        node.paint = deepClone(op.paint);
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "CreateToken": {
        if (idExistsInDocument(doc, op.token.id)) {
          return commandError("VALIDATION", `Duplicate token id ${op.token.id.value}`, {
            id: op.token.id.value,
          });
        }
        const nextToken = deepClone(op.token);
        doc.tokens.push(nextToken);
        changedIds.push(deepClone(nextToken.id));
        return null;
      }
      case "UpdateToken": {
        const token = doc.tokens.find((t) => t.id.value === op.id.value);
        if (!token) {
          return commandError("TOKEN_NOT_FOUND", `Token ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        const patch = deepClone(op.patch);
        if (patch.name !== undefined) token.name = patch.name;
        if (patch.value !== undefined) token.value = patch.value;
        if (patch.alias !== undefined) token.alias = patch.alias;
        if (patch.modes !== undefined) {
          if (
            patch.modes === null ||
            (patch.modes.light === undefined && patch.modes.dark === undefined)
          ) {
            delete token.modes;
          } else {
            token.modes = patch.modes;
          }
        }
        if (patch.tier !== undefined) {
          if (patch.tier === null) delete token.tier;
          else token.tier = patch.tier;
        }
        if (patch.mode_values !== undefined) {
          if (patch.mode_values && Object.keys(patch.mode_values).length > 0) token.mode_values = patch.mode_values;
          else delete token.mode_values;
        } else if (patch.collection !== undefined && token.mode_values && patch.collection?.value !== token.collection?.value) {
          const of = (id: Id | null | undefined) => doc.token_collections?.find((item) => item.id.value === id?.value);
          const moved = modeValuesIn(token, of(token.collection), of(patch.collection));
          if ("missing" in moved) {
            return commandError("VALIDATION", `Token '${token.name}' would lose its values of the modes ${moved.missing.join(", ")}; give its mode_values with the move`, { id: op.id.value, modes: moved.missing });
          }
          token.mode_values = moved.values;
        }
        if (patch.collection === null) delete token.collection;
        else if (patch.collection !== undefined) token.collection = patch.collection;
        if (patch.description === null) delete token.description;
        else if (patch.description !== undefined) token.description = patch.description;
        if (patch.scopes === null) delete token.scopes;
        else if (patch.scopes !== undefined) token.scopes = patch.scopes;
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "DeleteToken": {
        const index = doc.tokens.findIndex((t) => t.id.value === op.id.value);
        if (index < 0) {
          return commandError("TOKEN_NOT_FOUND", `Token ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        doc.tokens.splice(index, 1);
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "CreateTokenCollection": {
        if (idExistsInDocument(doc, op.collection.id)) {
          return commandError("VALIDATION", `Duplicate token collection id ${op.collection.id.value}`, { id: op.collection.id.value });
        }
        doc.token_collections = [...(doc.token_collections ?? []), deepClone(op.collection)];
        changedIds.push(deepClone(op.collection.id));
        return null;
      }
      case "UpdateTokenCollection":
      case "DeleteTokenCollection":
      case "MoveTokenCollection": {
        const collections = [...(doc.token_collections ?? [])];
        const index = collections.findIndex((item) => item.id.value === op.id.value);
        const missing = (id: Id) => commandError("TOKEN_NOT_FOUND", `Token collection ${id.value} not found`, { id: id.value });
        if (index < 0) return missing(op.id);
        const refuse = (used: ModesInUse) =>
          commandError("MODE_IN_USE", `Mode ${used.modes.map((name) => `'${name}'`).join(", ")} of '${collections[index]!.name}' is still named by: ${used.release ? `the published release ${used.release}` : shownPlaces(used.names)}`, {
            id: op.id.value,
            ...(used.release ? { release: used.release } : {}),
            modes: used.modes,
            layers: used.names,
            node_ids: used.ids,
          });
        if (op.kind === "UpdateTokenCollection") {
          const next = { ...collections[index]! };
          if (op.patch.name !== undefined) next.name = op.patch.name;
          if (op.patch.description === null) delete next.description;
          else if (op.patch.description !== undefined) next.description = op.patch.description;
          if (op.patch.modes !== undefined || op.patch.default_mode !== undefined) {
            const used = changeModes(doc, next, op.patch, op.detach === true);
            if (used) return refuse(used);
          }
          collections[index] = next;
        } else if (op.kind === "DeleteTokenCollection") {
          const gone = collections[index]!;
          const used = releaseModes(doc, gone, new Set((gone.modes ?? []).map((mode) => mode.id)), op.detach === true);
          if (used) return refuse(used);
          collections.splice(index, 1);
          for (const token of doc.tokens) {
            if (token.collection?.value !== op.id.value) continue;
            delete token.collection;
            delete token.mode_values;
          }
        } else {
          const [moved] = collections.splice(index, 1);
          const at = op.before ? collections.findIndex((item) => item.id.value === op.before!.value) : collections.length;
          if (at < 0) return missing(op.before!);
          collections.splice(at, 0, moved!);
        }
        if (collections.length > 0) doc.token_collections = collections;
        else delete doc.token_collections;
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "MoveTokens": {
        const byId = new Map(doc.tokens.map((token) => [token.id.value, token]));
        const ids = op.ids.map((id) => id.value);
        const unknown = [...ids, ...(op.before ? [op.before.value] : [])].find((id) => !byId.has(id));
        if (unknown !== undefined) return commandError("TOKEN_NOT_FOUND", `Token ${unknown} not found`, { id: unknown });
        const moving = new Set(ids);
        if (moving.size !== ids.length || (op.before && moving.has(op.before.value))) {
          return commandError("VALIDATION", "A token is moved once, and not before itself", {});
        }
        const rest = doc.tokens.filter((token) => !moving.has(token.id.value));
        const at = op.before ? rest.findIndex((token) => token.id.value === op.before!.value) : rest.length;
        rest.splice(at, 0, ...ids.map((id) => byId.get(id)!));
        doc.tokens = rest;
        changedIds.push(...op.ids.map((id) => deepClone(id)));
        return null;
      }
      case "SetSite": {
        if (typeof op.patch !== "object" || op.patch === null || Array.isArray(op.patch)) return commandError("VALIDATION", "SetSite.patch must be an object", { id: "site" });
        const patch = op.patch as Record<string, unknown>;
        const unknown = Object.keys(patch).find((key) => key !== "url" && key !== "icon" && key !== "hidden");
        if (unknown !== undefined) return commandError("VALIDATION", `manifest.site.${unknown} is not a key of a site record`, { id: "site" });
        if ("url" in patch && patch.url !== null && typeof patch.url !== "string") return commandError("VALIDATION", "manifest.site.url must be a non-empty string", { id: "site" });
        if ("icon" in patch && patch.icon !== null) {
          const err = siteShapeError({ icon: patch.icon }, "manifest.site");
          if (err) return commandError("VALIDATION", err, { id: "site" });
        }
        if ("hidden" in patch && patch.hidden !== true && patch.hidden !== null && patch.hidden !== false) return commandError("VALIDATION", "manifest.site.hidden is only true", { id: "site" });
        const merged: SiteSettings = { ...(doc.manifest.site ?? {}) };
        if ("url" in patch) { if (patch.url === null) delete merged.url; else merged.url = patch.url as string; }
        if ("icon" in patch) { if (patch.icon === null) delete merged.icon; else merged.icon = patch.icon as SiteSettings["icon"]; }
        if ("hidden" in patch) { if (patch.hidden === true) merged.hidden = true; else delete merged.hidden; }
        const err = siteShapeError(merged, "manifest.site");
        if (err) return commandError("VALIDATION", err, { id: "site" });
        const hadUrl = doc.manifest.site?.url !== undefined;
        const next = normalizeSite(merged);
        // The first address fixes every page's file name, so a later rename does not move a published page.
        // The paths that are set are taken first; the assigned set must pass the same checks SetPageWeb makes.
        const assigned = !hadUrl && next?.url !== undefined
          ? assignPagePaths(doc.manifest.pages.map((page) => ({ id: page.id.value, name: page.name, web: page.web })))
          : null;
        if (assigned) {
          const err = pagePathsError(assigned, doc.manifest.pages.map((page) => ({ id: page.id.value, name: page.name, web: page.web })));
          if (err) return commandError("VALIDATION", err, { id: "site" });
        }
        if (next) doc.manifest.site = next; else delete doc.manifest.site;
        if (assigned) {
          assigned.forEach((path, index) => {
            const page = doc.manifest.pages[index]!;
            page.web = normalizePageWeb({ ...(page.web ?? {}), path });
          });
        }
        changedIds.push({ value: "site" });
        return null;
      }
      case "SetPageWeb": {
        if (typeof op.patch !== "object" || op.patch === null || Array.isArray(op.patch)) return commandError("VALIDATION", "SetPageWeb.patch must be an object", { id: op.id.value });
        const patch = op.patch as Record<string, unknown>;
        const unknown = Object.keys(patch).find((key) => !['path', 'title', 'description', 'image', 'hidden'].includes(key));
        if (unknown !== undefined) return commandError("VALIDATION", `web.${unknown} is not a key of a page web record`, { id: op.id.value });
        const page = doc.manifest.pages.find((item) => item.id.value === op.id.value);
        if (!page) return commandError("NODE_NOT_FOUND", `Page ${op.id.value} not found`, { id: op.id.value });
        if ("path" in patch && patch.path !== null) {
          const err = webPathShapeError(patch.path, "web.path");
          if (err) return commandError("VALIDATION", err, { id: op.id.value });
          const path = patch.path as string;
          if (reservedWebPath(path)) return commandError("VALIDATION", `web.path '${path}' is a name the export writes itself`, { id: op.id.value });
          if (doc.manifest.pages[0]?.id.value === op.id.value && path.toLowerCase() !== "index") return commandError("VALIDATION", `web.path '${path}' is not 'index': the first page must use 'index'`, { id: op.id.value });
          if (path.toLowerCase() === "index" && doc.manifest.pages[0]?.id.value !== op.id.value) return commandError("VALIDATION", "web.path 'index' belongs to the first page", { id: op.id.value });
          const clash = doc.manifest.pages.find((item) => item.id.value !== op.id.value && item.web?.path?.toLowerCase() === path.toLowerCase());
          if (clash) return commandError("VALIDATION", `web.path '${path}' is already used by page ${clash.name}`, { id: op.id.value });
        }
        if ("image" in patch && patch.image !== null) {
          const err = pageWebShapeError({ image: patch.image }, "web");
          if (err) return commandError("VALIDATION", err, { id: op.id.value });
          const image = patch.image as PageWeb["image"];
          if (image && "node_id" in image) {
            const pageNodes = doc.manifest.pages.flatMap((item) => item.nodes);
            const frame = pageNodes.find((node) => node.id.value === image.node_id.value);
            if (!frame || frame.kind !== "frame") return commandError("VALIDATION", `web.image.node_id '${image.node_id.value}' is not a frame of this document`, { id: op.id.value });
            const byId = new Map(pageNodes.map((node) => [node.id.value, node]));
            let withheld = false;
            for (let node: typeof frame | undefined = frame; node && !withheld; node = node.parent_id ? byId.get(node.parent_id.value) : undefined) {
              withheld = node.semantic_role === "private" || node.semantic_role === "confidential";
            }
            if (withheld) return commandError("VALIDATION", "web.image.node_id is withheld", { id: op.id.value });
          }
        }
        if ("hidden" in patch && patch.hidden !== true && patch.hidden !== null && patch.hidden !== false) return commandError("VALIDATION", "web.hidden is only true", { id: op.id.value });
        const merged: PageWeb = { ...(page.web ?? {}) };
        for (const key of ["path", "title", "description", "image"] as const) {
          if (key in patch) { if (patch[key] === null) delete merged[key]; else (merged as Record<string, unknown>)[key] = patch[key]; }
        }
        if ("hidden" in patch) { if (patch.hidden === true) merged.hidden = true; else delete merged.hidden; }
        const err = pageWebShapeError(merged, "web");
        if (err) return commandError("VALIDATION", err, { id: op.id.value });
        const next = normalizePageWeb(merged);
        if (next) page.web = next; else delete page.web;
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "PutSiteFile": {
        const pathErr = siteFilePathError(op.path, "manifest.site.files.path");
        if (pathErr) return commandError("VALIDATION", pathErr, { id: "site" });
        const pageSlugs = assignPagePaths(doc.manifest.pages.map((page) => ({ id: page.id.value, name: page.name, web: page.web })));
        const lower = op.path.toLowerCase();
        const first = lower.split("/")[0]!;
        const pageClashIndex = pageSlugs.findIndex((slug) => first === `${slug.toLowerCase()}.html` || first === `${slug.toLowerCase()}.css`);
        if (pageClashIndex >= 0) {
          const page = doc.manifest.pages[pageClashIndex]!;
          return commandError("VALIDATION", `manifest.site.files path '${op.path}' is used by page ${page.name}`, { id: "site" });
        }
        const textErr = siteFileTextError(op.text, "manifest.site.files.text");
        if (textErr) return commandError("VALIDATION", textErr, { id: "site" });
        const cleanText = withoutLeadingBom(op.text);
        const existing = doc.manifest.site?.files ?? [];
        const nextFiles = existing.filter((file) => file.path.toLowerCase() !== lower);
        nextFiles.push({ path: op.path, text: cleanText });
        if (nextFiles.length > MAX_SITE_FILES) {
          return commandError("VALIDATION", `manifest.site.files can have at most ${MAX_SITE_FILES} files`, { id: "site" });
        }
        const folderErr = siteFileFolderError(nextFiles.map((file) => file.path), "manifest.site.files");
        if (folderErr) return commandError("VALIDATION", folderErr, { id: "site" });
        const totalBytes = nextFiles.reduce((sum, file) => sum + siteFileByteLength(file.text), 0);
        if (totalBytes > MAX_SITE_FILES_TOTAL_BYTES) {
          return commandError("VALIDATION", `manifest.site.files can have at most ${MAX_SITE_FILES_TOTAL_BYTES} bytes in total`, { id: "site" });
        }
        const next = normalizeSite({ ...(doc.manifest.site ?? {}), files: normalizeSiteFiles(nextFiles) });
        if (next) doc.manifest.site = next;
        else delete doc.manifest.site;
        changedIds.push({ value: "site" });
        return null;
      }
      case "DeleteSiteFile": {
        if (typeof op.path !== "string" || op.path.length === 0) {
          return commandError("VALIDATION", "manifest.site.files.path must be a non-empty string", { id: "site" });
        }
        const existing = doc.manifest.site?.files ?? [];
        const lower = op.path.toLowerCase();
        const found = existing.some((file) => file.path.toLowerCase() === lower);
        if (!found) {
          return commandError("VALIDATION", `manifest.site.files '${op.path}' not found`, { id: "site" });
        }
        const remaining = existing.filter((file) => file.path.toLowerCase() !== lower);
        const { files: _old, ...restSite } = doc.manifest.site ?? {};
        const next = normalizeSite({ ...restSite, ...(remaining.length > 0 ? { files: remaining } : {}) });
        if (next) doc.manifest.site = next;
        else delete doc.manifest.site;
        changedIds.push({ value: "site" });
        return null;
      }
      case "SetLanguage": {
        const page = op.page_id ? doc.manifest.pages.find((item) => item.id.value === op.page_id!.value) : undefined;
        if (op.page_id && !page) {
          return commandError("NODE_NOT_FOUND", `Page ${op.page_id.value} not found`, { id: op.page_id.value });
        }
        const owner: { language?: string } = page ?? doc.manifest;
        if (op.language === null) delete owner.language;
        else owner.language = op.language;
        changedIds.push(deepClone(op.page_id ?? doc.manifest.document_id));
        return null;
      }
      case "SetArtworkTheme": {
        doc.manifest.artwork_theme = op.theme;
        changedIds.push(deepClone(doc.manifest.document_id));
        return null;
      }
      case "BindToken": {
        const loc = findNodeContainer(doc, op.node_id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.node_id.value} not found`, {
            id: op.node_id.value,
          });
        }
        const lockErr = ensureUnlocked(doc, loc, op.node_id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.node_id)!;
        if (op.token_id !== null) {
          const targetToken = doc.tokens.find((t) => t.id.value === op.token_id!.value);
          if (!targetToken) {
            return commandError("TOKEN_NOT_FOUND", `Token ${op.token_id.value} not found`, {
              id: op.token_id.value,
            });
          }
          if (!bindingAccepts(op.property, targetToken.kind.kind)) {
            return commandError(
              "VALIDATION",
              `Property '${op.property}' of layer '${node.name}' requires a ${bindingKindsText(op.property)}, got ${targetToken.kind.kind}`,
              {
                tokenId: op.token_id.value,
                property: op.property,
                tokenName: targetToken.name,
                expectedKinds: bindingKinds(op.property),
                actualKind: targetToken.kind.kind,
              }
            );
          }
          const scope = scopeOfBinding(op.property);
          const key = op.override_key?.trim();
          const held = key
            ? (node.overrides[key] as { token_id?: unknown } | undefined)?.token_id
            : node.token_bindings?.[op.property]?.value;
          // A new use outside the scope is refused; the one a layer already has may be set again.
          if (held !== op.token_id.value && !scopeAllows(targetToken, scope)) {
            return commandError(
              "TOKEN_OUT_OF_SCOPE",
              `Token '${targetToken.name}' is for ${targetToken.scopes!.join(", ")} only, not for ${scope} of layer '${node.name}'`,
              { tokenId: op.token_id.value, tokenName: targetToken.name, property: op.property, scope, allowed: targetToken.scopes }
            );
          }
          // An instance takes the text values of its component; the override check below looks at the layer.
          if (TEXT_BINDING_PROPERTIES.includes(op.property) && node.kind !== "text" && node.kind !== "instance") {
            return commandError(
              "VALIDATION",
              `Property '${op.property}' is for text layers; layer '${node.name}' is not one`,
              { tokenId: op.token_id.value, property: op.property }
            );
          }
        }
        if (op.override_key && op.override_key.trim().length > 0) {
          const key = op.override_key.trim();
          if (node.kind === "instance" && op.token_id !== null) {
            if (!node.component_ref) {
              return commandError(
                "MISSING_SOURCE",
                `Instance ${op.node_id.value} has no component_ref source`,
                { id: op.node_id.value }
              );
            }
            const comp = doc.components.find((c) => c.id.value === node.component_ref!.value);
            if (!comp) {
              return commandError(
                "MISSING_SOURCE",
                `Component ${node.component_ref.value} not found`,
                { id: node.component_ref.value }
              );
            }
            const check = validateOverrideEntry(
              comp,
              key,
              { token_id: op.token_id.value },
              doc.tokens,
              doc.components,
              node.overrides
            );
            if (!check.ok) {
              return commandError("INVALID_OVERRIDE", check.error, {
                instanceId: op.node_id.value,
                key,
              });
            }
          }
          if (op.token_id === null) {
            delete node.overrides[key];
          } else {
            node.overrides[key] = { token_id: op.token_id.value };
          }
        } else {
          const bindings: TokenBindings = { ...(node.token_bindings ?? {}) };
          if (op.token_id === null) {
            delete bindings[op.property];
          } else {
            bindings[op.property] = deepClone(op.token_id);
          }
          if (!Object.values(bindings).some(Boolean)) {
            delete node.token_bindings;
          } else {
            node.token_bindings = bindings;
          }
        }
        // The factor belongs to the token; a layer without one has its own color, alpha and all.
        if (op.property === "fill" && !boundTokenId(node, "fill")) delete node.fill_color_opacity;
        changedIds.push(deepClone(op.node_id));
        return null;
      }
      case "BindItemToken": {
        const loc = findNodeContainer(doc, op.node_id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.node_id.value} not found`, { id: op.node_id.value });
        }
        const lockErr = ensureUnlocked(doc, loc, op.node_id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.node_id)!;
        if (op.token_id !== null) {
          const token = doc.tokens.find((t) => t.id.value === op.token_id!.value);
          if (!token) {
            return commandError("TOKEN_NOT_FOUND", `Token ${op.token_id.value} not found`, { id: op.token_id.value });
          }
          const fits = op.property === "width" ? bindingAccepts("width", token.kind.kind) : token.kind.kind === "color";
          if (!fits) {
            return commandError(
              "VALIDATION",
              `The ${op.property} of ${describeItem(op)} on layer '${node.name}' requires a ${op.property === "width" ? "number" : "color"} token, got ${token.kind.kind}`,
              { tokenId: op.token_id.value, tokenName: token.name, actualKind: token.kind.kind },
            );
          }
        }
        const surface = node.surface;
        const next = surface ? withItemToken(surface, op, op.property, op.token_id?.value ?? null) : null;
        if (!next) {
          const has = op.property === "width" && op.list !== "strokes" ? "has no width" : "is not there";
          return commandError("VALIDATION", `Layer '${node.name}': ${describeItem(op)} ${has}`, { id: op.node_id.value });
        }
        node.surface = next;
        const outside = itemScopeError(doc, node, surface);
        if (outside) return outside;
        changedIds.push(deepClone(op.node_id));
        return null;
      }
      case "CreateComponent": {
        if (idExistsInDocument(doc, op.component.id) || batchDeleted.has(op.component.id.value)) {
          return commandError("VALIDATION", `Duplicate component id ${op.component.id.value}`, {
            id: op.component.id.value,
          });
        }
        for (const n of op.component.nodes) {
          if (idExistsInDocument(doc, n.id) || batchDeleted.has(n.id.value)) {
            return commandError("VALIDATION", `Duplicate node id ${n.id.value}`, {
              id: n.id.value,
            });
          }
        }
        const made = deepClone(op.component);
        tidyWords(made);
        doc.components.push(made);
        // A new component draws the defaults of its properties, like a changed one. A definition that is
        // wrong writes nothing; the check of the whole document refuses it.
        if (!propertyDefinitionsIssue(made)) writeDefaults(made, { ...made, properties: [] }, doc.components);
        changedIds.push(deepClone(op.component.id));
        return null;
      }
      case "UpdateComponent": {
        const comp = doc.components.find((c) => c.id.value === op.id.value);
        if (!comp) {
          return commandError("COMPONENT_NOT_FOUND", `Component ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        const patch = deepClone(op.patch);
        // What the content of instances is judged against after the change.
        const before = patch.slots !== undefined || patch.nodes !== undefined ? deepClone(comp) : null;
        if (patch.name !== undefined) comp.name = patch.name;
        // A value of a wrong kind is written and then refused by the check of the whole document.
        if (patch.description !== undefined) comp.description = patch.description as string;
        if (patch.keywords !== undefined) comp.keywords = patch.keywords as string[];
        if (patch.description !== undefined || patch.keywords !== undefined) tidyWords(comp);
        if (patch.group !== undefined) {
          if (patch.group === null) {
            delete comp.group;
          } else {
            comp.group = patch.group;
          }
        }
        if (patch.overrides_whitelist !== undefined) {
          comp.overrides_whitelist = patch.overrides_whitelist;
        }
        if (patch.locked_overrides !== undefined) {
          if (patch.locked_overrides === null || patch.locked_overrides.length === 0) {
            delete comp.locked_overrides;
          } else {
            for (const key of patch.locked_overrides) {
              const parsed = parsePropertyPath(comp, key);
              if (!parsed.ok) return commandError("VALIDATION", `locked_overrides: ${parsed.error}`);
            }
            comp.locked_overrides = [...patch.locked_overrides];
          }
        }
        if (patch.update_by_hand !== undefined) {
          if (patch.update_by_hand === true) comp.update_by_hand = true;
          else delete comp.update_by_hand;
        }
        if (patch.variant_axes !== undefined) {
          if (patch.variant_axes === null) {
            delete comp.variant_axes;
          } else {
            comp.variant_axes = patch.variant_axes;
          }
        }
        if (patch.variants !== undefined) {
          if (patch.variants === null) {
            delete comp.variants;
          } else {
            comp.variants = patch.variants;
          }
        }
        if (patch.slots !== undefined) {
          if (patch.slots === null) {
            delete comp.slots;
          } else {
            comp.slots = patch.slots;
          }
        }
        if (patch.deprecation !== undefined) {
          if (patch.deprecation === null) {
            delete comp.deprecation;
          } else {
            comp.deprecation = deepClone(patch.deprecation);
          }
        }
        if (patch.nodes !== undefined) {
          const layersErr = replaceComponentLayers(doc, comp, patch.nodes, op.confirm === true, op.keep_content === true, changedIds, batchDeleted);
          if (layersErr) return layersErr;
        }
        if (patch.node_patches !== undefined) {
          for (const np of patch.node_patches) {
            const targetNode = comp.nodes.find((n) => n.id.value === np.id.value);
            if (!targetNode) {
              return commandError("NODE_NOT_FOUND", `Component node ${np.id.value} not found`, {
                id: np.id.value,
              });
            }
            const surface = targetNode.surface;
            const layoutBefore = targetNode.layout;
            const before = { ...targetNode };
            applyNodePatchFields(targetNode, np.patch);
            holdPathBox(before, targetNode);
            if (np.patch.layout !== undefined) targetNode.layout = storedLayoutOf(comp.nodes, targetNode, targetNode.layout, [layoutBefore]);
            if (np.patch.surface !== undefined) {
              const outside = itemScopeError(doc, targetNode, surface);
              if (outside) return outside;
            }
            changedIds.push(deepClone(np.id));
          }
        }
        if (patch.properties !== undefined || patch.nested_properties !== undefined || patch.renamed_choices != null) {
          const propertiesErr = replaceComponentProperties(doc, comp, patch, op.confirm === true, changedIds);
          if (propertiesErr) return propertiesErr;
        }
        if (before) {
          const slotsErr = settleSlots(doc, before, op.confirm === true, op.keep_content === true, changedIds, batchDeleted, batchUnlinked);
          if (slotsErr) return slotsErr;
        }
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "DeleteComponent": {
        const compIdx = doc.components.findIndex((c) => c.id.value === op.id.value);
        if (compIdx < 0) {
          return commandError("COMPONENT_NOT_FOUND", `Component ${op.id.value} not found`, {
            id: op.id.value,
          });
        }
        // A component another component names, or holds inside itself, is refused before anything moves:
        // deleting it would leave a property, a slot or a nested instance pointing at nothing.
        const targetName = doc.components[compIdx]!.name;
        for (const other of doc.components) {
          if (other.id.value === op.id.value) continue;
          for (const property of other.properties ?? []) {
            // A preferred component is only an ordering: deleting it takes it out of the list.
            if (typeof property.default === "string" && property.default === op.id.value) {
              return commandError("VALIDATION", `Component '${targetName}' is named by the property '${property.name}' of component '${other.name}'`, { id: op.id.value, place: `${other.name} · ${property.name}`, kind: "component-named", component: targetName });
            }
          }
          for (const slot of other.slots ?? []) {
            // A preferred component is only an ordering: deleting it takes it out of the list.
            if (slot.allowed_components?.some((item) => item.value === op.id.value)) {
              return commandError("VALIDATION", `Component '${targetName}' is named by the slot '${slot.name}' of component '${other.name}'`, { id: op.id.value, place: `${other.name} · ${slot.name}`, kind: "component-named", component: targetName });
            }
          }
        }
        // A value on an instance that names this component (an instance-swap property, or a nested
        // one) would point at nothing once it goes: pages, slot content, other components and
        // variant rules alike are scanned for it.
        const allComponents = componentsInUse(doc);
        const namesByValue = (values: Record<string, unknown>, ownerId: string, place: string) =>
          swapValues(ownerId, values, allComponents).some((swap) => swap.componentId === op.id.value)
            ? commandError("VALIDATION", `Component '${targetName}' is named by a value on ${place}`, { id: op.id.value, place, kind: "component-named", component: targetName })
            : null;
        for (const page of doc.manifest.pages) {
          for (const node of page.nodes) {
            if (node.kind !== "instance" || !node.component_ref) continue;
            const fault = namesByValue(node.overrides, node.component_ref.value, `'${node.name}' on page '${page.name}'`);
            if (fault) return fault;
          }
        }
        for (const other of doc.components) {
          for (const node of other.nodes) {
            if (node.kind !== "instance" || !node.component_ref) continue;
            const fault = namesByValue(node.overrides, node.component_ref.value, `'${node.name}' in component '${other.name}'`);
            if (fault) return fault;
          }
          for (const variant of other.variants ?? []) {
            // Variant rules use layer paths (`cta-mark.component`), not property names; a property
            // key of an instance property names one too.
            for (const [key, value] of Object.entries(variant.properties)) {
              const parsed = parsePropertyPath(other, key);
              const isSwap = (parsed.ok && parsed.propName === "component") || findComponentProperty(other, key)?.type === "instance";
              if (isSwap && value === op.id.value) {
                return commandError("VALIDATION", `Component '${targetName}' is named by a value in a variant of component '${other.name}'`, { id: op.id.value, place: other.name, kind: "component-named", component: targetName });
              }
            }
          }
        }
        // A variant of a set with confirm moves its nested instances to the nearest variant instead
        // (removeFromSet below), so only a non-set component is refused for being contained.
        const isSetMember = (doc.component_sets ?? []).some((set) => set.members.some((member) => member.component_id.value === op.id.value));
        if (!(isSetMember && op.confirm === true)) {
          for (const other of doc.components) {
            if (other.id.value === op.id.value) continue;
            if (other.nodes.some((node) => node.kind === "instance" && node.component_ref?.value === op.id.value)) {
              return commandError("VALIDATION", `Component '${targetName}' is used inside component '${other.name}'`, { id: op.id.value, place: other.name, kind: "component-inside", component: targetName });
            }
          }
        }
        if (op.detach_instances) {
          const instanceIds: Id[] = [];
          for (const page of doc.manifest.pages) {
            for (const n of page.nodes) {
              if (n.kind === "instance" && n.component_ref?.value === op.id.value) {
                instanceIds.push(deepClone(n.id));
              }
            }
          }
          for (const instId of instanceIds) {
            const detErr = detachInstanceInDoc(doc, instId, changedIds, batchDeleted);
            if (detErr) return detErr;
          }
        }
        const variantErr = removeFromSet(doc, op, changedIds);
        if (variantErr) return variantErr;
        const [removed] = doc.components.splice(compIdx, 1);
        for (const n of removed!.nodes) {
          batchDeleted.add(n.id.value);
        }
        for (const property of doc.components.flatMap((c) => c.properties ?? [])) {
          if (property.preferred) property.preferred = property.preferred.filter((id) => id !== op.id.value);
        }
        for (const slot of doc.components.flatMap((c) => c.slots ?? [])) {
          if (slot.preferred) slot.preferred = slot.preferred.filter((id) => id.value !== op.id.value);
        }
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "CreateComponentSet": {
        const id = op.set?.id;
        if (id && (idExistsInDocument(doc, id) || batchDeleted.has(id.value))) {
          return commandError("VALIDATION", `Duplicate or deleted set id ${id.value}`, { id: id.value });
        }
        const sets = [...(doc.component_sets ?? []), deepClone(op.set)];
        const issue = componentSetsIssue(sets, doc.components);
        if (issue) return commandError("VALIDATION", issue);
        doc.component_sets = sets;
        changedIds.push(deepClone(op.set.id));
        return null;
      }
      case "UpdateComponentSet":
      case "DeleteComponentSet": {
        const before = doc.component_sets ?? [];
        const index = before.findIndex((set) => set.id.value === op.id.value);
        if (index < 0) return commandError("COMPONENT_NOT_FOUND", `Set ${op.id.value} not found`, { id: op.id.value });
        const sets = [...before];
        if (op.kind === "DeleteComponentSet") sets.splice(index, 1);
        else {
          const next = { ...sets[index]! };
          if (op.patch.name !== undefined) next.name = op.patch.name;
          const widthAxis =
            op.patch.width_axis !== undefined
              ? (op.patch.width_axis ?? undefined)
              : op.patch.axes !== undefined
                ? carryWidthAxis(sets[index]!, op.patch.axes, op.patch.members)
                : next.width_axis;
          if (widthAxis === undefined) delete next.width_axis;
          else next.width_axis = widthAxis;
          if (op.patch.axes !== undefined)
            next.axes = carryAxisStates(sets[index]!.axes, deepClone(op.patch.axes), sets[index]!.members, op.patch.members !== undefined ? deepClone(op.patch.members) : undefined);
          if (op.patch.members !== undefined) next.members = deepClone(op.patch.members);
          sets[index] = next;
        }
        const issue = componentSetsIssue(sets, doc.components);
        if (issue) return commandError("VALIDATION", issue, { id: op.id.value });
        const drops = orphanedResting(doc, { sets: before, components: doc.components }, { sets, components: doc.components });
        if (drops.length > 0 && op.confirm !== true) {
          return commandError("VALIDATION", `This loses ${restingText(drops)}; confirm to go on`, {
            id: op.id.value,
            instance_ids: drops.map((drop) => drop.node.id.value),
          });
        }
        dropResting(drops);
        changedIds.push(...drops.map((drop) => deepClone(drop.node.id)));
        if (sets.length > 0) doc.component_sets = sets;
        else delete doc.component_sets;
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "CreateInstance": {
        if (idExistsInDocument(doc, op.id) || batchDeleted.has(op.id.value)) {
          return commandError("VALIDATION", `Duplicate or deleted node id ${op.id.value}`, {
            id: op.id.value,
          });
        }
        const components = componentsInUse(doc);
        const component = components.find((c) => c.id.value === op.component_id.value);
        if (!component) {
          return commandError(
            "COMPONENT_NOT_FOUND",
            `Component ${op.component_id.value} not found`,
            { id: op.component_id.value }
          );
        }
        const rootTpl = component.nodes.find((n) => n.id.value === component.root_node_id.value);
        if (!rootTpl) {
          return commandError(
            "VALIDATION",
            `Component ${component.id.value} missing root template node ${component.root_node_id.value}`
          );
        }
        // A copy of an instance of a variant brings the choices and values kept for the other variants with it.
        const sets = setsForValues(doc);
        const siblings = siblingsOf(sets, component.id.value, components);
        const variantRes = validateVariantSelection(component, ownRuleChoices(component, siblings, op.variant ?? {}));
        if (!variantRes.ok) {
          return commandError("INVALID_VARIANT", variantRes.error, {
            componentId: component.id.value,
            instanceId: op.id.value,
          });
        }
        const effectiveOverrides = deepClone(op.overrides ?? {});
        for (const [k, v] of Object.entries(effectiveOverrides)) {
          const ovCheck = validateOverrideEntry(component, k, v, doc.tokens, components, effectiveOverrides, doc.styles);
          if (!ovCheck.ok && !isRestingValue({ tokens: doc.tokens, components }, sets, component, k, v, effectiveOverrides)) {
            return commandError("INVALID_OVERRIDE", ovCheck.error, {
              componentId: component.id.value,
              instanceId: op.id.value,
              key: k,
            });
          }
          const locked = overrideLockedError(doc, component, null, k, v);
          if (locked) return locked;
        }
        // As it is seen where it goes; a place that does not exist is refused below.
        const into = op.parent_id ? findNodeContainer(doc, op.parent_id) : null;
        const place = op.parent_id
          ? into && findNodeInContainer(doc, into, op.parent_id)
          : op.page_id ? doc.manifest.pages.find((page) => page.id.value === op.page_id!.value) : doc.manifest.pages[0];
        const seen = place ? seenInPlace(doc, rootTpl, place) : seenLayer(doc, rootTpl);
        const instNode: Node = {
          id: deepClone(op.id),
          kind: "instance",
          name: op.name ?? `${component.name} Instance`,
          parent_id: op.parent_id ? deepClone(op.parent_id) : null,
          children: [],
          visible: true,
          locked: false,
          geometry: deepClone(op.geometry ?? seen.geometry),
          layout: { kind: "none" },
          size_mode: [...rootTpl.size_mode] as [SizeMode, SizeMode],
          min: [...seen.min] as [number, number],
          max: [...seen.max] as [number, number],
          paint: { kind: "none" },
          asset_ref: null,
          component_ref: deepClone(op.component_id),
          overrides: effectiveOverrides,
          semantic_role: rootTpl.semantic_role,
          ...(op.slot === undefined ? {} : { slot: op.slot }),
          ...(Object.keys(variantRes.value).length > 0 || (siblings.length > 0 && Object.keys(op.variant ?? {}).length > 0)
            ? { variant: siblings.length > 0 ? { ...op.variant, ...variantRes.value } : variantRes.value }
            : {}),
        };
        if (op.parent_id !== undefined && op.parent_id !== null) {
          const loc = findNodeContainer(doc, op.parent_id);
          if (!loc) {
            return commandError(
              "NODE_NOT_FOUND",
              `Parent node ${op.parent_id.value} not found`,
              { id: op.parent_id.value }
            );
          }
          const lockErr = ensureUnlocked(doc, loc, op.parent_id);
          if (lockErr) return lockErr;
          getContainerNodes(doc, loc).push(instNode);
          const parent = findNodeInContainer(doc, loc, op.parent_id);
          if (parent && parent.kind === "instance") {
            const existing = getContainerNodes(doc, loc).filter(
              (n) => n !== instNode && parent.children.some((c) => c.value === n.id.value)
            );
            const refused = placeInSlot(doc, parent, existing, instNode, op.slot, parent.children.some((c) => c.value === op.id.value));
            if (refused) {
              return commandError("SLOT_VIOLATION", refused, {
                instanceId: parent.id.value,
                nodeId: op.id.value,
                ...slotRefusalDetails(doc, parent, existing, instNode, op.slot),
              });
            }
          } else if (op.slot !== undefined) {
            return commandError("VALIDATION", "`slot` says where in an instance a layer goes, and the target is not an instance", { id: op.id.value });
          }
          if (parent && !parent.children.some((c) => c.value === op.id.value)) {
            parent.children.push(deepClone(op.id));
          }
        } else {
          if (op.slot !== undefined) {
            return commandError("VALIDATION", "`slot` says where in an instance a layer goes, and the target is not an instance", { id: op.id.value });
          }
          if (doc.manifest.pages.length === 0) {
            return commandError("VALIDATION", "Document has no pages");
          }
          const pageIdx = op.page_id
            ? doc.manifest.pages.findIndex((p) => p.id.value === op.page_id!.value)
            : 0;
          if (pageIdx < 0) {
            return commandError("NODE_NOT_FOUND", `Page ${op.page_id!.value} not found`, {
              id: op.page_id!.value,
            });
          }
          const page = doc.manifest.pages[pageIdx]!;
          page.nodes.push(instNode);
          if (!page.ordered_root_ids.some((r) => r.value === op.id.value)) {
            page.ordered_root_ids.push(deepClone(op.id));
          }
        }
        changedIds.push(deepClone(op.id));
        return null;
      }
      case "SetOverride": {
        const loc = findNodeContainer(doc, op.instance_id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.instance_id.value} not found`, {
            id: op.instance_id.value,
          });
        }
        const lockErr = ensureUnlocked(doc, loc, op.instance_id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.instance_id)!;
        if (node.kind !== "instance") {
          return commandError(
            "INVALID_OVERRIDE",
            `Node ${op.instance_id.value} is not a component instance`
          );
        }
        if (!node.component_ref) {
          return commandError(
            "MISSING_SOURCE",
            `Instance ${op.instance_id.value} has no component_ref source`,
            { id: op.instance_id.value }
          );
        }
        const components = componentsInUse(doc);
        const comp = components.find((c) => c.id.value === node.component_ref!.value);
        if (!comp) {
          return commandError(
            "MISSING_SOURCE",
            `Component ${node.component_ref.value} not found`,
            { id: node.component_ref.value }
          );
        }
        const check = validateOverrideEntry(comp, op.key, op.value, doc.tokens, components, node.overrides, doc.styles);
        if (!check.ok) {
          return commandError("INVALID_OVERRIDE", check.error, {
            instanceId: op.instance_id.value,
            key: op.key,
          });
        }
        const locked = overrideLockedError(doc, comp, node.overrides, op.key, op.value);
        if (locked) return locked;
        // A text property takes a token as the words of a layer do, so only where the token may go.
        const taken = tokenValueId(op.value);
        if (taken !== null && taken !== tokenValueId(node.overrides[op.key]) && !op.key.includes("token_bindings.")) {
          const token = doc.tokens.find((t) => t.id.value === taken);
          if (token && token.kind.kind === "text" && !scopeAllows(token, "content")) {
            return commandError(
              "TOKEN_OUT_OF_SCOPE",
              `Token '${token.name}' is for ${token.scopes!.join(", ")} only, not for content of layer '${node.name}'`,
              { tokenId: taken, tokenName: token.name, property: "characters", scope: "content", allowed: token.scopes }
            );
          }
        }
        followingInner(doc, changedIds, () => {
          dropPropertyDirectValues(comp, components, node.overrides, op.key, op.value);
          if ((op.key.endsWith(".style") || op.key === "style" || op.key.endsWith(".effect_style") || op.key === "effect_style") && typeof op.value === "string") {
            // Setting a style drops the values of the layer it covers.
            const dot = op.key.lastIndexOf(".");
            const prefix = dot < 0 ? "" : op.key.slice(0, dot + 1);
            const covered = op.key.endsWith("style") && !op.key.endsWith("effect_style")
              ? ["surface.fills", "surface.strokes", "surface.shadows", "surface.blur", "surface.more_blur"]
              : ["surface.shadows", "surface.blur", "surface.more_blur"];
            for (const suffix of covered) delete node.overrides[`${prefix}${suffix}`];
          }
          node.overrides[op.key] = deepClone(op.value);
        });
        changedIds.push(deepClone(op.instance_id));
        return null;
      }
      case "ResetOverride": {
        const loc = findNodeContainer(doc, op.instance_id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.instance_id.value} not found`, {
            id: op.instance_id.value,
          });
        }
        const lockErr = ensureUnlocked(doc, loc, op.instance_id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.instance_id)!;
        if (node.kind !== "instance") {
          return commandError(
            "INVALID_OVERRIDE",
            `Node ${op.instance_id.value} is not a component instance`
          );
        }
        if (op.key !== undefined && op.key !== null) {
          const key = op.key;
          followingInner(doc, changedIds, () => {
            const components = componentsInUse(doc);
            const comp = components.find((c) => c.id.value === node.component_ref?.value);
            if (comp) dropPropertyDirectValues(comp, components, node.overrides, key);
            delete node.overrides[key];
          });
        } else {
          node.overrides = {};
        }
        changedIds.push(deepClone(op.instance_id));
        return null;
      }
      case "PushOverrides": {
        const loc = findNodeContainer(doc, op.instance_id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.instance_id.value} not found`, {
            id: op.instance_id.value,
          });
        }
        const lockErr = ensureUnlocked(doc, loc, op.instance_id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.instance_id)!;
        if (node.kind !== "instance") {
          return commandError("INVALID_OVERRIDE", `Node ${op.instance_id.value} is not a component instance`);
        }
        const component = doc.components.find((item) => item.id.value === node.component_ref?.value);
        if (!component) return commandError("COMPONENT_NOT_FOUND", `Component ${node.component_ref?.value} not found`);
        const wanted = op.keys ?? Object.keys(node.overrides);
        // In the order the values are drawn in: where two set one thing, the later key is the one seen.
        const present = [...new Set(wanted)].filter((key) => Object.prototype.hasOwnProperty.call(node.overrides, key)).sort();
        if (present.length === 0) {
          return commandError("VALIDATION", `Instance ${op.instance_id.value} has no values to push`, { push: "nothing-to-push" });
        }
        const targets: PushTarget[] = [];
        const keptKeys: string[] = [];
        for (const key of present) {
          const classified = classifyPushKey(doc, component, key, node.overrides);
          if (classified) targets.push(classified);
          else keptKeys.push(key);
        }
        // A pinned component refuses, inner ones included: every component a value would write into.
        const pinned = resolvePinnedLibrary(doc);
        if (pinned.pinned) {
          const pinnedIds = new Set(pinned.components.map((item) => item.id.value));
          const written = targets.find((target) => pinnedIds.has(target.component.id.value));
          if (written) {
            return commandError(
              "VALIDATION",
              `The project shows the published library version ${pinned.version}, so the component “${written.component.name}” would not change. Unpin that version in the library and try again.`,
              { push: "pinned", componentId: written.component.id.value }
            );
          }
        }
        // A source that waits with a change in the same field must be updated first.
        const waits = targets.find((target) => pushWaits(doc, target));
        if (waits) {
          return commandError(
            "VALIDATION",
            `The source of “${waits.component.name}” waits with a change in “${waits.finalKey}”. Update the component first, then push.`,
            { push: "source-waiting", componentId: waits.component.id.value, key: waits.finalKey }
          );
        }
        // A variant rule that covers the key stays the word on it.
        for (const target of targets) {
          if (target.component.variants?.some((variant) => pushTargetKeys(target).some((key) => Object.prototype.hasOwnProperty.call(variant.properties, key)))) {
            return commandError(
              "VALIDATION",
              `A variant rule of “${target.component.name}” covers “${target.finalKey}”, so it cannot be pushed.`,
              { push: "variant-rule", componentId: target.component.id.value, key: target.finalKey }
            );
          }
        }
        // Write into clones first, so a locked source refuses before anything changes.
        const { written, pushed, kept } = writePush(doc, targets);
        const pushedKeys = pushed.map(({ key }) => key);
        keptKeys.push(...kept.map(({ key }) => key));
        if (pushedKeys.length === 0) {
          return commandError("VALIDATION", `Nothing can be pushed from instance ${op.instance_id.value}: every value stayed on the instance.`, { push: "nothing-to-push", kept_keys: keptKeys });
        }
        for (const { before, after } of written) {
          const source = componentSource(doc, before);
          if (!source) continue;
          const layers = sourceLayers(before, source);
          for (const layer of after.nodes) {
            const old = before.nodes.find((item) => item.id.value === layer.id.value);
            if (!old || JSON.stringify(old) === JSON.stringify(layer)) continue;
            const sourceLayer = layers.get(layer.id.value);
            if (sourceLayer && pushSourceLocked(source.page, sourceLayer)) {
              return commandError("VALIDATION", `The source of “${before.name}” is locked, so its values cannot be pushed into it.`, { push: "locked-source", componentId: before.id.value });
            }
          }
        }
        const impact = pushImpact(doc, impactTargets(doc, pushed), op.instance_id, [component, ...written.map(({ before }) => before)]);
        if (impact.changes > 0 && !op.confirm) {
          return commandError(
            "PUSH_CONFIRM",
            `Pushing changes ${impact.changes} other instance${impact.changes === 1 ? "" : "s"}; ${impact.keepsOwn} keep their own value. Confirm to push.`,
            { changes: impact.changes, keeps_own: impact.keepsOwn, kept_keys: keptKeys }
          );
        }
        for (const { before, after } of written) {
          const at = doc.components.findIndex((item) => item.id.value === before.id.value);
          if (at >= 0) doc.components[at] = after;
          // Every field the values wrote goes into the source as well, whatever it is called.
          const fields = new Set<keyof Node>();
          for (const layerId of new Set(pushed.flatMap((target) => (target.component.id.value === before.id.value && target.layerId ? [target.layerId] : [])))) {
            const [old, now] = [before, after].map((item) => item.nodes.find((layer) => layer.id.value === layerId)!);
            for (const field of changedFields(old!, now!)) fields.add(field);
          }
          if (fields.size > 0) changedIds.push(...writeIntoSource(doc, before, after, [...fields]).map((id) => deepClone(id)));
        }
        for (const key of pushedKeys) delete node.overrides[key];
        changedIds.push(deepClone(op.instance_id));
        for (const { before } of written) changedIds.push(deepClone(before.id));
        return null;
      }
      case "SetInstanceVariant": {
        const loc = findNodeContainer(doc, op.instance_id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.instance_id.value} not found`, {
            id: op.instance_id.value,
          });
        }
        const lockErr = ensureUnlocked(doc, loc, op.instance_id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.instance_id)!;
        if (node.kind !== "instance") {
          return commandError(
            "INVALID_VARIANT",
            `Node ${op.instance_id.value} is not a component instance`
          );
        }
        if (!node.component_ref) {
          return commandError(
            "MISSING_SOURCE",
            `Instance ${op.instance_id.value} has no component_ref source`,
            { id: op.instance_id.value }
          );
        }
        const comp = componentsInUse(doc).find((c) => c.id.value === node.component_ref!.value);
        if (!comp) {
          return commandError(
            "MISSING_SOURCE",
            `Component ${node.component_ref.value} not found`,
            { id: node.component_ref.value }
          );
        }
        const place = setOfComponent(setsForInstance(doc, comp.id.value), comp.id.value);
        if (place) {
          let switchErr: CommandError | null = null;
          followingInner(doc, changedIds, () => void (switchErr = setVariantOfSet(doc, node, place.set, comp, op)));
          if (switchErr) return switchErr;
          // A choice by hand takes the variable off its axis; the others rest with the variant they are of.
          releaseVariantTokens(node, Object.keys(op.variant));
          changedIds.push(deepClone(op.instance_id));
          return null;
        }
        // With a variable on an axis the others count from what is seen, so that the choice can be checked.
        const seen = node.variant_tokens ? resolveInstance(doc, node).variant : node.variant;
        const merged = { ...(seen ?? {}), ...op.variant };
        const validated = validateVariantSelection(comp, merged);
        if (!validated.ok) {
          return commandError("INVALID_VARIANT", validated.error, {
            instanceId: op.instance_id.value,
            componentId: comp.id.value,
          });
        }
        if (Object.keys(validated.value).length === 0) {
          delete node.variant;
        } else {
          node.variant = validated.value;
        }
        releaseVariantTokens(node, Object.keys(op.variant));
        changedIds.push(deepClone(op.instance_id));
        return null;
      }
      case "DetachInstance": {
        return op.deep
          ? detachEverythingInDoc(doc, op.instance_id, changedIds, batchDeleted)
          : detachInstanceInDoc(doc, op.instance_id, changedIds, batchDeleted);
      }
      case "SwapInstance": {
        const loc = findNodeContainer(doc, op.instance_id);
        if (!loc) {
          return commandError("NODE_NOT_FOUND", `Node ${op.instance_id.value} not found`, {
            id: op.instance_id.value,
          });
        }
        const lockErr = ensureUnlocked(doc, loc, op.instance_id);
        if (lockErr) return lockErr;
        const node = findNodeInContainer(doc, loc, op.instance_id)!;
        if (node.kind !== "instance") {
          return commandError(
            "VALIDATION",
            `Node ${op.instance_id.value} is not a component instance`,
            { id: op.instance_id.value }
          );
        }
        const components = componentsInUse(doc);
        const target = components.find((c) => c.id.value === op.target_component_id.value);
        if (!target) {
          return commandError(
            "COMPONENT_NOT_FOUND",
            `Component ${op.target_component_id.value} not found`,
            { id: op.target_component_id.value }
          );
        }
        // Another variant of the same set is a change of variant: nothing is dropped.
        const own = setOfComponent(setsForInstance(doc, node.component_ref?.value ?? ""), node.component_ref?.value ?? "");
        if (own && own.set.members.some((member) => member.component_id.value === target.id.value)) {
          let switched: CommandError | null = null;
          followingInner(doc, changedIds, () => void (switched = moveToVariant(doc, node, own.set, target)));
          if (switched) return switched;
          changedIds.push(deepClone(op.instance_id));
          return null;
        }
        if (node.children.length > 0 && (target.slots ?? []).length === 0) {
          return commandError(
            "SLOT_VIOLATION",
            `Cannot swap instance ${op.instance_id.value} with slot content to component ${target.id.value}, which declares no slots`,
            { instanceId: op.instance_id.value, componentId: target.id.value, slot_problem: noSlotFor(target, slotContentOf(doc, node)) }
          );
        }
        const planned = planInstanceSwap({ ...doc, components }, node, op.target_component_id);
        if (!planned.ok) {
          return commandError("INVALID_SWAP", planned.error, {
            instanceId: op.instance_id.value,
            targetComponentId: op.target_component_id.value,
          });
        }
        const plan = planned.value;
        if (plan.requires_confirmation && op.confirm !== true) {
          return commandError(
            "INVALID_SWAP",
            `Swapping instance ${op.instance_id.value} to component ${target.id.value} drops incompatible state without confirmation: ${plan.mismatches
              .map((m) => `${m.field}: ${m.reason}`)
              .join("; ")}`,
            {
              instanceId: op.instance_id.value,
              targetComponentId: op.target_component_id.value,
              mismatches: plan.mismatches,
              dropped: plan.dropped,
              diff: plan.diff,
            }
          );
        }
        const carried = carryContent(doc, node, target);
        if (!carried.ok) {
          return commandError("SLOT_VIOLATION", `Cannot swap instance ${op.instance_id.value} to component ${target.id.value}: ${carried.error}`, {
            instanceId: op.instance_id.value,
            componentId: target.id.value,
            slot_problem: carried.problem,
          });
        }
        applySlotKeys(carried.keys);
        node.component_ref = { value: target.id.value };
        keepVariantTokens(node, target);
        node.overrides = deepClone(plan.result_overrides);
        if (Object.keys(plan.result_variant).length > 0) {
          node.variant = deepClone(plan.result_variant);
        } else {
          delete node.variant;
        }
        changedIds.push(deepClone(op.instance_id));
        return null;
      }
      case "PublishLibraryRelease": {
        const versionError = validateLibraryVersion(op.version);
        if (versionError) return commandError("VALIDATION", versionError, { version: op.version });
        // A layer as drawn may lack a field that the file writes as null. Hashed that way, the version
        // could not be made again from the journal and the project could no longer be saved.
        const stored = componentsAsStored(doc);
        if (!stored.ok) return commandError("VALIDATION", stored.error.message, stored.error.details);
        doc.components = stored.value;
        const snapshot = deepClone(stored.value);
        // A published library is shared: links to this project's pages and layers go.
        for (const component of snapshot) {
          withoutSiteLinksInComponent(component, (target) => !isSiteTarget(target));
        }
        const sets = doc.component_sets ?? [];
        const contentHash = libraryContentHash(snapshot, sets);
        const releases = doc.library?.releases ?? [];
        const existing = releases.find((release) => release.version === op.version);
        if (existing) {
          if (existing.content_hash !== contentHash) {
            return commandError(
              "LIBRARY_VERSION",
              `Release ${op.version} rejects a second content under the same version`,
              {
                version: op.version,
                existing_hash: existing.content_hash,
                rejected_hash: contentHash,
              }
            );
          }
          return commandError("LIBRARY_VERSION", `Release ${op.version} is already published`, {
            version: op.version,
            content_hash: contentHash,
          });
        }
        const release = createLibraryRelease(op.version, snapshot, releases[releases.length - 1] ?? null, sets, doc.animated_pictures ?? []);
        doc.library = { ...(doc.library ?? { releases: [] }), releases: [...releases, release] };
        changedIds.push({ value: "library" });
        return null;
      }
      case "PinLibraryRelease": {
        const releases = doc.library?.releases ?? [];
        if (op.version !== null && !releases.some((release) => release.version === op.version)) {
          return commandError("LIBRARY_VERSION", `Library release ${op.version} is not published`, {
            version: op.version,
          });
        }
        const nextLibrary = { ...(doc.library ?? { releases }), releases: doc.library?.releases ?? releases };
        if (op.version === null) {
          delete nextLibrary.pin;
        } else {
          nextLibrary.pin = op.version;
        }
        changedIds.push(...followingSlots(doc, () => void (doc.library = nextLibrary)));
        changedIds.push({ value: "library" });
        return null;
      }
      case "MigrateInstances": {
        for (const id of op.instance_ids) {
          const loc = findNodeContainer(doc, id);
          if (!loc) {
            return commandError("NODE_NOT_FOUND", `Node ${id.value} not found`, { id: id.value });
          }
          const lockErr = ensureUnlocked(doc, loc, id);
          if (lockErr) return lockErr;
        }
        const planned = planInstanceMigration(doc, {
          instance_ids: op.instance_ids,
          target_component_id: op.target_component_id,
          field_map: op.field_map,
        });
        if (!planned.ok) return commandError("VALIDATION", planned.error);
        const plan = planned.value;
        if (plan.blocked || op.confirm !== true) {
          const conflictText = plan.instances
            .flatMap((item) => item.conflicts.map((conflict) => `${item.instance_id} ${conflict.field}: ${conflict.reason}`))
            .join("; ");
          return commandError(
            "MIGRATION_BLOCKED",
            plan.blocked
              ? `Unresolved migration conflict blocks the batch: ${conflictText}`
              : `Migration of ${plan.instances.length} instances requires collective confirmation`,
            { plan }
          );
        }
        let refused: CommandError | null = null;
        followingInner(doc, changedIds, () => {
          for (const item of plan.instances) {
            const loc = findNodeContainer(doc, { value: item.instance_id })!;
            const node = findNodeInContainer(doc, loc, { value: item.instance_id })!;
            const set = sharedSet(doc, node.component_ref!.value, op.target_component_id.value);
            if (set) {
              // Another variant of the same set: the rules of a switch, after what the field map says.
              const to = componentsInUse(doc).find((component) => component.id.value === op.target_component_id.value)!;
              node.overrides = mapOverrides(node.overrides, op.field_map);
              refused ??= moveToVariant(doc, node, set, to);
              changedIds.push({ value: item.instance_id });
              continue;
            }
            const target = doc.components.find((component) => component.id.value === op.target_component_id.value);
            if (node.children.length > 0 && (target?.slots ?? []).length === 0) {
              refused ??= commandError(
                "SLOT_VIOLATION",
                `Cannot migrate instance ${item.instance_id} with slot content to component ${op.target_component_id.value}, which declares no slots`,
                { instanceId: item.instance_id, componentId: op.target_component_id.value, ...(target ? { slot_problem: noSlotFor(target, slotContentOf(doc, node)) } : {}) }
              );
              continue;
            }
            if (target) {
              const carried = carryContent(doc, node, target);
              if (!carried.ok) {
                refused ??= commandError("SLOT_VIOLATION", `Cannot migrate instance ${item.instance_id} to component ${op.target_component_id.value}: ${carried.error}`, {
                  instanceId: item.instance_id,
                  componentId: op.target_component_id.value,
                  slot_problem: carried.problem,
                });
                continue;
              }
              applySlotKeys(carried.keys);
            }
            node.component_ref = { value: op.target_component_id.value };
            if (target) keepVariantTokens(node, target);
            node.overrides = deepClone(item.result_overrides);
            if (Object.keys(item.result_variant).length > 0) node.variant = deepClone(item.result_variant);
            else delete node.variant;
            changedIds.push({ value: item.instance_id });
          }
        });
        return refused;
      }
      case "RecordCodeConsistency": {
        const compared = compareLibraryToCode(doc, op.code_contracts);
        if (!compared.ok) return commandError("VALIDATION", compared.error);
        const library = doc.library ?? { releases: [] };
        doc.library = {
          ...library,
          releases: library.releases,
          code_consistency: {
            verified: compared.value.verified,
            last_mapping: compared.value.mapping,
          },
        };
        changedIds.push({ value: "library" });
        return null;
      }
      default: {
        // A command from a newer build, or a misspelled one, changes nothing: it must not be answered as done.
        const unknown: never = op;
        return commandError("VALIDATION", `Unknown command '${String((unknown as { kind?: unknown }).kind)}'`);
      }
    }
  }
}

/** The layers an instance holds in its slots. */
function slotContentOf(doc: Document, node: Node): Node[] {
  const at = findNodeContainer(doc, node.id);
  return at ? node.children.flatMap((child) => findNodeInContainer(doc, at, child) ?? []) : [];
}

/** Where the content of an instance goes on another component. */
function carryContent(doc: Document, node: Node, target: Component): ReturnType<typeof carrySlotContent> {
  const from = node.component_ref && slotComponent(doc, node.component_ref.value);
  if (!from || node.children.length === 0) return { ok: true, keys: [] };
  return carrySlotContent(from, slotComponent(doc, target.id.value) ?? target, slotContentOf(doc, node));
}

function collectAncestorChain(doc: Document, startId: Id): Id[] {
  const chain: Id[] = [];
  const seen = new Set<string>();
  let current: Id | null = startId;
  while (current && !seen.has(current.value)) {
    seen.add(current.value);
    chain.push(deepClone(current));
    const loc = findNodeContainer(doc, current);
    if (!loc) break;
    const node = findNodeInContainer(doc, loc, current);
    current = node?.parent_id ?? null;
  }
  return chain;
}

/** Takes a layer and all layers in it away; refused when one of them is locked. */
function removeSubtree(doc: Document, loc: ContainerLoc, id: Id, changedIds: Id[], batchDeleted: Set<string>, batchUnlinked: BatchUnlinked): CommandError | null {
  const subtreeIds = collectSubtreeIds(doc, loc, id);
  for (const subId of subtreeIds) {
    const subNode = findNodeInContainer(doc, loc, subId);
    if (subNode?.locked) {
      return commandError("LOCKED", `Subtree node ${subId.value} is locked`, {
        id: subId.value,
      });
    }
  }

  const parentId = findNodeInContainer(doc, loc, id)?.parent_id ?? null;
  detachFromParentOrRoots(doc, loc, id, parentId);

  const subtreeSet = new Set(subtreeIds.map((s) => s.value));
  if (loc.kind === "page") {
    const targetPage = doc.manifest.pages[loc.index]!;
    targetPage.nodes = targetPage.nodes.filter(
      (n) => !subtreeSet.has(n.id.value)
    );
    if (targetPage.sections) {
      for (const sec of targetPage.sections) {
        sec.frame_ids = sec.frame_ids.filter((id) => !subtreeSet.has(id.value));
      }
    }
    unlinkRemoved(targetPage, subtreeSet, batchDeleted, batchUnlinked);
  } else {
    doc.components[loc.index]!.nodes = doc.components[loc.index]!.nodes.filter(
      (n) => !subtreeSet.has(n.id.value)
    );
  }

  for (const deletedId of subtreeIds) {
    batchDeleted.add(deletedId.value);
    changedIds.push(deepClone(deletedId));
  }
  return null;
}

/**
 * No link is left without an end: the ones that start at, open or change a removed layer go with it,
 * and so does a start screen. A later command of the same step that removes such a link finds it done.
 */
function unlinkRemoved(page: Page, removed: ReadonlySet<string>, batchDeleted: Set<string>, batchUnlinked: BatchUnlinked): void {
  const prototype = page.prototype;
  if (!prototype) return;
  const kept = prototype.links.filter((link) => {
    const lost = removed.has(link.source_node_id.value) || removed.has(link.target_frame_id.value) ||
      (link.variant_change !== undefined && removed.has(link.variant_change.instance_node_id.value));
    if (lost) {
      batchDeleted.add(link.id.value);
      noteUnlinked(batchUnlinked, page.id.value, link.id.value);
    }
    return !lost;
  });
  const startGone = prototype.start_frame_id !== undefined && removed.has(prototype.start_frame_id.value);
  if (!startGone && kept.length === prototype.links.length) return;
  prototype.links = kept;
  if (startGone) delete prototype.start_frame_id;
  normalizePagePrototype(page);
}

/** Whether a key is locked. `paint` and `<main layer>.paint` are one key, so a lock on one holds for both. */
function keyIsLocked(owner: Component, key: string): boolean {
  if (!owner.locked_overrides?.length) return false;
  if (owner.locked_overrides.includes(key)) return true;
  const parsed = parsePropertyPath(owner, key);
  return parsed.ok && lookKeySpellings(owner, parsed.targetNodeId.value, parsed.propName).some((same) => owner.locked_overrides!.includes(same));
}

/** Whether the component of an instance has locked a key the instance already holds: another value of it is refused. */
export function ownValueLocked(doc: Document, instance: Node, key: string): boolean {
  const component = componentsInUse(doc).find((item) => item.id.value === instance.component_ref?.value);
  return component !== undefined && overrideLockedError(doc, component, { ...instance.overrides, [key]: undefined }, key, instance.overrides[key]) !== null;
}

/** Whether `SetOverride` refuses a changed value of a key this instance already holds. */
export function ownValueRefused(doc: Document, instance: Node, key: string): boolean {
  const components = componentsInUse(doc);
  const component = components.find((item) => item.id.value === instance.component_ref?.value);
  return !component
    || !validateOverrideEntry(component, key, instance.overrides[key], doc.tokens, components, instance.overrides, doc.styles).ok
    || ownValueLocked(doc, instance, key);
}

/** A lock refuses a new value of its key; a value already there, and a property, still work.
 * A nested key is judged by the lock of the component the path ends at, on its final key.
 * `prior` is the values the instance already holds; null when the instance is new. */
function overrideLockedError(doc: Document, component: Component, prior: Record<string, unknown> | null, key: string, value: unknown): CommandError | null {
  let owner = component;
  let finalKey = key;
  if (key.includes("/")) {
    const nested = resolveNestedOverridePath(component, key, doc.components, prior ?? {});
    if (!nested.ok) return null;
    owner = nested.targetComponent;
    finalKey = nested.finalKey;
  }
  // A style writes the keys it covers, so a lock on one of those keys refuses the style too.
  const styleParsed = parsePropertyPath(owner, finalKey);
  if (styleParsed.ok && (styleParsed.propName === "style" || styleParsed.propName === "effect_style") && typeof value === "string") {
    const style = (doc.styles ?? []).find((item) => item.id.value === value && item.kind === (styleParsed.propName === "style" ? "appearance" : "effects"));
    if (style) {
      const covered: ReadonlyArray<readonly [keyof SavedStyle, string]> = styleParsed.propName === "style"
        ? [["fills", "surface.fills"], ["strokes", "surface.strokes"], ["shadows", "surface.shadows"], ["blur", "surface.blur"], ["more_blur", "surface.more_blur"]]
        : [["shadows", "surface.shadows"], ["blur", "surface.blur"], ["more_blur", "surface.more_blur"]];
      for (const [field, suffix] of covered) {
        if (style[field] === undefined) continue;
        const coveredKey = `${styleParsed.targetNodeId.value}.${suffix}`;
        if (keyIsLocked(owner, coveredKey) && !findComponentProperty(owner, coveredKey)) {
          return commandError("OVERRIDE_LOCKED", `Style '${key}' on layer '${styleParsed.targetNodeId.value}' of component '${owner.name}' writes the locked '${coveredKey}'`, {
            componentId: owner.id.value,
            layerId: styleParsed.targetNodeId.value,
            key: coveredKey,
          });
        }
      }
    }
  }
  if (!keyIsLocked(owner, finalKey)) return null;
  if (findComponentProperty(owner, finalKey)) return null;
  const current = prior?.[key];
  if (current !== undefined && canonicalJson(current) === canonicalJson(value)) return null;
  const parsed = parsePropertyPath(owner, finalKey);
  const layerId = parsed.ok ? parsed.targetNodeId.value : finalKey.split(".")[0]!;
  return commandError("OVERRIDE_LOCKED", `Override '${key}' on layer '${layerId}' of component '${owner.name}' is locked`, {
    componentId: owner.id.value,
    layerId,
    key,
  });
}

function followingInner(doc: Document, changedIds: Id[], change: () => void): void {
  const sets = setsForValues(doc);
  if (sets.length === 0) return change();
  const before = innerChoices(doc, sets, componentsInUse(doc));
  change();
  changedIds.push(...carryInnerValues(doc, sets, componentsInUse(doc), before).map((node) => deepClone(node.id)));
}

/** Makes a change that may put a layer inside an instance on another variant, and lets the values follow. */
/** Puts an instance on another variant of its set, keeping its values. */
function moveToVariant(doc: Document, node: Node, set: ComponentSet, to: Component): CommandError | null {
  if (node.component_ref?.value === to.id.value) return null;
  const switched = variantSwitch({ ...doc, components: componentsInUse(doc) }, node, set, to);
  if (!switched.ok) return commandError("SLOT_VIOLATION", switched.error, { instanceId: node.id.value, componentId: to.id.value, ...(switched.problem ? { slot_problem: switched.problem } : {}) });
  const from = componentsInUse(doc).find((item) => item.id.value === node.component_ref?.value);
  if (from && node.variant) {
    const choices = carriedChoices(from, to, node.variant);
    if (Object.keys(choices).length > 0) node.variant = choices;
    else delete node.variant;
  }
  for (const [layer, slot] of switched.value.slots) {
    const at = findNodeContainer(doc, layer.id);
    const own = at && findNodeInContainer(doc, at, layer.id);
    if (own) applySlotKeys([[own, slot]]);
  }
  node.component_ref = { value: to.id.value };
  node.overrides = deepClone(switched.value.overrides);
  Object.assign(node, switched.value.follow);
  return null;
}

/** `SetInstanceVariant` on a variant of a set: the axes of the set choose the component, the rest are rules of it. */
function setVariantOfSet(doc: Document, node: Node, set: ComponentSet, from: Component, op: OperationSetInstanceVariant): CommandError | null {
  const names = new Set(set.axes.map((axis) => axis.name));
  const rules = Object.fromEntries(Object.entries(op.variant).filter(([name]) => !names.has(name)));
  const invalid = (error: string, componentId: string) => commandError("INVALID_VARIANT", error, { instanceId: op.instance_id.value, componentId });
  const found = memberFor(set, from.id.value, op.variant);
  if (!found.ok) return invalid(found.error, from.id.value);
  const to = componentsInUse(doc).find((item) => item.id.value === found.member.component_id.value);
  if (!to) return commandError("MISSING_SOURCE", `Component ${found.member.component_id.value} not found`, { id: found.member.component_id.value });
  const checked = validateVariantSelection(to, rules);
  if (!checked.ok) return invalid(checked.error, to.id.value);
  const moved = moveToVariant(doc, node, set, to);
  if (moved) return moved;
  const choices = { ...(node.variant ?? {}), ...rules };
  if (Object.keys(choices).length > 0) node.variant = choices;
  else delete node.variant;
  return null;
}

/**
 * The part of `DeleteComponent` for a variant of a set: its instances move to the nearest variant, values that no
 * variant takes any more are dropped, and the set goes with its last variant.
 */
function removeFromSet(doc: Document, op: OperationDeleteComponent, changedIds: Id[]): CommandError | null {
  const before = doc.component_sets ?? [];
  const place = setOfComponent(before, op.id.value);
  if (!place) return null;
  const id = op.id.value;
  const members = place.set.members.filter((member) => member !== place.member);
  const sets = before.flatMap((set) => (set !== place.set ? [set] : members.length > 0 ? [{ ...set, members }] : []));
  const components = doc.components.filter((component) => component.id.value !== id);
  // The next default member may stand on a state value; the set must stay valid.
  const issue = componentSetsIssue(sets, components);
  if (issue) return commandError("VALIDATION", issue, { id });
  // A pinned release that has the component goes on drawing it.
  const published = componentsInUse({ ...doc, components }).some((component) => component.id.value === id);
  const users = published
    ? []
    : [...doc.manifest.pages.flatMap((page) => page.nodes), ...components.flatMap((component) => component.nodes)].filter(
        (node) => node.kind === "instance" && node.component_ref?.value === id
      );
  const named = users.map((node) => `'${node.name}'`).join(", ");
  if (users.length > 0 && members.length === 0) {
    return commandError("VALIDATION", `This is the last variant of the set and ${named} use it; detach them first`, {
      id,
      instance_ids: users.map((node) => node.id.value),
    });
  }
  let refused: CommandError | null = null;
  followingInner(doc, changedIds, () => {
    for (const node of users) {
      const nearest = nearestMember(place.set, place.member.values, {}, members)!;
      const to = components.find((component) => component.id.value === nearest.component_id.value)!;
      refused ??= moveToVariant(doc, node, place.set, to);
      changedIds.push(deepClone(node.id));
    }
  });
  if (refused) return refused;
  const drops = orphanedResting(doc, { sets: before, components: doc.components }, { sets, components });
  if ((users.length > 0 || drops.length > 0) && op.confirm !== true) {
    const parts = [
      ...(users.length > 0 ? [`${named} use this variant and would move to the nearest one`] : []),
      ...(drops.length > 0 ? [`${restingText(drops)} would be lost`] : []),
    ];
    return commandError("VALIDATION", `${parts.join("; ")}; confirm to go on`, {
      id,
      // Those that move and those that only lose a value they kept for this variant.
      instance_ids: [...new Set([...users, ...drops.map((drop) => drop.node)])].map((node) => node.id.value),
    });
  }
  dropResting(drops);
  changedIds.push(...drops.map((drop) => deepClone(drop.node.id)), deepClone(place.set.id));
  if (sets.length > 0) doc.component_sets = sets;
  else delete doc.component_sets;
  return null;
}

/** `UpdateComponent` with a new list of layers: the component, its instances and what pointed to a layer that is gone. */
function replaceComponentLayers(
  doc: Document,
  comp: Component,
  nodes: Node[],
  confirmed: boolean,
  keep: boolean,
  changedIds: Id[],
  batchDeleted: Set<string>
): CommandError | null {
  const shapeErr = componentLayersShapeError(nodes);
  if (shapeErr) return commandError("VALIDATION", shapeErr, { id: comp.id.value });
  const before = new Set(comp.nodes.map((n) => n.id.value));
  for (const n of nodes) {
    dropAbsentTextValues(n);
    if (!before.has(n.id.value) && (idExistsInDocument(doc, n.id) || batchDeleted.has(n.id.value))) {
      return commandError("VALIDATION", `Duplicate node id ${n.id.value}`, { id: n.id.value });
    }
  }
  const planned = planComponentLayers(doc, comp.id, nodes);
  if (!planned.ok) {
    return commandError("VALIDATION", planned.message, { id: comp.id.value, ...(planned.cycle ? { cycle: planned.cycle } : {}) });
  }
  const { component, instances } = planned.plan;
  // Content that is kept beside its instance is not taken away.
  const losses = planned.plan.losses.filter((loss) => !(keep && loss.kind === "slot"));
  if (losses.length > 0 && !confirmed) {
    return commandError(
      "VALIDATION",
      `Updating component ${comp.id.value} takes away what is still in use, without confirmation: ${losses
        .map((loss) => `${loss.kind} ${loss.key} (layer ${loss.layer}, ${loss.instances.length} instances)`)
        .join("; ")}`,
      { componentId: comp.id.value, losses }
    );
  }
  for (const id of before) if (!nodes.some((n) => n.id.value === id)) batchDeleted.add(id);
  // The fields of the plan are all the component has: one that became empty is not in it.
  for (const key of ["properties", "slots", "nested_properties"] as const) delete comp[key];
  Object.assign(comp, component);
  changedIds.push(...nodes.map((n) => deepClone(n.id)));
  for (const change of instances) {
    // It may have been in a slot that went before it.
    const loc = findNodeContainer(doc, change.node_id);
    const node = loc && findNodeInContainer(doc, loc, change.node_id);
    if (!node) continue;
    for (const key of change.removed_keys) delete node.overrides[key];
    Object.assign(node, change.follow);
    changedIds.push(deepClone(change.node_id));
  }
  return null;
}

/** What a change of slots, or of the layers under them, does to the content of the instances of the component. */
function settleSlots(
  doc: Document,
  before: Component,
  confirmed: boolean,
  keep: boolean,
  changedIds: Id[],
  batchDeleted: Set<string>,
  batchUnlinked: BatchUnlinked
): CommandError | null {
  const settled = planSlotSettle(doc, before, confirmed, keep);
  if (!settled.ok) return commandError("VALIDATION", settled.message, settled.details);
  for (const { holder, instance, gone, moved, keys } of settled.places) {
    applySlotKeys(keys);
    changedIds.push(deepClone(instance.id), ...[...moved, ...keys.map(([layer]) => layer)].map((layer) => deepClone(layer.id)));
    if (gone.length === 0) continue;
    // A lock keeps content where it is: under a locked instance it is neither removed nor moved.
    for (const layer of gone.flatMap(({ layers }) => layers)) {
      const at = findNodeContainer(doc, layer.id);
      const locked = at && ensureUnlocked(doc, at, layer.id);
      if (locked) return locked;
    }
    if (keep) {
      if (!keepBeside(doc, holder, instance, before, gone)) {
        return commandError("VALIDATION", `'${instance.name}' is the root of a component, so its content cannot be kept beside it`, { id: instance.id.value });
      }
      changedIds.push(...gone.flatMap(({ layers }) => layers.map((layer) => deepClone(layer.id))));
      continue;
    }
    for (const layer of gone.flatMap(({ layers }) => layers)) {
      // It may be in a layer that went already.
      const at = findNodeContainer(doc, layer.id);
      if (!at) continue;
      const removeErr = removeSubtree(doc, at, layer.id, changedIds, batchDeleted, batchUnlinked);
      if (removeErr) return removeErr;
    }
  }
  return null;
}

/** A value given to a property, or reset, takes with it the direct values of the layers that property drives. */
function dropPropertyDirectValues(
  component: Component,
  components: readonly Component[],
  values: Record<string, unknown>,
  key: string,
  given?: unknown
): void {
  const cut = key.lastIndexOf("/") + 1;
  const way = cut === 0 ? [] : key.slice(0, cut - 1).split("/");
  const owner = componentAtPath(component, way, components, values);
  const property = owner && findComponentProperty(owner, key.slice(cut));
  if (owner && property) dropDirectValues(owner, property, values, key.slice(0, cut), given);
}

/** `UpdateComponent` with properties: the new list, its defaults in the layers and the values of instances. */
function replaceComponentProperties(
  doc: Document,
  comp: Component,
  patch: ComponentPatch,
  confirmed: boolean,
  changedIds: Id[]
): CommandError | null {
  // Instances show the pinned definition, so a change here would only move their values under keys it does not have.
  const pinned = resolvePinnedLibrary(doc);
  if (pinned.pinned && pinned.components.some((item) => item.id.value === comp.id.value)) {
    return commandError(
      "VALIDATION",
      `The project shows the published library version ${pinned.version}, so the component “${comp.name}” would not change. Unpin that version in the library and try again.`,
      { componentId: comp.id.value }
    );
  }
  const before = deepClone(comp);
  if (patch.properties !== undefined) {
    if (patch.properties === null || patch.properties.length === 0) delete comp.properties;
    else comp.properties = patch.properties;
  }
  if (patch.nested_properties !== undefined) {
    if (patch.nested_properties === null || patch.nested_properties.length === 0) delete comp.nested_properties;
    else comp.nested_properties = patch.nested_properties;
  }
  // The definitions are read by what follows, so they are checked first.
  const shape = propertyDefinitionsIssue(comp);
  if (shape) return commandError("VALIDATION", `component ${comp.id.value} ${shape}`, { componentId: comp.id.value });
  const missing = propertyReferenceIssue(comp, before, doc.components);
  if (missing) return commandError("VALIDATION", missing, { componentId: comp.id.value });
  const renames = patch.renamed_choices ?? [];
  const misnamed = renamedChoicesIssue(comp, renames);
  if (misnamed) return commandError("VALIDATION", `component ${comp.id.value}: ${misnamed}`, { componentId: comp.id.value });
  writeDefaults(comp, before, doc.components);
  const { instances, losses } = planPropertyChange(doc, before, renames);
  if (losses.length > 0 && !confirmed) {
    const places = losses.flatMap((loss) => loss.instances.map((place) => `${place.container} › ${place.node_name}`));
    return commandError(
      "VALIDATION",
      `Updating component ${comp.id.value} takes away what is still in use, without confirmation: ${losses
        .map((loss) => `${loss.kind} ${loss.key} (layer ${loss.layer}, ${loss.instances.length} instances)`)
        .join("; ")}`,
      { componentId: comp.id.value, id: comp.id.value, name: comp.name, losses, layers: [...new Set(places)] }
    );
  }
  for (const change of instances) {
    const loc = findNodeContainer(doc, change.node_id);
    const node = loc && findNodeInContainer(doc, loc, change.node_id);
    if (!node) continue;
    for (const key of change.remove) delete node.overrides[key];
    Object.assign(node.overrides, change.set);
    changedIds.push(deepClone(change.node_id));
  }
  changedIds.push(...writeIntoSource(doc, before, comp).map((id) => deepClone(id)));
  return null;
}

/** The rest of a layer is checked with the whole document; this is what the plan reads. */
function componentLayersShapeError(nodes: unknown): string | null {
  if (!Array.isArray(nodes) || nodes.length === 0) return "Component layers must be a non-empty list";
  const isId = (value: unknown) => typeof (value as Id | null)?.value === "string";
  const seen = new Set<string>();
  for (const n of nodes as Array<Partial<Node> | null>) {
    const whole =
      n &&
      isId(n.id) &&
      (n.parent_id === null || isId(n.parent_id)) &&
      Array.isArray(n.children) &&
      n.children.every(isId) &&
      typeof n.geometry === "object" &&
      n.geometry !== null &&
      [n.size_mode, n.min, n.max].every(Array.isArray) &&
      typeof n.overrides === "object" &&
      n.overrides !== null;
    if (!whole) return "Every component layer must be a whole layer";
    if (seen.has(n.id!.value)) return `Duplicate node id ${n.id!.value}`;
    seen.add(n.id!.value);
  }
  return null;
}

/** Applies `FormatList` to the text of `node`, or says why it is refused. */
function applyFormatList(node: Node, op: OperationFormatList): string | null {
  if (node.kind !== "text" || !node.text) return "only a text layer has lists";
  const paragraphs = paragraphCount(node.text.characters);
  const { from, to } = op;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > paragraphs) {
    return `from and to must name paragraphs of the text, which has ${paragraphs}`;
  }
  const issue = listFormatError(op.list);
  if (issue) return issue;
  const before = structuredClone(node.text);
  const items = formatList(node.text.characters, listItemsOf(node.text), from, to, op.list);
  if (items.length > MAX_LIST_ITEMS_PER_TEXT) return `a text has at most ${MAX_LIST_ITEMS_PER_TEXT} list items`;
  if (items.length === 0) delete node.text.list_items;
  else node.text.list_items = items;
  closeTextBlocks(before, node);
  return null;
}

/** The ranges of `node` with `format` applied, or why it is refused. */
function formattedRuns(doc: Document, node: Node, op: OperationFormatText): StyledRange[] | string {
  if (node.kind !== "text" || !node.text) return "only a text layer has styles for a part of its text";
  const { characters } = node.text;
  const { start, end } = op;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > charLength(characters)) {
    return "the selection must be a range inside the text";
  }
  const issue = textFormatError(op.format);
  if (issue) return issue;
  const before = runsOf(node.text);
  return checkedFaces(doc, node, formatRuns(characters, before, start, end, op.format), before);
}

/** The new list of ranges of `node` in normal form, or why it is refused. */
function replacedRuns(doc: Document, node: Node, runs: unknown): StyledRange[] | string {
  if (node.kind !== "text" || !node.text) return "only a text layer has styles for a part of its text";
  if (!Array.isArray(runs) || !runs.every((run) => typeof run === "object" && run !== null)) return "runs must be a list of ranges";
  const { characters } = node.text;
  // Every range by itself must be a range; `tidyRuns` then settles overlaps with whole characters.
  for (const run of runs as StyledRange[]) {
    const issue = runsError([run], characters);
    if (issue) return issue;
  }
  const sorted = [...(runs as StyledRange[])].sort((a, b) => a.start - b.start);
  if (sorted.some((run, index) => index > 0 && run.start < sorted[index - 1]!.end)) return "ranges must not overlap";
  return checkedFaces(doc, node, tidyRuns(characters, sorted), runsOf(node.text));
}

/** Refuses a style new to the text that asks for an italic or a typeface that is not there. */
function checkedFaces(doc: Document, node: Node, next: StyledRange[], before: readonly StyledRange[]): StyledRange[] | string {
  const typography = resolveNodeTypography(doc, node, effectiveArtworkTheme(doc));
  for (const run of next) {
    if (before.some((old) => sameStyle(old, run))) continue;
    const issue = runFaceIssue(run, node.text!, typography, doc.fonts);
    if (issue) return issue;
  }
  return next;
}

/**
 * The ranges after an edit that replaced a text body. An edit that changes the characters and brings no ranges of
 * its own moves those of the layer with it; `runs: []` removes them.
 */
function carryRuns(before: TextBody | null | undefined, node: Node): void {
  const next = node.text;
  if (!next) return;
  if (Array.isArray(next.runs) && next.runs.length === 0) {
    delete next.runs;
    return;
  }
  const old = runsOf(before);
  if (!before || old.length === 0) return;
  if (next.runs !== undefined && JSON.stringify(next.runs) !== JSON.stringify(before.runs)) return;
  const moved = reconcileRuns(before.characters, next.characters, old);
  if (moved.length === 0) delete next.runs;
  else next.runs = moved;
}

/**
 * `layout` as it is stored on `node`, whose layers are among `nodes`: see `storedGridLayout`. `before` are
 * the layouts it takes the place of: rows that one of them already names are not being set now, so they stay,
 * though the layers may fill them all by now. Otherwise a new gap would forget the rows a person added.
 */
function storedLayoutOf(nodes: readonly Node[], node: Pick<Node, "children">, layout: Layout, before: readonly (Layout | undefined)[]): Layout {
  if (layout.kind !== "grid" || gridTracksError(layout, "layout")) return layout;
  if (before.some((old) => sameRowTracks(old, layout))) return storedGridLayout(layout, 0);
  const children = node.children.flatMap((id) => nodes.find((item) => item.id.value === id.value) ?? []);
  return storedGridLayout(layout, gridRowsUsed(children, layout.columns));
}

/** A shape as it is stored (`shapes.1`). A value that is no record is left for validation to refuse. */
function storeShape(node: Node, shape: unknown): void {
  const kept = typeof shape === "object" && shape !== null ? normalizedShape(shape as LayerShape) : shape;
  if (kept === undefined || kept === null) delete node.shape;
  else node.shape = kept as LayerShape;
}

function applyNodePatchFields(node: Node, patch: NodePatch): void {
  const cloned = deepClone(patch);
  const textBefore = node.text;
  const drawingBefore = { icon: node.icon, surface: node.surface };
  if (cloned.name !== undefined) node.name = cloned.name;
  if (cloned.visible !== undefined) node.visible = cloned.visible;
  if (cloned.locked !== undefined) node.locked = cloned.locked;
  if (cloned.geometry !== undefined) node.geometry = cloned.geometry;
  if (cloned.layout !== undefined) node.layout = DocumentStore.storedLayout(cloned.layout);
  if (cloned.size_mode !== undefined) node.size_mode = cloned.size_mode;
  if (cloned.own_size !== undefined) {
    const sides = normalizedOwnSize(cloned.own_size);
    if (sides) node.own_size = sides;
    else delete node.own_size;
  }
  if (cloned.min !== undefined) node.min = cloned.min;
  if (cloned.max !== undefined) node.max = cloned.max;
  if (cloned.paint !== undefined) node.paint = cloned.paint;
  if (cloned.asset_ref !== undefined) node.asset_ref = cloned.asset_ref;
  if (cloned.component_ref !== undefined) node.component_ref = cloned.component_ref;
  if (cloned.semantic_role !== undefined) node.semantic_role = cloned.semantic_role;
  if (cloned.text !== undefined) {
    node.text = cloned.text;
    carryRuns(textBefore, node);
    if (node.text) keepListItems(textBefore, node.text);
    closeTextBlocks(textBefore, node);
  }
  dropAbsentTextValues(node);
  if (cloned.overrides !== undefined) node.overrides = cloned.overrides;
  if (cloned.token_bindings !== undefined) {
    if (cloned.token_bindings === null) {
      delete node.token_bindings;
    } else {
      node.token_bindings = cloned.token_bindings;
    }
  }
  for (const field of ["style", "effect_style"] as const) {
    if (cloned[field] === undefined) continue;
    if (cloned[field]) node[field] = cloned[field];
    else delete node[field];
  }
  if (cloned.modes !== undefined) {
    if (cloned.modes && Object.keys(cloned.modes).length > 0) node.modes = cloned.modes;
    else delete node.modes;
  }
  if (cloned.variant !== undefined) {
    // What is set by hand is no longer chosen by a variable.
    releaseVariantTokens(node, cloned.variant === null ? Object.keys(node.variant_tokens ?? {}) : Object.keys(cloned.variant));
    if (cloned.variant === null) {
      delete node.variant;
    } else {
      node.variant = cloned.variant;
    }
  }
  if (cloned.variant_tokens !== undefined) {
    if (cloned.variant_tokens && Object.keys(cloned.variant_tokens).length > 0) node.variant_tokens = cloned.variant_tokens;
    else delete node.variant_tokens;
  }
  if (cloned.layout_grids !== undefined) {
    if (cloned.layout_grids === null || cloned.layout_grids.length === 0) {
      delete node.layout_grids;
    } else {
      node.layout_grids = cloned.layout_grids;
    }
  }
  if (cloned.baseline_grid !== undefined) {
    if (cloned.baseline_grid === null) {
      delete node.baseline_grid;
    } else {
      node.baseline_grid = cloned.baseline_grid;
    }
  }
  if (cloned.opacity !== undefined) {
    // 1 is what a layer without the field has.
    if (cloned.opacity === null || cloned.opacity === 1) delete node.opacity;
    else node.opacity = cloned.opacity;
  }
  if (cloned.fill_color_opacity !== undefined) {
    if (cloned.fill_color_opacity === null || cloned.fill_color_opacity === 1) delete node.fill_color_opacity;
    else node.fill_color_opacity = cloned.fill_color_opacity;
  }
  if (cloned.clip_content !== undefined) {
    // Clipping is what a frame without the field does. A value of another type is left to validation.
    if (cloned.clip_content === null || cloned.clip_content === true) delete node.clip_content;
    else node.clip_content = cloned.clip_content;
  }
  if (cloned.export_settings !== undefined) {
    const rows = cloned.export_settings;
    if (rows === null || (Array.isArray(rows) && rows.length === 0)) delete node.export_settings;
    // Rows that are not valid are left as given: the checks of the batch refuse them.
    else node.export_settings = exportRowsError(rows) ? rows : normalizedExportRows(rows);
  }
  if (cloned.surface !== undefined) {
    if (cloned.surface === null) {
      delete node.surface;
    } else {
      node.surface = normalizedPaintFields(cloned.surface);
    }
  }
  if (cloned.element !== undefined) {
    const element = normalizedElement(cloned.element);
    if (element) node.element = element;
    else delete node.element;
  }
  if (cloned.accessibility !== undefined) {
    const accessibility = normalizedAccessibility(cloned.accessibility);
    if (accessibility) node.accessibility = accessibility;
    else delete node.accessibility;
  }
  if (cloned.link !== undefined) {
    const link = normalizedLayerLink(cloned.link);
    if (link) node.link = link;
    else delete node.link;
  }
  if (cloned.stack_order !== undefined) {
    // 0 is what a layer without the field has.
    const order = normalizedStackOrder(cloned.stack_order);
    if (order === undefined) delete node.stack_order;
    else node.stack_order = order;
  }
  if (cloned.icon !== undefined) {
    if (cloned.icon === null) delete node.icon;
    else node.icon = cloned.icon;
  } else if (cloned.surface !== undefined) {
    markRedrawnIcon(drawingBefore, node);
  }
  if (cloned.shape !== undefined) storeShape(node, cloned.shape);
}

function detachInstanceInDoc(
  doc: Document,
  instanceId: Id,
  changedIds: Id[],
  batchDeleted: Set<string>
): CommandError | null {
  const loc = findNodeContainer(doc, instanceId);
  if (!loc) {
    return commandError("NODE_NOT_FOUND", `Node ${instanceId.value} not found`, {
      id: instanceId.value,
    });
  }
  if (loc.kind !== "page") {
    return commandError(
      "VALIDATION",
      `Cannot detach instance ${instanceId.value} inside a component definition`,
      { id: instanceId.value }
    );
  }
  const lockErr = ensureUnlocked(doc, loc, instanceId);
  if (lockErr) return lockErr;
  const node = findNodeInContainer(doc, loc, instanceId)!;
  if (node.kind !== "instance") {
    return commandError("VALIDATION", `Node ${instanceId.value} is not an instance`, {
      id: instanceId.value,
    });
  }
  if (!node.component_ref) {
    return commandError(
      "MISSING_SOURCE",
      `Instance ${instanceId.value} has no component_ref source`,
      { id: instanceId.value }
    );
  }
  const usedIds = collectAllNodeIds(doc);
  for (const id of batchDeleted) usedIds.add(id);
  return detachNow(doc, doc.manifest.pages[loc.index]!, node, usedIds, changedIds);
}

/** Puts the layers of its component in the place of an instance that may be detached. `usedIds` grows by the new ids. */
function detachNow(doc: Document, page: Page, node: Node, usedIds: Set<string>, changedIds: Id[]): CommandError | null {
  const instanceId = node.id;
  const detached = buildDetachedSubtree({ ...doc, components: componentsInUse(doc) }, node, usedIds);
  if (!detached.ok) {
    return commandError("VALIDATION", detached.error, { id: instanceId.value });
  }
  // The content leaves the instance: what was in a slot frame goes into the copy of the frame.
  for (const item of detached.content) {
    const layer = page.nodes.find((n) => n.id.value === item.id.value);
    if (!layer) continue;
    layer.parent_id = item.parent;
    delete layer.slot;
    if (item.parent.value !== instanceId.value) changedIds.push(deepClone(item.id));
  }
  const idx = page.nodes.findIndex((n) => n.id.value === instanceId.value);
  if (idx >= 0) {
    page.nodes[idx] = detached.root;
  }
  changedIds.push(deepClone(instanceId));
  for (const child of detached.children) {
    changedIds.push(deepClone(child.id));
    page.nodes.push(child);
    usedIds.add(child.id.value);
  }
  return null;
}

/** `root` and the layers of its page under it. */
function pageLayersUnder(layers: ReadonlyMap<string, Node>, root: Node): Node[] {
  const out = [root];
  for (let i = 0; i < out.length; i += 1) {
    for (const { value } of out[i]!.children) {
      const child = layers.get(value);
      if (child) out.push(child);
    }
  }
  return out;
}

/**
 * C029: detaches an instance and every instance inside it. A locked instance of the page refuses it all, and so does a
 * result over the limit, before anything changes. A layer the component has locked comes out detached and locked.
 */
function detachEverythingInDoc(doc: Document, instanceId: Id, changedIds: Id[], batchDeleted: Set<string>): CommandError | null {
  const loc = findNodeContainer(doc, instanceId);
  const node = loc ? findNodeInContainer(doc, loc, instanceId) : null;
  if (loc?.kind === "page" && node?.kind === "instance") {
    const layers = new Map(doc.manifest.pages[loc.index]!.nodes.map((item) => [item.id.value, item]));
    for (const inside of pageLayersUnder(layers, node)) {
      if (inside.kind !== "instance") continue;
      const lockErr = ensureUnlocked(doc, loc, inside.id);
      if (lockErr) return lockErr;
    }
    const count = detachedLayerCount(componentsInUse(doc), layers, node);
    if (count > MAX_DETACHED_LAYERS) {
      return commandError(
        "VALIDATION",
        `Detaching everything inside instance ${instanceId.value} makes more than ${MAX_DETACHED_LAYERS} layers`,
        { detach: "too-large", limit: MAX_DETACHED_LAYERS, id: instanceId.value }
      );
    }
  }
  const refused = detachInstanceInDoc(doc, instanceId, changedIds, batchDeleted);
  if (refused || loc?.kind !== "page") return refused;
  const page = doc.manifest.pages[loc.index]!;
  const usedIds = collectAllNodeIds(doc);
  for (const id of batchDeleted) usedIds.add(id);
  // Each round detaches the instances the round before brought out; a component cannot stand inside itself.
  for (;;) {
    const layers = new Map(page.nodes.map((item) => [item.id.value, item]));
    const inside = pageLayersUnder(layers, layers.get(instanceId.value)!).filter((item) => item.kind === "instance");
    if (inside.length === 0) return null;
    for (const item of inside) {
      // A round may have moved or replaced it: take it as the page has it now.
      const current = page.nodes.find((other) => other.id.value === item.id.value);
      if (current?.kind !== "instance") continue;
      const error = detachNow(doc, page, current, usedIds, changedIds);
      if (error) return error;
    }
  }
}

/** A side that is no longer the instance's own takes the size and the mode of its component again. */
function followSizeAgain(doc: Document, loc: ContainerLoc, node: Node, owned: OwnSize, patch: NodePatch): void {
  const given = ([0, 1] as const).filter((axis) => owned[axis] && !ownsSide(node, axis));
  if (given.length === 0) return;
  const component = componentsInUse(doc).find((item) => item.id.value === node.component_ref?.value);
  const root = component?.nodes.find((item) => item.id.value === component.root_node_id.value);
  if (!root) return;
  const parent = node.parent_id ? findNodeInContainer(doc, loc, node.parent_id) : null;
  const seen = seenInPlace(doc, root, parent ?? (loc.kind === "page" ? doc.manifest.pages[loc.index]! : node));
  for (const axis of given) {
    const side = axis === 0 ? "width" : "height";
    if (patch.geometry === undefined) node.geometry = { ...node.geometry, [side]: seen.geometry[side] };
    // Taking the free room of the frame is the place's matter, not a size of the instance's own.
    if (patch.size_mode === undefined && node.size_mode[axis] !== "fill") {
      const modes: [SizeMode, SizeMode] = [...node.size_mode];
      modes[axis] = root.size_mode[axis];
      node.size_mode = modes;
    }
  }
}

export interface CommandErrorCodes {
  REVISION_CONFLICT: "REVISION_CONFLICT";
  VALIDATION: "VALIDATION";
  NODE_NOT_FOUND: "NODE_NOT_FOUND";
  TOKEN_NOT_FOUND: "TOKEN_NOT_FOUND";
  TOKEN_IN_USE: "TOKEN_IN_USE";
  TOKEN_OUT_OF_SCOPE: "TOKEN_OUT_OF_SCOPE";
  MODE_IN_USE: "MODE_IN_USE";
  STYLE_IN_USE: "STYLE_IN_USE";
  COMPONENT_NOT_FOUND: "COMPONENT_NOT_FOUND";
  MISSING_SOURCE: "MISSING_SOURCE";
  INVALID_VARIANT: "INVALID_VARIANT";
  INVALID_OVERRIDE: "INVALID_OVERRIDE";
  OVERRIDE_LOCKED: "OVERRIDE_LOCKED";
  PUSH_CONFIRM: "PUSH_CONFIRM";
  IDEMPOTENCY_MISMATCH: "IDEMPOTENCY_MISMATCH";
  NOTHING_TO_UNDO: "NOTHING_TO_UNDO";
  NOTHING_TO_REDO: "NOTHING_TO_REDO";
  FORBIDDEN: "FORBIDDEN";
  LOCKED: "LOCKED";
  SLOT_VIOLATION: "SLOT_VIOLATION";
  INVALID_SWAP: "INVALID_SWAP";
}

export const ERROR_CODES: CommandErrorCodes = {
  REVISION_CONFLICT: "REVISION_CONFLICT",
  VALIDATION: "VALIDATION",
  NODE_NOT_FOUND: "NODE_NOT_FOUND",
  TOKEN_NOT_FOUND: "TOKEN_NOT_FOUND",
  TOKEN_IN_USE: "TOKEN_IN_USE",
  TOKEN_OUT_OF_SCOPE: "TOKEN_OUT_OF_SCOPE",
  MODE_IN_USE: "MODE_IN_USE",
  STYLE_IN_USE: "STYLE_IN_USE",
  COMPONENT_NOT_FOUND: "COMPONENT_NOT_FOUND",
  MISSING_SOURCE: "MISSING_SOURCE",
  INVALID_VARIANT: "INVALID_VARIANT",
  INVALID_OVERRIDE: "INVALID_OVERRIDE",
  OVERRIDE_LOCKED: "OVERRIDE_LOCKED",
  PUSH_CONFIRM: "PUSH_CONFIRM",
  IDEMPOTENCY_MISMATCH: "IDEMPOTENCY_MISMATCH",
  NOTHING_TO_UNDO: "NOTHING_TO_UNDO",
  NOTHING_TO_REDO: "NOTHING_TO_REDO",
  FORBIDDEN: "FORBIDDEN",
  LOCKED: "LOCKED",
  SLOT_VIOLATION: "SLOT_VIOLATION",
  INVALID_SWAP: "INVALID_SWAP",
};

/** Build an atomic SetLayout batch for a node at the document's current revision. */
export function setLayoutBatch(
  document: Document,
  id: Id,
  layout: Layout,
  idempotencyKey?: IdempotencyKey
): Batch {
  return {
    expected_revision: document.manifest.revision,
    ...(idempotencyKey !== undefined ? { idempotency_key: idempotencyKey } : {}),
    operations: [{ kind: "SetLayout", id: deepClone(id), layout: deepClone(layout) }],
  };
}

/** Build an atomic SetLayoutItem batch for a node at the document's current revision. */
export function setLayoutItemBatch(document: Document, id: Id, set: OperationSetLayoutItem["set"]): Batch {
  return {
    expected_revision: document.manifest.revision,
    operations: [{ kind: "SetLayoutItem", id: deepClone(id), set: deepClone(set) }],
  };
}

/** Build an atomic SetGridSpan batch for a node at the document's current revision. */
export function setGridSpanBatch(document: Document, id: Id, columns: number): Batch {
  return {
    expected_revision: document.manifest.revision,
    operations: [{ kind: "SetGridSpan", id: deepClone(id), grid_span: columns === 1 ? null : { columns } }],
  };
}

/** Build an atomic SetGridCell batch for a node at the document's current revision. A cell that says nothing is sent as null. */
export function setGridCellBatch(document: Document, id: Id, cell: GridCell | null): Batch {
  return {
    expected_revision: document.manifest.revision,
    operations: [{ kind: "SetGridCell", id: deepClone(id), grid_cell: normalizedGridCell(cell) ?? null }],
  };
}

/** One-operation batches at the document's current revision (`layout.width-overrides.1`). */
export function widthOverrideBatch(document: Document, operation: Operation): Batch {
  return { expected_revision: document.manifest.revision, operations: [deepClone(operation)] };
}

/**
 * Build an atomic SetPlacement batch for a node at the document's current revision. `null` puts the
 * node back in flow; `position` (parent-relative x/y) is kept as the layer's authored position.
 */
export function setPlacementBatch(
  document: Document,
  id: Id,
  placement: Placement | null,
  position?: { x: number; y: number },
  idempotencyKey?: IdempotencyKey
): Batch {
  return {
    expected_revision: document.manifest.revision,
    ...(idempotencyKey !== undefined ? { idempotency_key: idempotencyKey } : {}),
    operations: [
      {
        kind: "SetPlacement",
        id: deepClone(id),
        placement: placement ? deepClone(placement) : null,
        ...(position ? { position: { x: position.x, y: position.y } } : {}),
      },
    ],
  };
}

/** Build an atomic UpdateNode batch for sizing/min/max/layout changes. */
export function updateNodeSizingBatch(
  document: Document,
  id: Id,
  patch: Pick<NodePatch, "size_mode" | "min" | "max" | "layout">,
  idempotencyKey?: IdempotencyKey
): Batch {
  return {
    expected_revision: document.manifest.revision,
    ...(idempotencyKey !== undefined ? { idempotency_key: idempotencyKey } : {}),
    operations: [{ kind: "UpdateNode", id: deepClone(id), patch: deepClone(patch) }],
  };
}
