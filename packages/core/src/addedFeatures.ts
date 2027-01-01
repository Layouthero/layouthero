// The required features added since V4.0, one entry each. Their detection looks at page layers, component
// layers, library release snapshots and, for what is kept beside them, the document itself. The names of V4.0 are not here: release snapshots were never
// looked at for them, and doing it now would change the bytes of old documents.
// Mirrors `added_features.rs`.
import { COMPONENT_DESCRIPTION_FEATURE, componentUsesDescription } from "./componentDescription";
import { EXPORT_ELEMENTS_FEATURE, nodeUsesElement } from "./elements";
import { LINKS_SITE_FEATURE, componentUsesSiteLink, nodeUsesSiteLink } from "./links";
import { SITE_SEARCH_FEATURE, documentUsesSiteSearch } from "./siteSearch";
import { SITE_FILES_FEATURE, documentUsesSiteFiles } from "./siteFiles";
import { componentUsesIcons, nodeUsesIcons } from "./icons";
import { componentUsesProperties2 } from "./componentProperties";
import { documentUsesComponentSets, documentUsesComponentStates, documentUsesWidthVariant, WIDTH_VARIANT_FEATURE } from "./componentSets";
import { componentUsesGridTracks, nodeUsesGridTracks } from "./gridTracks";
import { documentUsesPageGuides, nodeUsesGuides } from "./guides";
import { EXPORT_SETTINGS_FEATURE, documentUsesExportSettings, nodeUsesExportSettings } from "./exportSettings";
import { EXPORT_READING_FEATURE, documentUsesLanguage, nodeUsesAccessibility } from "./reading";
import { componentUsesOpacity, nodeUsesOpacity } from "./opacity";
import {
  documentUsesCanvasColor,
  nodeUsesAddedBlend,
  nodeUsesAddedEffects,
  nodeUsesClipOff,
  nodeUsesOnContent,
  nodeUsesStrokeFields,
  nodeUsesTextEffects,
} from "./paintFields";
import {
  componentUsesTextLanguage,
  componentUsesTextLayout,
  componentUsesTextLists,
  componentUsesTextSpacing,
  nodeUsesTextLanguage,
  componentUsesChinese,
  nodeUsesChinese,
  valuesOfLanguagePropertiesUseChinese,
  nodeUsesTextLayout,
  nodeUsesTextLists,
  nodeUsesTextSpacing,
} from "./textParagraph";
import { componentUsesTextRuns, nodeUsesTextRuns } from "./textRuns";

import { nodeUsesShapes, strokesUseHeads } from "./shapes";
import { nodeUsesPathBox } from "./pathBox";
import { PROJECT_FONTS_FEATURE, componentNamesProjectFace, nodeNamesProjectFace } from "./projectFonts";
import {
  TOKEN_BINDINGS_FEATURE,
  TOKEN_BINDINGS_3_FEATURE,
  TOKEN_TYPES_2_FEATURE,
  documentUsesTokenBindings3,
  documentUsesTokenTypes2,
  TOKEN_TYPES_FEATURE,
  documentUsesVariableBindings,
  documentUsesVariableTypes,
} from "./variableFeatures";
import { documentUsesTokenLibrary } from "./tokenLibrary";
import { documentUsesModes, nodeNamesModes } from "./modes";
import { TEXT_CHINESE_FEATURE, TEXT_CJK_FEATURE, TEXT_EMOJI_FEATURE, documentCjkLanguage, documentUsesEmojiFont, isChineseLanguage } from "./scriptFonts";
import { ANIMATED_PICTURES_FEATURE, documentUsesAnimatedPictures } from "./animatedPictures";

export interface AddedFeature {
  name: string;
  /** Whether a raw layer needs the name. */
  node?: (node: Record<string, unknown>) => boolean;
  /** Whether a raw component needs the name, apart from its layers. */
  component?: (component: Record<string, unknown>) => boolean;
  /** Whether the raw document needs the name by a list of its own. */
  document?: (document: Record<string, unknown>) => boolean;
}

// Arrows and literal names: this module and the modules of the fields import each other through the index.
export const ADDED_FEATURES: readonly AddedFeature[] = [
  { name: "text.spacing.1", node: (node) => nodeUsesTextSpacing(node), component: (component) => componentUsesTextSpacing(component) },
  { name: "paint.opacity.1", node: (node) => nodeUsesOpacity(node), component: (component) => componentUsesOpacity(component) },
  {
    name: PROJECT_FONTS_FEATURE,
    node: nodeNamesProjectFace,
    component: componentNamesProjectFace,
    // Text styles name a family of this list, so they need no look of their own.
    document: (document) => Array.isArray(document.fonts) && document.fonts.length > 0,
  },
  { name: "text.runs.1", node: (node) => nodeUsesTextRuns(node), component: (component) => componentUsesTextRuns(component) },
  { name: "text.paragraph.2", node: (node) => nodeUsesTextLayout(node), component: (component) => componentUsesTextLayout(component) },
  { name: "text.lists.1", node: (node) => nodeUsesTextLists(node), component: (component) => componentUsesTextLists(component) },
  { name: "paint.strokes.2", node: (node) => nodeUsesStrokeFields(node) },
  { name: "paint.clip.1", node: (node) => nodeUsesClipOff(node) },
  { name: "paint.on-content.1", node: (node) => nodeUsesOnContent(node) },
  { name: "page.canvas.1", document: (document) => documentUsesCanvasColor(document) },
  { name: "paint.on-content.2", node: (node) => nodeUsesTextEffects(node) },
  { name: "paint.blend.2", node: (node) => nodeUsesAddedBlend(node) },
  { name: "paint.effects.2", node: (node) => nodeUsesAddedEffects(node) },
  { name: "icons.1", node: (node) => nodeUsesIcons(node), component: (component) => componentUsesIcons(component) },
  { name: TOKEN_TYPES_FEATURE, document: (document) => documentUsesVariableTypes(document) },
  { name: TOKEN_BINDINGS_FEATURE, document: (document) => documentUsesVariableBindings(document) },
  { name: TOKEN_TYPES_2_FEATURE, document: (document) => documentUsesTokenTypes2(document) },
  { name: TOKEN_BINDINGS_3_FEATURE, document: (document) => documentUsesTokenBindings3(document) },
  { name: "tokens.library.1", document: (document) => documentUsesTokenLibrary(document) },
  { name: "tokens.modes.2", node: (node) => nodeNamesModes(node), document: (document) => documentUsesModes(document) },
  // A variable that chooses the variant of an instance.
  { name: "tokens.bindings.4", node: (node) => isRecord(node.variant_tokens) && Object.keys(node.variant_tokens).length > 0 },
  {
    name: "styles.saved.1",
    node: (node) => typeof node.style === "string" || typeof node.effect_style === "string",
    document: (document) => Array.isArray(document.styles) && document.styles.length > 0,
  },
  // A style that holds corners: an older build would drop them, so it refuses the document.
  { name: "styles.corners.1", document: (document) => Array.isArray(document.styles) && document.styles.some((style) => isRecord(style) && isRecord(style.corners)) },
  { name: "components.properties.2", component: (component) => componentUsesProperties2(component) },
  // Sets stand beside the components: the live list and the list a library release recorded.
  { name: "components.sets.1", document: (document) => documentUsesComponentSets(document) },
  {
    name: "components.overrides.2",
    node: (node) => Object.keys(isRecord(node.overrides) ? node.overrides : {}).some(isNewLookKey),
    component: (component) => Array.isArray(component.locked_overrides) && component.locked_overrides.length > 0,
  },
  { name: "components.follow.1", component: (component) => component.update_by_hand === true },
  { name: "components.sizing.1", node: (node) => Array.isArray(node.own_size) && node.own_size.some((side) => side === true) },
  { name: COMPONENT_DESCRIPTION_FEATURE, component: (component) => componentUsesDescription(component) },
  // One axis of a set may name the looks of a control.
  { name: "components.states.1", document: (document) => documentUsesComponentStates(document) },
  // A set may name the axis whose value follows the width range.
  { name: WIDTH_VARIANT_FEATURE, document: (document) => documentUsesWidthVariant(document) },
  { name: TEXT_EMOJI_FEATURE, document: (document) => documentUsesEmojiFont(document) },
  {
    name: TEXT_CJK_FEATURE,
    node: (node) => nodeUsesTextLanguage(node),
    component: (component) => componentUsesTextLanguage(component),
    document: (document) => documentCjkLanguage(document) !== undefined,
  },
  {
    name: TEXT_CHINESE_FEATURE,
    node: (node) => nodeUsesChinese(node),
    component: (component) => componentUsesChinese(component),
    document: (document) => {
      if (isChineseLanguage(documentCjkLanguage(document))) return true;
      const { components, nodes } = ownersOf(document);
      return valuesOfLanguagePropertiesUseChinese(components, nodes);
    },
  },
  { name: EXPORT_SETTINGS_FEATURE, node: (node) => nodeUsesExportSettings(node), document: (document) => documentUsesExportSettings(document) },
  { name: ANIMATED_PICTURES_FEATURE, document: (document) => documentUsesAnimatedPictures(document) },
  { name: "guides.1", node: (node) => nodeUsesGuides(node), document: (document) => documentUsesPageGuides(document) },
  { name: "layout.grid-tracks.1", node: (node) => nodeUsesGridTracks(node), component: (component) => componentUsesGridTracks(component) },
  { name: EXPORT_ELEMENTS_FEATURE, node: (node) => nodeUsesElement(node) },
  { name: LINKS_SITE_FEATURE, node: (node) => nodeUsesSiteLink(node), component: (component) => componentUsesSiteLink(component) },
  { name: SITE_SEARCH_FEATURE, document: (document) => documentUsesSiteSearch(document) },
  { name: SITE_FILES_FEATURE, document: (document) => documentUsesSiteFiles(document) },
  { name: EXPORT_READING_FEATURE, node: (node) => nodeUsesAccessibility(node), document: (document) => documentUsesLanguage(document) },
  {
    name: "shapes.1",
    node: (node) => nodeUsesShapes(node),
    document: (document) => Array.isArray(document.styles) && document.styles.some((style) => isRecord(style) && strokesUseHeads(style.strokes)),
  },
  { name: "paint.path-box.1", node: (node) => nodeUsesPathBox(node) },
];

const NEW_LOOK_SUFFIXES = new Set(["surface.fills", "surface.strokes", "surface.shadows", "surface.blur", "surface.more_blur", "asset_ref", "style", "effect_style"]);
/** A new look key, flat or nested: its last path segment ends in one of the new suffixes. */
function isNewLookKey(key: string): boolean {
  const last = key.slice(key.lastIndexOf("/") + 1);
  return NEW_LOOK_SUFFIXES.has(last) || [...NEW_LOOK_SUFFIXES].some((suffix) => last.endsWith(`.${suffix}`));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

/** The components of a raw document, those of releases too, and every layer of pages and components. */
function ownersOf(document: unknown): { components: Record<string, unknown>[]; nodes: Record<string, unknown>[] } {
  const doc = isRecord(document) ? document : {};
  const manifest = isRecord(doc.manifest) ? doc.manifest : {};
  const releases = list(isRecord(doc.library) ? doc.library.releases : []);
  const components = [...list(doc.components), ...releases.flatMap((release) => list(release.components))];
  return { components, nodes: [...list(manifest.pages), ...components].flatMap((owner) => list(owner.nodes)) };
}

/** The names of `added` that the content of a raw document needs. */
export function addedFeaturesOf(document: unknown, added: readonly AddedFeature[] = ADDED_FEATURES): string[] {
  const { components, nodes } = ownersOf(document);
  return added
    .filter(({ node, component, document: whole }) => whole?.(isRecord(document) ? document : {}) || (node && nodes.some(node)) || (component && components.some(component)))
    .map(({ name }) => name);
}
