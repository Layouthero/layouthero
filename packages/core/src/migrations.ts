// Format version checks and migration helpers (RS08 / RS09).
// Framework-free: no DOM, React or storage imports.

import { LAYOUT_DISTRIBUTE_FEATURE, componentUsesDistribution, nodeUsesDistribution } from "./distribution";
import { LAYOUT_SPACE_FEATURE, componentUsesSpace, nodeUsesSpace } from "./layoutSpace";
import { LAYOUT_ORDER_FEATURE, componentUsesOrder, nodeUsesOrder } from "./layoutOrder";
import { addedFeaturesOf } from "./addedFeatures";
import { COMPONENT_SLOTS_2_FEATURE, documentUsesSlotIds } from "./slots";
import { GRID_PLACE_FEATURE, nodeUsesGridPlace } from "./gridPlace";
import { GRID_SPAN_FEATURE, normalizedGridSpan, type GridSpan } from "./gridSpan";
import { LAYOUT_ITEM_FEATURE, nodeUsesLayoutItem } from "./layoutItem";
import { OUT_OF_FLOW_FEATURE } from "./placement";
import { surfaceFeatureFlags } from "./surface";
import { TEXT_PARAGRAPH_FEATURE, componentUsesTextParagraph, nodeUsesTextParagraph } from "./textParagraph";
import { TEXT_WEIGHT_FEATURE, componentUsesTextWeight, nodeUsesTextWeight } from "./textWeight";
import { textValuesOf, WIDTH_OVERRIDES_FEATURE, WIDTH_TEXT_FEATURE, type WidthTextSet } from "./widthOverrides";
import { LHPROJ_ARCHIVE_VERSION } from "./types";

export const CURRENT_DOCUMENT_FORMAT_VERSION = 1;
export const CURRENT_ARCHIVE_VERSION = LHPROJ_ARCHIVE_VERSION;

/**
 * Features this build can read. A package/document that declares any other
 * value in `required_features` needs a newer build and is refused before
 * deserialization so it is never downgraded or saved lossily.
 */
export const SUPPORTED_FORMAT_FEATURES = [
  "document.format.1",
  "text.body",
  "tokens.modes",
  "components.variants",
  "components.properties",
  "components.slots",
  // V5-F10: slots with an id (content drawn in the slot frame, several slots, limits as rules) and
  // `slot` on a layer. An older build would draw the content at the end of the component and drop the
  // keys, so it refuses the document.
  "components.slots.2",
  "paint.corners",
  "paint.fills",
  "paint.gradients",
  "paint.angular",
  "paint.strokes",
  "paint.shadows",
  "paint.blur",
  "paint.blend",
  "paint.masks",
  "paint.boolean",
  "paint.curves",
  "paint.network",
  "paint.image-adjust",
  // Image fills with scale_mode / tile_scale. format_version stays 1; absent = fill (the old look).
  "paint.image-scale",
  "text.composition",
  // D21: archive carries a separate brief.json entry next to the document.
  "brief.1",
  // Optional brief.stateExceptions[]: declared exceptions for states without evidence. An older
  // build refuses the archive instead of dropping the exceptions on its next save.
  "brief.state-exceptions",
  // Page.prototype: optional start frame and hotspot links. format_version stays 1; an older
  // build refuses a document that uses it instead of dropping the links.
  "prototype.1",
  // Links with action/overlay (overlays and modals). An older build would drop the keys and play
  // them as navigation, so it refuses the document.
  "prototype.2",
  // Links with set_variant/variant_change or a transition. An older build would drop the keys, so
  // it refuses the document.
  "prototype.3",
  // Document.quality_reviews[]: persisted manual-review marks. An older build refuses the package
  // instead of dropping the marks on its next save.
  "document.quality-reviews",
  // Node.placement: a child taken out of its parent's auto-layout flow and pinned to the parent box.
  // format_version stays 1; an older build refuses a document that uses it instead of dropping the
  // anchors (the Rust engine would silently put the node back in flow).
  "layout.out-of-flow.1",
  // Node.grid_span: a grid child spanning several columns. format_version stays 1; an older build
  // refuses a document that uses it instead of dropping the span.
  "layout.grid-span.1",
  // Layout.distribute of a row, a column or a wrapping row: the main axis on its own. format_version
  // stays 1; an older build refuses a document that uses it instead of drawing it wrong.
  "layout.distribute.1",
  // Node.align_self: an item's own cross-axis alignment (`layout.item.1`). format_version stays 1;
  // an older build refuses a document that uses it instead of drawing the item with the container's alignment.
  "layout.item.1",
  // Release 0.5.1 "Space": distribute `around`/`evenly`, `align_content` of a wrap and gaps below
  // zero. format_version stays 1; an older build refuses a document that uses one of them.
  "layout.space.1",
  // Release 0.5.1 "Order and overlap": `reverse` on a row, a column or a wrap, `stacking` on any
  // auto layout and `stack_order` on an item. format_version stays 1; an older build refuses a
  // document that uses one of them instead of drawing it in layer order.
  "layout.order.1",
  // manifest.breakpoints and Node.width_overrides: layout values per width range. format_version
  // stays 1; an older build refuses a document that uses them instead of dropping them.
  "layout.width-overrides.1",
  // WidthOverrideSet.text: size, line height and letter spacing of a text in a width range. An older
  // build refuses a document that uses them instead of drawing the text at its base size.
  "layout.width-text.1",
  // TextBody.align and TextBody.line_height. format_version stays 1; an older build refuses a
  // document that uses them instead of drawing it without them.
  "text.paragraph.1",
  // TextBody.font_id that names a heavier face of Inter. format_version stays 1; an older build has no such
  // face and would leave the text out, so it refuses the document.
  "text.weight.1",
  // TextBody.letter_spacing. format_version stays 1; an older build refuses a document that uses it.
  "text.spacing.1",
  "paint.opacity.1",
  // Document.fonts and `font:` faces. An older build would drop the list and draw no such text, so it refuses.
  "fonts.project.1",
  // TextBody.runs: several styles in one text and links. An older build would draw such a text plain, so it refuses.
  "text.runs.1",
  "text.paragraph.2",
  "text.lists.1",
  // Node.clip_content, StrokeLayer.sides/dash_fit/paint and NodeSurface.on_content (V5-F04).
  // format_version stays 1; an older build refuses a document that uses them instead of dropping
  // them or drawing without them.
  "paint.strokes.2",
  "paint.clip.1",
  "paint.on-content.1",
  // Page.canvas_color (V5-F04). Only the editor paints it; an older build refuses the document instead of dropping it.
  "page.canvas.1",
  // ShadowEffect.behind, NodeSurface.more_blur, BlurEffect.progressive, the further blend modes and the
  // shadows, blur and blend of letters (V5-F04). An older build refuses a document that uses them.
  "paint.on-content.2",
  "paint.blend.2",
  "paint.effects.2",
  // V5-F09: the record of an icon on its layer, and curves on a grid that are drawn to fit the box.
  "icons.1",
  "tokens.types.1",
  "tokens.bindings.2",
  "tokens.library.1",
  "tokens.types.2",
  "tokens.bindings.3",
  "tokens.modes.2",
  "tokens.bindings.4",
  "styles.saved.1",
  "styles.corners.1",
  // Component properties with an id, several layers, a swap of a nested instance, preferred values, shown
  // properties of nested instances and a yes/no variant axis (V5-F10). An older build refuses the document.
  "components.properties.2",
  "components.sets.1",
  // Own look on an instance (0.3.6): new override keys and `locked_overrides`. An older build
  // would drop the values or draw them wrong, so it refuses the document.
  "components.overrides.2",
  // Change once (0.3.6): `update_by_hand` on a component. An older build would drop it.
  "components.follow.1",
  // Own size (0.3.6): `own_size` on an instance. An older build would size the instance by its component.
  "components.sizing.1",
  "components.description.1",
  // One axis of a set may name the looks of a control (V5-F06). An older build refuses the document.
  "components.states.1",
  "components.width-variant.1",
  // Document.script_fonts.emoji (V5-E03). An older build would draw boxes for emoji, so it refuses.
  "text.emoji.1",
  // Document.script_fonts.cjk and TextBody.language (V5-E03). An older build would draw boxes, so it refuses.
  "text.cjk.1",
  // A Chinese value in any of those places. 0.3.10 has `text.cjk.1` and would draw no Chinese, so it refuses.
  "text.cjk.2",
  // Node.export_settings, ExportArea.export_settings and Document.export_presets (V5-F14). Nothing of them is drawn; an
  // older build refuses the document instead of dropping them.
  "export.settings.1",
  // Document.animated_pictures (0.4.3). An older build would drop the list, so it refuses the document.
  "images.animated.1",
  // Node.guides, Page.guides and the row and square layout grids (V5-F08). Only the editor draws them; an older
  // build refuses the document instead of dropping them.
  "guides.1",
  // The column_tracks and row_tracks of a grid layout: every column and row has a size of its own. An
  // older build refuses a document that uses them instead of drawing the grid with equal columns.
  "layout.grid-tracks.1",
  // Node.grid_cell: a row span, a cell of its own and an alignment in it.
  "layout.grid-place.1",
  // Node.element (V5-W03): the tag and role of a layer in exported code. An older build would export
  // the layer as a plain box and drop the record on its next save.
  "export.elements.1",
  // Node.accessibility and the language of the project and of a page (V5-W03). An older build would export
  // the pictures without their text and guess the language again, and drop both on its next save.
  "export.reading.1",
  // V5-F07: polygons, stars, arcs (Node.shape) and heads on strokes. An older build would draw the box or a bare line.
  "shapes.1",
  // V5-F07: NodeSurface.path_box, the size a path's points were written for. An older build would not stretch them.
  "paint.path-box.1",
  // Node.link and run link_new_tab / page: / node: targets (V5-W03). An older build would drop a
  // layer link and draw a site link plain, so it refuses instead.
  "links.site.1",
  // manifest.site and page.web (V5-W03). An older build would drop both on its next save, so it refuses instead.
  "site.search.1",
  // manifest.site.files (V5-W03). An older build would drop custom site files on its next save, so it refuses instead.
  "site.files.1",
] as const;

export interface ArchiveMigrationOptions {
  /** Called before every migration or verification step. A throw interrupts the migration. */
  onBeforeStep?: (step: string, index: number) => void;
  /** Called after every completed migration step. */
  onAfterStep?: (step: string, index: number) => void;
}

export interface NewerFormatDetected {
  archiveVersion?: number;
  formatVersion?: number;
  requiredFeatures: string[];
}

export interface NewerFormatNotice {
  newerFormat: true;
  preserveOriginal: true;
  downgrade: "forbidden";
  updateRequired: true;
  detected: NewerFormatDetected;
  supported: {
    archiveVersion: number;
    formatVersion: number;
    features: string[];
  };
  unsupportedFeatures: string[];
  message: string;
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readRequiredFeatures(
  raw: unknown,
): { ok: true; features: string[] } | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: true, features: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, message: "manifest.required_features must be an array of strings" };
  }
  const features: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.length === 0) {
      return { ok: false, message: "manifest.required_features must contain non-empty strings" };
    }
    if (!features.includes(item)) features.push(item);
  }
  features.sort();
  return { ok: true, features };
}

export function listUnsupportedFeatures(features: readonly string[]): string[] {
  const supported = new Set<string>(SUPPORTED_FORMAT_FEATURES);
  return features.filter((feature) => !supported.has(feature)).sort();
}

/** Compute the required feature list for a current-format document. */
export function computeRequiredFeatures(document: unknown): string[] {
  const features = new Set<string>(["document.format.1"]);
  const doc = isPlainRecord(document) ? document : {};
  const manifest = isPlainRecord(doc.manifest) ? doc.manifest : {};
  const inspectNode = (node: unknown): void => {
    if (!isPlainRecord(node)) return;
    if (node.text !== undefined && node.text !== null) features.add("text.body");
    if (nodeUsesDistribution(node)) features.add(LAYOUT_DISTRIBUTE_FEATURE);
    if (nodeUsesLayoutItem(node)) features.add(LAYOUT_ITEM_FEATURE);
    if (nodeUsesSpace(node)) features.add(LAYOUT_SPACE_FEATURE);
    if (nodeUsesOrder(node)) features.add(LAYOUT_ORDER_FEATURE);
    if (nodeUsesTextParagraph(node)) features.add(TEXT_PARAGRAPH_FEATURE);
    if (nodeUsesTextWeight(node)) features.add(TEXT_WEIGHT_FEATURE);
    for (const flag of surfaceFeatureFlags(node.surface)) features.add(flag);
    // A value held on an instance names the same features as the surface it stands in.
    if (isPlainRecord(node.overrides)) {
      const synthetic: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(node.overrides)) {
        const last = key.slice(key.lastIndexOf("/") + 1);
        const surfaceMatch = /^[^.]+\.surface\.(fills|strokes|shadows|blur|more_blur|corners)$/.exec(last);
        if (surfaceMatch) synthetic[surfaceMatch[1]!] = value;
        else if (last.endsWith(".paint") && isPlainRecord(value) && value.kind === "gradient") {
          features.add("paint.gradients");
          if (isPlainRecord(value.gradient) && value.gradient.kind === "angular") features.add("paint.angular");
        }
      }
      for (const flag of surfaceFeatureFlags(synthetic)) features.add(flag);
    }
    if (node.placement !== undefined && node.placement !== null) features.add(OUT_OF_FLOW_FEATURE);
    if (normalizedGridSpan(node.grid_span as GridSpan | null | undefined)) features.add(GRID_SPAN_FEATURE);
    if (nodeUsesGridPlace(node)) features.add(GRID_PLACE_FEATURE);
    if (Array.isArray(node.width_overrides) && node.width_overrides.length > 0) {
      features.add(WIDTH_OVERRIDES_FEATURE);
      // A range can introduce anchors or a span the base values do not have.
      for (const override of node.width_overrides) {
        const set = isPlainRecord(override) && isPlainRecord(override.set) ? override.set : {};
        if (isPlainRecord(set.placement)) features.add(OUT_OF_FLOW_FEATURE);
        if (normalizedGridSpan(set.grid_span as GridSpan | null | undefined)) features.add(GRID_SPAN_FEATURE);
        if (isPlainRecord(set.text) && textValuesOf(set.text as WidthTextSet)) features.add(WIDTH_TEXT_FEATURE);
      }
    }
  };
  if (Array.isArray(manifest.breakpoints) && manifest.breakpoints.length > 0) features.add(WIDTH_OVERRIDES_FEATURE);
  const pages = Array.isArray(manifest.pages) ? manifest.pages : [];
  for (const page of pages) {
    if (!isPlainRecord(page) || !Array.isArray(page.nodes)) continue;
    for (const node of page.nodes) inspectNode(node);
    if (isPlainRecord(page.prototype)) {
      features.add("prototype.1");
      const links = Array.isArray(page.prototype.links) ? page.prototype.links : [];
      for (const link of links) {
        if (!isPlainRecord(link)) continue;
        if (link.action === "open_overlay" || link.action === "close_overlay" || link.overlay != null) {
          features.add("prototype.2");
        }
        if (link.action === "set_variant" || link.variant_change != null || link.transition != null) {
          features.add("prototype.3");
        }
      }
    }
  }
  if (Array.isArray(doc.quality_reviews) && doc.quality_reviews.length > 0) {
    features.add("document.quality-reviews");
  }
  const tokens = Array.isArray(doc.tokens) ? doc.tokens : [];
  for (const token of tokens) {
    if (isPlainRecord(token) && token.modes !== undefined && token.modes !== null) {
      features.add("tokens.modes");
    }
  }
  if (documentUsesSlotIds(doc)) features.add(COMPONENT_SLOTS_2_FEATURE);
  const components = Array.isArray(doc.components) ? doc.components : [];
  for (const component of components) {
    if (!isPlainRecord(component)) continue;
    const hasAxes = Array.isArray(component.variant_axes) && component.variant_axes.length > 0;
    const hasVariants = Array.isArray(component.variants) && component.variants.length > 0;
    if (hasAxes || hasVariants) features.add("components.variants");
    if (Array.isArray(component.properties) && component.properties.length > 0) {
      features.add("components.properties");
    }
    if (Array.isArray(component.slots) && component.slots.length > 0) {
      features.add("components.slots");
    }
    if (componentUsesDistribution(component)) features.add(LAYOUT_DISTRIBUTE_FEATURE);
    if (componentUsesSpace(component)) features.add(LAYOUT_SPACE_FEATURE);
    if (componentUsesOrder(component)) features.add(LAYOUT_ORDER_FEATURE);
    if (componentUsesTextParagraph(component)) features.add(TEXT_PARAGRAPH_FEATURE);
    if (componentUsesTextWeight(component)) features.add(TEXT_WEIGHT_FEATURE);
    if (Array.isArray(component.nodes)) {
      for (const node of component.nodes) inspectNode(node);
    }
  }
  for (const name of addedFeaturesOf(document)) features.add(name);
  return Array.from(features).sort();
}

/**
 * Names that builds write only in the archive manifest, never in the document itself, so that the
 * stored bytes of old documents stay the same. Never add to this set: every name that is not here is
 * declared in the document, and every load path of a build without it then refuses the document.
 */
const ARCHIVE_ONLY_FEATURES: ReadonlySet<string> = new Set([
  "document.format.1",
  "text.body",
  "text.composition",
  "tokens.modes",
  "components.variants",
  "components.properties",
  "components.slots",
  "paint.corners",
  "paint.fills",
  "paint.gradients",
  "paint.angular",
  "paint.strokes",
  "paint.shadows",
  "paint.blur",
  "paint.blend",
  "paint.masks",
  "paint.boolean",
  "paint.curves",
  "paint.network",
  "paint.image-adjust",
  "paint.image-scale",
  "brief.1",
  "brief.state-exceptions",
  "prototype.1",
  "document.quality-reviews",
]);

/** The part of `features` that the document itself lists in `manifest.required_features`. */
export function declaredInDocument(features: readonly string[]): string[] {
  return features.filter((feature) => !ARCHIVE_ONLY_FEATURES.has(feature));
}

/**
 * The in-memory form of a document, ready to be written as a file of its own (`toJson` declares by
 * itself): `manifest.required_features` says what the content needs now, and is absent for nothing.
 */
export function withRequiredFeatures<T extends { manifest: object }>(document: T): T {
  const features = declaredInDocument(computeRequiredFeatures(document));
  if (features.length > 0) return { ...document, manifest: { ...document.manifest, required_features: features } };
  const { required_features: _stale, ...manifest } = document.manifest as T["manifest"] & { required_features?: unknown };
  return { ...document, manifest };
}

export function createNewerFormatNotice(params: {
  archiveVersion?: number;
  formatVersion?: number;
  requiredFeatures?: readonly string[];
}): NewerFormatNotice {
  const requiredFeatures = Array.from(new Set(params.requiredFeatures ?? [])).sort();
  const unsupportedFeatures = listUnsupportedFeatures(requiredFeatures);
  const parts: string[] = [];
  if (params.archiveVersion !== undefined) {
    parts.push(`archive_version ${params.archiveVersion} (supported: ${CURRENT_ARCHIVE_VERSION})`);
  }
  if (params.formatVersion !== undefined) {
    parts.push(
      `format_version ${params.formatVersion} (supported: ${CURRENT_DOCUMENT_FORMAT_VERSION})`,
    );
  }
  if (unsupportedFeatures.length > 0) {
    parts.push(`required features: ${unsupportedFeatures.join(", ")}`);
  }
  const message = `This file requires a newer version of LayoutHero (${parts.join("; ")}). Update LayoutHero to open it. The original file was not changed and can be kept.`;
  return {
    newerFormat: true,
    preserveOriginal: true,
    downgrade: "forbidden",
    updateRequired: true,
    detected: {
      ...(params.archiveVersion !== undefined ? { archiveVersion: params.archiveVersion } : {}),
      ...(params.formatVersion !== undefined ? { formatVersion: params.formatVersion } : {}),
      requiredFeatures,
    },
    supported: {
      archiveVersion: CURRENT_ARCHIVE_VERSION,
      formatVersion: CURRENT_DOCUMENT_FORMAT_VERSION,
      features: [...SUPPORTED_FORMAT_FEATURES],
    },
    unsupportedFeatures,
    message,
  };
}

export function isNewerDocumentVersion(version: number): boolean {
  return version > CURRENT_DOCUMENT_FORMAT_VERSION;
}

export function isNewerArchiveVersion(version: number): boolean {
  return version > CURRENT_ARCHIVE_VERSION;
}

/**
 * Inspect a raw document JSON object for version and required features before
 * deserializing it into the typed model. Returns a newer-format notice when
 * this build must refuse it.
 */
export function inspectRawDocumentForNewerFormat(
  raw: unknown,
): { newerFormat?: NewerFormatNotice; formatVersion?: number; requiredFeatures: string[] } {
  const doc = isPlainRecord(raw) ? raw : {};
  const manifest = isPlainRecord(doc.manifest) ? doc.manifest : null;
  if (!manifest) return { requiredFeatures: [] };
  const version =
    typeof manifest.format_version === "number" && Number.isInteger(manifest.format_version)
      ? manifest.format_version
      : undefined;
  const readFeatures = readRequiredFeatures(manifest.required_features);
  const requiredFeatures = readFeatures.ok ? readFeatures.features : [];
  const invalidFeatures = !readFeatures.ok;
  const newerVersion = version !== undefined && isNewerDocumentVersion(version);
  const unsupported = listUnsupportedFeatures(requiredFeatures);
  if (newerVersion || unsupported.length > 0) {
    return {
      newerFormat: createNewerFormatNotice({
        ...(version !== undefined ? { formatVersion: version } : {}),
        requiredFeatures: invalidFeatures ? ["<invalid required_features>"] : requiredFeatures,
      }),
      ...(version !== undefined ? { formatVersion: version } : {}),
      requiredFeatures,
    };
  }
  return {
    ...(version !== undefined ? { formatVersion: version } : {}),
    requiredFeatures,
  };
}

function defaultLegacyNodes(nodes: unknown): void {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!isPlainRecord(node)) continue;
    if (node.asset_ref === undefined) node.asset_ref = null;
    if (node.component_ref === undefined) node.component_ref = null;
    if (node.overrides === undefined) node.overrides = {};
    if (node.semantic_role === undefined) node.semantic_role = null;
  }
}

export type LegacyV0NormalizeResult =
  | { ok: true; value: Record<string, unknown>; steps: string[] }
  | { ok: false; errorCode: string; message: string; details?: unknown };

/**
 * Stage 1 of the document migration chain: format_version 0 -> 1.
 * Works on a deep copy so the caller's original object/bytes are never mutated.
 */
export function normalizeLegacyV0DocumentRaw(raw: Record<string, unknown>): LegacyV0NormalizeResult {
  const clone = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  if (clone.tokens === undefined) clone.tokens = [];
  if (clone.components === undefined) clone.components = [];
  if (!isPlainRecord(clone.manifest)) {
    return { ok: false, errorCode: "INVALID_TYPE", message: "Document.manifest must be an object" };
  }
  const manifest = clone.manifest;
  manifest.format_version = CURRENT_DOCUMENT_FORMAT_VERSION;
  if (manifest.active_branch === undefined) manifest.active_branch = null;
  const rev = manifest.revision;
  if (typeof rev !== "number" || !Number.isInteger(rev) || rev < 0) {
    return {
      ok: false,
      errorCode: "INVALID_TYPE",
      message: "manifest.revision must be a non-negative integer",
    };
  }
  if (!Number.isSafeInteger(rev) || rev >= Number.MAX_SAFE_INTEGER) {
    return {
      ok: false,
      errorCode: "INVALID_FORMAT",
      message: "manifest.revision overflow",
      details: { revision: rev },
    };
  }
  manifest.revision = rev + 1;
  if (Array.isArray(manifest.pages)) {
    for (const page of manifest.pages) {
      if (isPlainRecord(page)) defaultLegacyNodes(page.nodes);
    }
  }
  if (Array.isArray(clone.components)) {
    for (const component of clone.components) {
      if (!isPlainRecord(component)) continue;
      if (component.overrides_whitelist === undefined) component.overrides_whitelist = [];
      defaultLegacyNodes(component.nodes);
    }
  }
  return { ok: true, value: clone, steps: ["document:0->1"] };
}

/** Raw archive v0 manifest shape: only archive_version and assets are required. */
export interface LegacyV0ManifestShape {
  archive_version: 0;
  assets: Record<string, unknown>;
  required_features?: unknown;
}

export function isLegacyV0Archive(manifest: Record<string, unknown>): boolean {
  return manifest.archive_version === 0;
}
