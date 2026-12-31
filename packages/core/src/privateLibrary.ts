// A saved style, a variable or a component that only withheld layers use says what those layers look like and hold, so
// neither an agent nor a model is told of it. One that a layer in sight uses, or that no layer uses at all, is the
// person's library. The server for agents and the requests of the assistant ask this one place.
import { propertyTargets } from "./componentProperties";
import { tokenAliasTargets } from "./tokens";
import { withheldWrites } from "./withheldWrites";
import type { Document, Node } from "./index";

export interface PrivateLibrary {
  tokens: ReadonlySet<string>;
  styles: ReadonlySet<string>;
  components: ReadonlySet<string>;
  /** The layers of those components. */
  layers: ReadonlySet<string>;
  withoutWrites: Document;
}

const textField = /(?:^|\.)(text|name|characters|label|alt|title|description|bullet|prefix|suffix)$/;

/** References are not inferred from literal words a person writes. */
function named(value: unknown, ids: ReadonlySet<string>, into = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    if (ids.has(value)) into.add(value);
  } else if (typeof value === "object" && value !== null) {
    for (const [field, item] of Object.entries(value)) {
      if (typeof item !== "string" || !textField.test(field)) named(item, ids, into);
    }
  }
  return into;
}

/**
 * What only `withheld` layers use. The set holds every such layer: also those inside a withheld one, and the layers of
 * components.
 */
export function privateLibrary(document: Document, withheld: ReadonlySet<string>, includeHidden: boolean): PrivateLibrary {
  const components = new Map(document.components.map((component) => [component.id.value, component]));
  const componentIds = new Set(components.keys());
  const pageLayers = document.manifest.pages.flatMap((page) => page.nodes);
  const allLayers = [...pageLayers, ...document.components.flatMap((component) => component.nodes)];
  const heldWrites = withheldWrites(document, withheld, includeHidden);
  const omit = new Map(allLayers.map((layer) => [layer, heldWrites.instance(layer)]));
  if (withheld.size === 0 && !document.library?.releases.length && allLayers.every((layer) => omit.get(layer)!.size === 0)) {
    return { withoutWrites: document, tokens: new Set(), styles: new Set(), components: new Set(), layers: new Set() };
  }
  const split = (values: Record<string, unknown>, held: (key: string) => boolean, toPrivate: boolean) =>
    Object.fromEntries(Object.entries(values).filter(([key]) => held(key) === toPrivate));
  const written = (layer: Node, toPrivate: boolean) =>
    split(layer.overrides, (key) => omit.get(layer)!.has(key), toPrivate);
  const placedIn = (layers: readonly Node[], open: boolean) => layers.map((layer) => [layer.component_ref?.value, open ? written(layer, false) : layer.overrides]);
  const variantsOf = (component: Document["components"][number], toPrivate: boolean) =>
    (component.variants ?? []).map((variant) => ({
      ...variant, properties: split(variant.properties, (key) => heldWrites.component(component, key), toPrivate),
    }));
  const propertiesOf = (component: Document["components"][number], toPrivate: boolean) =>
    (component.properties ?? []).filter((property) => {
      const targets = propertyTargets(property);
      return (targets.length > 0 && targets.every((key) => heldWrites.component(component, key))) === toPrivate;
    });
  const ownSettings = (component: Document["components"][number], open: boolean) =>
    open ? [propertiesOf(component, false), variantsOf(component, false)] : [component.properties, component.variants];

  // Include components that are unused, plus everything reached from visible uses.
  const placedAnywhere = named(placedIn(pageLayers, false), componentIds);
  for (const [id, component] of components) {
    for (const other of named([placedIn(component.nodes, false), ownSettings(component, false)], componentIds)) if (other !== id) placedAnywhere.add(other);
  }
  // A variant is placed with its whole set, so the others of the set are not unused.
  for (const set of document.component_sets ?? []) {
    const members = named(set, componentIds);
    if ([...members].some((id) => placedAnywhere.has(id))) for (const member of members) placedAnywhere.add(member);
  }
  const rootsHeld = new Set(document.components.filter((component) => withheld.has(component.root_node_id.value)).map((component) => component.id.value));
  const seen = named(placedIn(pageLayers.filter((layer) => !withheld.has(layer.id.value)), true), componentIds);
  for (const id of componentIds) if (!placedAnywhere.has(id)) seen.add(id);
  for (const id of rootsHeld) seen.delete(id);
  for (const id of seen) {
    const component = components.get(id)!;
    const inSight = component.nodes.filter((layer) => !withheld.has(layer.id.value));
    for (const other of named([placedIn(inSight, true), ownSettings(component, true)], componentIds)) if (!rootsHeld.has(other)) seen.add(other);
    for (const set of document.component_sets ?? []) {
      const members = named(set, componentIds);
      if (members.has(id)) for (const member of members) if (!rootsHeld.has(member)) seen.add(member);
    }
  }
  const gone = new Set([...componentIds].filter((id) => !seen.has(id)));

  const shown: Node[] = [];
  const hidden: Node[] = [];
  for (const layer of pageLayers) (withheld.has(layer.id.value) ? hidden : shown).push(layer);
  // A release keeps its components as they were: an instance under a pin shows those, and a layer that is private there
  // may be gone from the component as it is now.
  const released = (document.library?.releases ?? []).flatMap((release) => release.components);
  for (const component of released) for (const layer of component.nodes) omit.set(layer, heldWrites.instance(layer));
  const everyComponent = [...document.components, ...released];
  for (const component of everyComponent) {
    const held = heldWrites.layersOf(component);
    for (const layer of component.nodes) (gone.has(component.id.value) || held.has(layer.id.value) ? hidden : shown).push(layer);
  }
  const offered = everyComponent.filter((component) => !gone.has(component.id.value)).map((component) => ownSettings(component, true));
  const writtenToPrivate = [
    ...[...omit.keys()].map((layer) => written(layer, true)),
    ...everyComponent.map((component) => gone.has(component.id.value)
      ? ownSettings(component, false) : [variantsOf(component, true), propertiesOf(component, true)]),
  ];

  const styles = document.styles ?? [];
  const styleIds = new Set(styles.map((style) => style.id.value));
  const stylesIn = (value: unknown) => named(value, styleIds);
  const inSightStyles = stylesIn([shown.map((layer) => [layer.style, layer.effect_style, written(layer, false)]), offered]);
  const goneStyles = new Set([...stylesIn([hidden.map((layer) => [layer.style, layer.effect_style, layer.overrides]), writtenToPrivate])].filter((id) => !inSightStyles.has(id)));

  const tokens = new Map(document.tokens.map((token) => [token.id.value, token]));
  const tokenIds = new Set(tokens.keys());
  /** The variables of `layers` and `others`, and those they point at. */
  const tokensOf = (layers: unknown, others: unknown) => {
    const found = named([layers, others], tokenIds);
    for (const id of found) for (const target of tokenAliasTargets(tokens.get(id)!)) if (tokenIds.has(target)) found.add(target);
    return found;
  };
  // A page may bind its own color to a variable.
  const pages = document.manifest.pages.map((page) => ({ ...page, nodes: null, name: null, ordered_root_ids: null }));
  const bare = (layers: readonly Node[]) => layers.map((layer) => ({ ...layer, id: null, parent_id: null, children: null, name: null }));
  const seenLayers = bare(shown.map((layer) => ({ ...layer, overrides: written(layer, false) })));
  const inSightTokens = tokensOf(seenLayers, [styles.filter((style) => !goneStyles.has(style.id.value)), offered, pages]);
  const goneTokens = new Set([...tokensOf(bare(hidden), [styles.filter((style) => goneStyles.has(style.id.value)), writtenToPrivate])].filter((id) => !inSightTokens.has(id)));

  const clean = (node: Node) => omit.get(node)!.size === 0 ? node : { ...node, overrides: written(node, false) };
  const withoutWrites: Document = {
    ...document,
    manifest: { ...document.manifest, pages: document.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.filter((node) => !withheld.has(node.id.value)).map(clean) })) },
    components: document.components.map((component) => ({
      ...component, nodes: component.nodes.filter((node) => !withheld.has(node.id.value)).map(clean),
      ...(component.variants ? { variants: variantsOf(component, false) } : {}),
      ...(component.properties ? { properties: propertiesOf(component, false) } : {}),
    })),
  };

  return {
    withoutWrites,
    tokens: goneTokens,
    styles: goneStyles,
    components: gone,
    layers: new Set([...gone].flatMap((id) => components.get(id)!.nodes.map((layer) => layer.id.value))),
  };
}
