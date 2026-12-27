// The required features added since V4.0, one entry each. Their detection looks at page layers, component
// layers, library release snapshots and, for what is kept beside them, the document itself. The names of V4.0 are not here: release snapshots were never
// looked at for them, and doing it now would change the bytes of old documents.
// Mirrors `added_features.rs`.
import { componentUsesIcons, nodeUsesIcons } from "./icons";
import { componentUsesProperties2 } from "./componentProperties";
import { documentUsesComponentSets } from "./componentSets";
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
  componentUsesTextLayout,
  componentUsesTextLists,
  componentUsesTextSpacing,
  nodeUsesTextLayout,
  nodeUsesTextLists,
  nodeUsesTextSpacing,
} from "./textParagraph";
import { componentUsesTextRuns, nodeUsesTextRuns } from "./textRuns";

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
  { name: "components.properties.2", component: (component) => componentUsesProperties2(component) },
  // Sets stand beside the components: the live list and the list a library release recorded.
  { name: "components.sets.1", document: (document) => documentUsesComponentSets(document) },
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

/** The names of `added` that the content of a raw document needs. */
export function addedFeaturesOf(document: unknown, added: readonly AddedFeature[] = ADDED_FEATURES): string[] {
  const doc = isRecord(document) ? document : {};
  const manifest = isRecord(doc.manifest) ? doc.manifest : {};
  const releases = list(isRecord(doc.library) ? doc.library.releases : []);
  const components = [...list(doc.components), ...releases.flatMap((release) => list(release.components))];
  const nodes = [...list(manifest.pages), ...components].flatMap((owner) => list(owner.nodes));
  return added
    .filter(({ node, component, document: whole }) => whole?.(doc) || (node && nodes.some(node)) || (component && components.some(component)))
    .map(({ name }) => name);
}
