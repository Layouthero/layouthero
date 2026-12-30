// A saved style, a variable or a component that only withheld layers use says what those layers look like and hold, so
// an agent is not told of it. One that a layer in sight uses, or that no layer uses at all, is the person's library.
import type { Document, Node } from "@layouthero/core";

export interface PrivateLibrary {
  tokens: ReadonlySet<string>;
  styles: ReadonlySet<string>;
  components: ReadonlySet<string>;
  /** The layers of those components. */
  layers: ReadonlySet<string>;
}

/** The strings in `value` that are one of `ids`. */
function named(value: unknown, ids: ReadonlySet<string>, into = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    if (ids.has(value)) into.add(value);
  } else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) named(item, ids, into);
  }
  return into;
}

export function privateLibrary(document: Document, withheld: ReadonlySet<string>): PrivateLibrary {
  if (withheld.size === 0) return { tokens: new Set(), styles: new Set(), components: new Set(), layers: new Set() };
  const components = new Map(document.components.map((component) => [component.id.value, component]));
  const componentIds = new Set(components.keys());
  const pageLayers = document.manifest.pages.flatMap((page) => page.nodes);
  // What an instance or a variant writes is keyed by the part it is written to: "part.fill", "nested/part.fill".
  const toWithheld = (key: string) => withheld.has(key.split(".")[0]!.split("/").pop()!);
  const written = (values: object | null | undefined, toPrivate: boolean) =>
    Object.fromEntries(Object.entries(values ?? {}).filter(([key]) => toWithheld(key) === toPrivate));
  const placedIn = (layers: readonly Node[]) => layers.map((layer) => [layer.component_ref?.value, written(layer.overrides, false)]);
  const variantsOf = (component: Document["components"][number], toPrivate: boolean) =>
    (component.variants ?? []).map((variant) => ({ ...variant, properties: written(variant.properties, toPrivate) }));
  const ownSettings = (id: string) => [components.get(id)!.properties, variantsOf(components.get(id)!, false)];

  // What is in sight: what a layer in sight places, what is placed nowhere, and all that those place or offer.
  const placedAnywhere = named(placedIn(pageLayers), componentIds);
  for (const [id, component] of components) {
    for (const other of named([placedIn(component.nodes), ownSettings(id)], componentIds)) if (other !== id) placedAnywhere.add(other);
  }
  const seen = named(placedIn(pageLayers.filter((layer) => !withheld.has(layer.id.value))), componentIds);
  for (const id of componentIds) if (!placedAnywhere.has(id)) seen.add(id);
  // A set iterates over what is added to it while it is walked.
  for (const id of seen) {
    const inSight = components.get(id)!.nodes.filter((layer) => !withheld.has(layer.id.value));
    for (const other of named([placedIn(inSight), ownSettings(id)], componentIds)) seen.add(other);
    for (const set of document.component_sets ?? []) {
      const members = named(set, componentIds);
      if (members.has(id)) for (const member of members) seen.add(member);
    }
  }
  const gone = new Set([...componentIds].filter((id) => !seen.has(id)));

  const shown: Node[] = [];
  const hidden: Node[] = [];
  for (const layer of pageLayers) (withheld.has(layer.id.value) ? hidden : shown).push(layer);
  for (const component of document.components) {
    for (const layer of component.nodes) (gone.has(component.id.value) || withheld.has(layer.id.value) ? hidden : shown).push(layer);
  }
  const offered = document.components.filter((component) => !gone.has(component.id.value)).map((component) => ownSettings(component.id.value));
  const writtenToPrivate = [
    ...[...pageLayers, ...document.components.flatMap((component) => component.nodes)].map((layer) => written(layer.overrides, true)),
    ...document.components.flatMap((component) => variantsOf(component, true).map((variant) => variant.properties)),
  ];

  const styles = document.styles ?? [];
  const styleIds = new Set(styles.map((style) => style.id.value));
  const stylesIn = (value: unknown) => named(value, styleIds);
  const inSightStyles = stylesIn([shown.map((layer) => [layer.style, layer.effect_style, written(layer.overrides, false)]), offered]);
  const goneStyles = new Set([...stylesIn([hidden.map((layer) => [layer.style, layer.effect_style, layer.overrides]), writtenToPrivate])].filter((id) => !inSightStyles.has(id)));

  const tokens = new Map(document.tokens.map((token) => [token.id.value, token]));
  const tokenIds = new Set(tokens.keys());
  /** The variables of `layers` and `others`, and those they point at. */
  const tokensOf = (layers: unknown, others: unknown) => {
    const found = named([layers, others], tokenIds);
    for (const id of found) {
      const { id: _own, name: _name, ...token } = tokens.get(id)!;
      named(token, tokenIds, found);
    }
    return found;
  };
  // A page may bind its own color to a variable.
  const pages = document.manifest.pages.map((page) => ({ ...page, nodes: null, name: null, ordered_root_ids: null }));
  const bare = (layers: readonly Node[]) => layers.map((layer) => ({ ...layer, id: null, parent_id: null, children: null, name: null }));
  const seenLayers = bare(shown).map((layer) => ({ ...layer, overrides: written(layer.overrides, false) }));
  const inSightTokens = tokensOf(seenLayers, [styles.filter((style) => !goneStyles.has(style.id.value)), offered, pages]);
  const goneTokens = new Set([...tokensOf(bare(hidden), [styles.filter((style) => goneStyles.has(style.id.value)), writtenToPrivate])].filter((id) => !inSightTokens.has(id)));

  return {
    tokens: goneTokens,
    styles: goneStyles,
    components: gone,
    layers: new Set([...gone].flatMap((id) => components.get(id)!.nodes.map((layer) => layer.id.value))),
  };
}
