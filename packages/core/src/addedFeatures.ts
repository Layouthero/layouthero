// The required features added since V4.0, one entry each. Their detection looks at page layers, component
// layers and library release snapshots. The names of V4.0 are not here: release snapshots were never
// looked at for them, and doing it now would change the bytes of old documents.
// Mirrors `added_features.rs`.
import { componentUsesOpacity, nodeUsesOpacity } from "./opacity";
import { componentUsesTextSpacing, nodeUsesTextSpacing } from "./textParagraph";

export interface AddedFeature {
  name: string;
  /** Whether a raw layer needs the name. */
  node?: (node: Record<string, unknown>) => boolean;
  /** Whether a raw component needs the name, apart from its layers. */
  component?: (component: Record<string, unknown>) => boolean;
}

// Arrows and literal names: this module and the modules of the fields import each other through the index.
export const ADDED_FEATURES: readonly AddedFeature[] = [
  { name: "text.spacing.1", node: (node) => nodeUsesTextSpacing(node), component: (component) => componentUsesTextSpacing(component) },
  { name: "paint.opacity.1", node: (node) => nodeUsesOpacity(node), component: (component) => componentUsesOpacity(component) },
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
    .filter(({ node, component }) => (node && nodes.some(node)) || (component && components.some(component)))
    .map(({ name }) => name);
}
