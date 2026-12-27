// V5-F05: which raw documents need `tokens.types.1` and `tokens.bindings.2`. Mirrors `added_features.rs`.
// Ids and kinds come in both forms here: as the model holds them and as the file does.

import { hasColorFactor, itemTokenUses } from "./surfaceTokens";
import { TOKEN_BINDING_PROPERTIES } from "./tokens";

export const TOKEN_TYPES_FEATURE = "tokens.types.1";
export const TOKEN_BINDINGS_FEATURE = "tokens.bindings.2";
export const TOKEN_TYPES_2_FEATURE = "tokens.types.2";
export const TOKEN_BINDINGS_3_FEATURE = "tokens.bindings.3";

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const idText = (value: unknown): unknown => (isRecord(value) ? value.value : value);
const kindText = (value: unknown): unknown => (isRecord(value) ? value.kind : value);

/** The kind each of these three took before the feature; `fill` and `typography` take what they took. */
const FORMER_KIND: Record<string, string> = { gap: "spacing", padding: "spacing", radius: "radius" };

const hasKind = (document: Raw, kinds: readonly string[]): boolean =>
  list(document.tokens).some((token) => kinds.includes(kindText(token.kind) as string));

export const documentUsesVariableTypes = (document: Raw): boolean => hasKind(document, ["number", "text", "boolean"]);

/** Every stored layer: of pages, components and the releases of libraries. */
function layersOf(document: Raw): Raw[] {
  const manifest = isRecord(document.manifest) ? document.manifest : {};
  const releases = list(isRecord(document.library) ? document.library.releases : []);
  const components = [...list(document.components), ...releases.flatMap((release) => list(release.components))];
  return [...list(manifest.pages).flatMap((page) => list(page.nodes)), ...components.flatMap((component) => list(component.nodes))];
}

/** A token of a new kind, or a color with a factor of its own. */
export const documentUsesTokenTypes2 = (document: Raw): boolean =>
  hasKind(document, ["shadow", "font_family", "font_weight", "text_case"]) ||
  layersOf(document).some((layer) => layer.fill_color_opacity !== undefined || hasColorFactor(layer.surface));

/** The first key of `tokens.bindings.3`; those before it, from the sixth on, are `tokens.bindings.2`. */
const FIRST_OF_3 = TOKEN_BINDING_PROPERTIES.indexOf("opacity");

export function documentUsesVariableBindings(document: Raw): boolean {
  const kinds = new Map(list(document.tokens).map((token) => [idText(token.id), kindText(token.kind)]));
  const former: readonly string[] = TOKEN_BINDING_PROPERTIES.slice(0, 5);
  const isNew = (property: string, tokenId: unknown): boolean => {
    if (!former.includes(property)) return (TOKEN_BINDING_PROPERTIES.slice(0, FIRST_OF_3) as readonly string[]).includes(property);
    const kind = kinds.get(tokenId);
    return property in FORMER_KIND && kind !== undefined && kind !== FORMER_KIND[property];
  };
  return usesBinding(document, isNew);
}

export function documentUsesTokenBindings3(document: Raw): boolean {
  const added: readonly string[] = TOKEN_BINDING_PROPERTIES.slice(FIRST_OF_3);
  return usesBinding(document, (property) => added.includes(property)) || layersOf(document).some((layer) => itemTokenUses(layer.surface).length > 0);
}

/** Whether a layer, an override, a variant or an allowed key binds something `isNew` says yes to. */
function usesBinding(document: Raw, isNew: (property: string, tokenId: unknown) => boolean): boolean {
  /** A key such as `label.token_bindings.width` and the override stored under it. */
  const keyIsNew = (key: unknown, value: unknown): boolean =>
    typeof key === "string" &&
    key.includes("token_bindings.") &&
    isNew(key.slice(key.lastIndexOf(".") + 1), isRecord(value) ? value.token_id : undefined);
  const entries = (value: unknown): [string, unknown][] => (isRecord(value) ? Object.entries(value) : []);
  const node = (layer: Raw): boolean =>
    entries(layer.token_bindings).some(([property, id]) => id != null && isNew(property, idText(id))) ||
    entries(layer.overrides).some(([key, value]) => keyIsNew(key, value));
  const component = (value: Raw): boolean =>
    (Array.isArray(value.overrides_whitelist) && value.overrides_whitelist.some((key) => keyIsNew(key, undefined))) ||
    list(value.variants).some((variant) => entries(variant.properties).some(([key, set]) => keyIsNew(key, set))) ||
    list(value.properties).some((property) => keyIsNew(property.target, property.default)) ||
    list(value.nodes).some(node);

  const manifest = isRecord(document.manifest) ? document.manifest : {};
  const releases = list(isRecord(document.library) ? document.library.releases : []);
  return (
    list(manifest.pages).some((page) => list(page.nodes).some(node)) ||
    [...list(document.components), ...releases.flatMap((release) => list(release.components))].some(component)
  );
}
