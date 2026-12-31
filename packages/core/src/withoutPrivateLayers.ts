// The document as an export may show it: private and confidential layers left out, by default.
// The caller's document is never changed, and when nothing is private the same object comes back.
import { parseId, type Component, type Document, type Node, type Page, type Token } from "./index";
import { propertyTargets } from "./componentProperties";
import {
  findComponentProperty,
  parsePropertyPath,
  resolveNestedOverridePath,
  swapValues,
  type ComponentProperty,
} from "./components";
import { dropResting, orphanedResting, ownsKey, siblingsOf, type ComponentSet } from "./componentSets";
import { documentInUse, setsForValues } from "./library";
import { tokenAliasTargets } from "./tokens";
import { withheldLayerIds } from "./withheld";

export interface LeftOutLayer {
  id: string;
  name: string;
  where: "page" | "component";
  holderId: string;
  holderName: string;
  /** Layers inside it. */
  inside: number;
}

export interface PublicDocument {
  document: Document;
  left: LeftOutLayer[];
}

/** What decides whether a key names a left-out layer: the components, the sets they are variants in, and the layers. */
interface Rule {
  components: readonly Component[];
  sets: readonly ComponentSet[];
  left: ReadonlySet<string>;
}

/** A part of a key that is a left-out layer, when the key cannot be resolved as a path. */
function keyPartsNameLeftOut(key: string, left: ReadonlySet<string>): boolean {
  return key.split(/[./]/).some((part) => left.has(part));
}

/** One path in one component (`<layer id>.text.characters`, or a root property). */
function singleKeyNamesLeftOut(component: Component, key: string, { left }: Rule): boolean {
  const parsed = parsePropertyPath(component, key);
  return parsed.ok ? left.has(parsed.targetNodeId.value) : keyPartsNameLeftOut(key, left);
}

/**
 * Whether a key without a path names a left-out layer of the component, by a property or by the layer itself. A key
 * the component does not have can wait for another variant of its set: then that variant says what it names.
 */
function ownKeyNamesLeftOut(component: Component, key: string, rule: Rule): boolean {
  const declared = findComponentProperty(component, key);
  if (declared) return onlyWritesLeftOut(component, declared, rule);
  if (singleKeyNamesLeftOut(component, key, rule)) return true;
  if (ownsKey(component, key)) return false;
  return siblingsOf(rule.sets, component.id.value, rule.components).some((sibling) => {
    const theirs = findComponentProperty(sibling, key);
    return theirs !== undefined && theirs !== null && onlyWritesLeftOut(sibling, theirs, rule);
  });
}

/**
 * Whether a key names a layer that is left out, following nested paths through the components
 * (`a/b.text`: `a` is an instance layer in the component, `b` a layer of its component). A key that
 * cannot be resolved still goes when one of its parts is a left-out layer: an override not on the
 * whitelist can hold a value for such a layer. `values` are those of the instance: a swap among them
 * decides which component the path goes through. A value that rests for a component that is not chosen
 * now goes whenever something is left out, because nothing says whose words it holds.
 */
function keyNamesLeftOut(component: Component, key: string, rule: Rule, values: Record<string, unknown> = {}): boolean {
  if (!key.includes("/")) return singleKeyNamesLeftOut(component, key, rule);
  const { components, left, sets } = rule;
  const nested = resolveNestedOverridePath(component, key, components, values);
  // With sets of variants, a path that leads nowhere can wait for another variant.
  if (!nested.ok) return nested.resting === true || sets.length > 0 || keyPartsNameLeftOut(key, left);
  if (nested.chain.some((segment) => left.has(segment.value))) return true;
  return ownKeyNamesLeftOut(nested.targetComponent, nested.finalKey, rule);
}

/** Whether a component property has nothing to write to but layers that are left out. */
function onlyWritesLeftOut(component: Component, property: ComponentProperty, rule: Rule): boolean {
  const targets = propertyTargets(property);
  return targets.length > 0 && targets.every((target) => keyNamesLeftOut(component, target, rule));
}

/** Whether an override key of an instance names a layer that is left out. */
function overrideNamesLeftOut(component: Component, key: string, rule: Rule, values: Record<string, unknown>): boolean {
  return key.includes("/") ? keyNamesLeftOut(component, key, rule, values) : ownKeyNamesLeftOut(component, key, rule);
}

/** The sets without the variants that are left out, and without the words only those had. */
function setsWithout(sets: readonly ComponentSet[], gone: ReadonlySet<string>): ComponentSet[] {
  return sets.flatMap((set) => {
    const members = set.members.filter((member) => !gone.has(member.component_id.value));
    if (members.length === set.members.length) return [set];
    if (members.length === 0) return [];
    const removed = set.members.filter((member) => gone.has(member.component_id.value));
    const axes = set.axes.map((axis, index) => {
      const values = axis.values.filter(
        (value) => members.some((member) => member.values[index] === value) || !removed.some((member) => member.values[index] === value),
      );
      const { switch_on, states, ...rest } = axis;
      // When the default member goes, the next member becomes the default; a look on its value
      // would be the rest value, which a state may not be.
      const restValue = members[0]?.values[index];
      const kept = states
        ? Object.fromEntries(Object.entries(states).filter(([, value]) => values.includes(value) && value !== restValue))
        : undefined;
      return {
        ...rest,
        values,
        ...(switch_on !== undefined && values.length === 2 ? { switch_on } : {}),
        ...(kept !== undefined && Object.keys(kept).length > 0 ? { states: kept } : {}),
      };
    });
    return [{ ...set, axes, members }];
  });
}

function countInside(node: Node, byId: ReadonlyMap<string, Node>): number {
  let count = 0;
  const stack = [...node.children.map((child) => child.value)];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    count += 1;
    const child = byId.get(id);
    if (child) stack.push(...child.children.map((entry) => entry.value));
  }
  return count;
}

/** Private material in a list of components alone, as in a stored library or a release beside the one in use. */
function hasPrivateInComponents(components: readonly Component[]): boolean {
  if (components.length === 0) return false;
  const probe = { manifest: { pages: [] }, components } as unknown as Document;
  return withheldLayerIds(probe, { includeHidden: true }).length > 0;
}

/** A component that draws nothing and takes no space, under ids nobody else has. */
function emptyComponent(taken: ReadonlySet<string>): Component {
  const free = (base: string): string => {
    let id = base;
    for (let index = 1; taken.has(id); index += 1) id = `${base}-${index}`;
    return id;
  };
  const root = parseId(free("left-out-root"));
  return {
    id: parseId(free("left-out")),
    name: "Left out",
    root_node_id: root,
    nodes: [
      {
        id: root,
        kind: "frame",
        name: "Left out",
        parent_id: null,
        children: [],
        visible: false,
        locked: false,
        geometry: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
        layout: { kind: "none" },
        size_mode: ["fixed", "fixed"],
        min: [0, 0],
        max: [0, 0],
        paint: { kind: "none" },
        asset_ref: null,
        component_ref: null,
        overrides: {},
        semantic_role: null,
      },
    ],
    overrides_whitelist: [],
  };
}

/** The variables that the layers write their words from, `written`, or bind to anything at all. */
function boundVariables(document: Pick<Document, "manifest" | "components">, written: boolean): Set<string> {
  const found = new Set<string>();
  const add = (value: unknown): void => {
    const record = value as { value?: unknown; token_id?: unknown } | null | undefined;
    const id = typeof value === "string" ? value : typeof record?.value === "string" ? record.value : record?.token_id;
    if (typeof id === "string") found.add(id);
  };
  const bindings = (value: Record<string, unknown> | null | undefined): void => {
    for (const [property, id] of Object.entries(value ?? {})) if (!written || property === "characters") add(id);
  };
  const nodes = [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)];
  for (const node of nodes) {
    bindings(node.token_bindings as Record<string, unknown> | null | undefined);
    for (const [key, value] of Object.entries(node.overrides)) {
      if (key.endsWith("token_bindings.characters")) add(value);
      else if (key.endsWith("token_bindings")) bindings(value as Record<string, unknown>);
    }
    if (!written) for (const id of Object.values(node.variant_tokens ?? {})) add(id);
  }
  for (const component of document.components) {
    for (const variant of component.variants ?? []) {
      for (const [key, value] of Object.entries(variant.properties)) {
        if (key.endsWith("token_bindings.characters")) add(value);
        else if (key.endsWith("token_bindings")) bindings(value as Record<string, unknown>);
      }
    }
  }
  return found;
}

/** `ids` and every variable one of them stands for, in any theme or mode. */
function withAliased(tokens: readonly Token[], ids: ReadonlySet<string>): Set<string> {
  const byId = new Map(tokens.map((token) => [token.id.value, token]));
  const out = new Set(ids);
  // A set may grow while it is walked: what is added is walked too.
  for (const id of out) {
    const token = byId.get(id);
    if (!token) continue;
    for (const target of tokenAliasTargets(token)) out.add(target);
  }
  return out;
}

/**
 * The words of a layer that is left out do not go out as the value of its variable either. A text variable that only
 * such layers write their words from is emptied; one that a layer that stays uses, or that no layer uses, is kept.
 */
function withoutWords(document: Document, shown: Document): Token[] {
  const before = withAliased(document.tokens, boundVariables(document, true));
  const stays = withAliased(document.tokens, boundVariables(shown, false));
  const blank = (modes: object) => Object.fromEntries(Object.keys(modes).map((mode) => [mode, ""]));
  return shown.tokens.map((token) => {
    if (token.kind.kind !== "text" || !before.has(token.id.value) || stays.has(token.id.value)) return token;
    return {
      ...token,
      ...(token.alias ? {} : { value: "" }),
      ...(token.modes ? { modes: blank(token.modes) } : {}),
      ...(token.mode_values ? { mode_values: Object.fromEntries(Object.entries(token.mode_values).map(([mode, item]) => [mode, item.alias ? item : { ...item, value: "", ...(item.modes ? { modes: blank(item.modes) } : {}) }])) } : {}),
    } as Token;
  });
}

export function withoutPrivateLayers(document: Document): PublicDocument {
  const used = documentInUse(document);
  const left = new Set(withheldLayerIds(used, { includeHidden: true }));
  if (left.size === 0) {
    // The same object only when nothing is private anywhere in the file: a stored component beside a
    // pinned release, or a release that is not the one in use, can still hold private layers, and an
    // archive packs them along. Then the document in use comes back without its library.
    const outside =
      document.library !== undefined &&
      document.library !== null &&
      (hasPrivateInComponents(document.components) ||
        document.library.releases.some((release) => hasPrivateInComponents(release.components)));
    if (!outside) return { document, left: [] };
    const reduced = { ...used };
    delete reduced.library;
    return { document: reduced, left: [] };
  }

  const byId = new Map<string, Node>();
  for (const page of used.manifest.pages) for (const node of page.nodes) byId.set(node.id.value, node);
  for (const component of used.components) for (const node of component.nodes) byId.set(node.id.value, node);
  const componentById = new Map(used.components.map((component) => [component.id.value, component]));
  const allNodes = [...byId.values()];

  /** Adds a layer and all inside it; true when the layer was not already left out. */
  const addWithInside = (id: string): boolean => {
    if (left.has(id)) return false;
    left.add(id);
    const stack = [id];
    while (stack.length > 0) {
      const current = byId.get(stack.pop()!);
      if (!current) continue;
      for (const child of current.children) {
        if (!left.has(child.value)) {
          left.add(child.value);
          stack.push(child.value);
        }
      }
    }
    return true;
  };

  // Grow until nothing changes: a mask or a boolean shape that names a left-out layer would show
  // parts nobody was meant to see, a slot fill placed for a left-out host stands for nothing, and
  // an instance of a component whose root is left out draws that root.
  for (;;) {
    const goneComponents = new Set(
      used.components.filter((component) => left.has(component.root_node_id.value)).map((component) => component.id.value),
    );
    let changed = false;
    for (const node of allNodes) {
      if (left.has(node.id.value)) continue;
      const surface = node.surface;
      if (surface?.mask && left.has(surface.mask.mask_id)) {
        addWithInside(node.id.value);
        changed = true;
        continue;
      }
      if (surface?.boolean?.argument_ids.some((argument) => left.has(argument))) {
        addWithInside(node.id.value);
        changed = true;
        continue;
      }
      if (node.kind !== "instance" || !node.component_ref) continue;
      if (goneComponents.has(node.component_ref.value)) {
        addWithInside(node.id.value);
        changed = true;
        continue;
      }
      const component = componentById.get(node.component_ref.value);
      if (component?.slots?.length) {
        // Only the content of a slot whose frame is left out goes with it; the other slots keep theirs.
        for (const child of node.children) {
          const held = byId.get(child.value);
          const slot = held?.slot !== undefined ? component.slots.find((item) => item.id === held.slot) : component.slots[0];
          if (slot && left.has(slot.node_id.value) && addWithInside(child.value)) changed = true;
        }
      }
    }
    if (!changed) break;
  }

  const goneComponents = new Set(
    used.components.filter((component) => left.has(component.root_node_id.value)).map((component) => component.id.value),
  );

  // An instance may have swapped a left-out component in. The one that rests there by default was not seen, so an
  // empty component takes the place, not that one.
  let empty: Component | undefined;
  const emptyComponentId = (): string => {
    empty ??= emptyComponent(new Set([...byId.keys(), ...componentById.keys()]));
    return empty.id.value;
  };

  const valueSets = setsForValues(document);
  const rule: Rule = { components: used.components, sets: valueSets, left };
  const cleanSets = setsWithout(used.component_sets ?? [], goneComponents);
  const siblings = (id: string): Component[] => siblingsOf(valueSets, id, used.components);

  const cleanOverrides = (node: Node): Node => {
    if (node.kind !== "instance" || !node.component_ref || Object.keys(node.overrides).length === 0) return node;
    const component = componentById.get(node.component_ref.value);
    if (!component) return node;
    const kept = Object.entries(node.overrides).filter(([key]) => !overrideNamesLeftOut(component, key, rule, node.overrides));
    const swappedOut = new Set(
      [component, ...siblings(component.id.value)]
        .flatMap((owner) => swapValues(owner.id.value, node.overrides, used.components))
        .filter((swap) => goneComponents.has(swap.componentId))
        .map((swap) => swap.key),
    );
    const swapped = kept.some(([key]) => swappedOut.has(key));
    if (!swapped && kept.length === Object.keys(node.overrides).length) return node;
    return { ...node, overrides: Object.fromEntries(kept.map(([key, value]) => [key, swappedOut.has(key) ? emptyComponentId() : value])) };
  };

  const cleanNode = (node: Node): Node => {
    const kept = { ...node, children: node.children.filter((child) => !left.has(child.value)) };
    return cleanOverrides(kept);
  };

  const instances = new Map(allNodes.filter((node) => node.kind === "instance").map((node) => [node.id.value, node]));
  /** Whether a link chooses a value that only variants had which are left out. */
  const choosesLeftOut = (change: { instance_node_id: { value: string }; values: Record<string, string> }): boolean => {
    const own = instances.get(change.instance_node_id.value)?.component_ref?.value;
    const holds = (set: ComponentSet) => set.members.some((member) => member.component_id.value === own);
    const [before, after] = [used.component_sets?.find(holds), cleanSets.find(holds)];
    if (!before || !after || before === after) return false;
    const has = (set: ComponentSet, name: string, value: string) => set.axes.some((axis) => axis.name === name && axis.values.includes(value));
    return Object.entries(change.values).some(([name, value]) => has(before, name, value) && !has(after, name, value));
  };

  const cleanPage = (page: Page): Page => {
    const kept: Page = {
      ...page,
      nodes: page.nodes.filter((node) => !left.has(node.id.value)).map(cleanNode),
      ordered_root_ids: page.ordered_root_ids.filter((id) => !left.has(id.value)),
    };
    if (page.sections) {
      kept.sections = page.sections.flatMap((section) => {
        const frame_ids = section.frame_ids.filter((id) => !left.has(id.value));
        return section.frame_ids.length > 0 && frame_ids.length === 0 ? [] : [{ ...section, frame_ids }];
      });
    }
    if (page.prototype) {
      const { start_frame_id, links } = page.prototype;
      kept.prototype = {
        ...(start_frame_id && !left.has(start_frame_id.value) ? { start_frame_id } : {}),
        links: links.filter(
          (link) =>
            !left.has(link.source_node_id.value) &&
            !left.has(link.target_frame_id.value) &&
            (link.variant_change === undefined || (!left.has(link.variant_change.instance_node_id.value) && !choosesLeftOut(link.variant_change))),
        ),
      };
    }
    return kept;
  };

  const cleanComponent = (component: Component): Component => {
    const kept: Component = {
      ...component,
      nodes: component.nodes.filter((node) => !left.has(node.id.value)).map(cleanNode),
      overrides_whitelist: component.overrides_whitelist.filter((key) => !keyNamesLeftOut(component, key, rule)),
    };
    if (component.locked_overrides) {
      const keptLocks = component.locked_overrides.filter((key) => !keyNamesLeftOut(component, key, rule));
      if (keptLocks.length > 0) kept.locked_overrides = keptLocks;
      else delete kept.locked_overrides;
    }
    if (component.properties) {
      kept.properties = component.properties
        .filter((property) => !onlyWritesLeftOut(component, property, rule))
        .map((property) => ({
          ...property,
          ...(property.targets ? { targets: property.targets.filter((target) => !keyNamesLeftOut(component, target, rule)) } : {}),
          ...(property.preferred ? { preferred: property.preferred.filter((id) => !goneComponents.has(id)) } : {}),
        }));
    }
    if (component.nested_properties) {
      kept.nested_properties = component.nested_properties.filter((path) => !path.split("/").some((id) => left.has(id)));
    }
    if (component.variants) {
      kept.variants = component.variants.map((variant) => ({
        ...variant,
        properties: Object.fromEntries(
          Object.entries(variant.properties).filter(([key]) => !keyNamesLeftOut(component, key, rule)),
        ),
      }));
    }
    if (component.slots) {
      kept.slots = component.slots.flatMap((slot) => {
        if (left.has(slot.node_id.value)) return [];
        const allowed = slot.allowed_components?.filter((id) => !goneComponents.has(id.value));
        const preferred = slot.preferred?.filter((id) => !goneComponents.has(id.value));
        const out: typeof slot = { ...slot };
        if (slot.allowed_components !== undefined) {
          out.allowed_components = allowed!;
          if (allowed!.length === 0) {
            // No component is allowed, so "instance" takes nothing; keep the list non-empty, as a document must.
            const kinds = slot.allowed_kinds.filter((kind) => kind !== "instance");
            if (kinds.length > 0) out.allowed_kinds = kinds;
          }
        }
        if (slot.preferred !== undefined) {
          if (preferred!.length > 0) out.preferred = preferred!;
          else delete out.preferred;
        }
        return [out];
      });
    }
    if (component.deprecation?.replacement_id && goneComponents.has(component.deprecation.replacement_id.value)) {
      kept.deprecation = { ...component.deprecation, replacement_id: null };
    }
    return kept;
  };

  const pages = used.manifest.pages.map(cleanPage);
  const components = used.components.filter((component) => !left.has(component.root_node_id.value)).map(cleanComponent);
  const result: PublicDocument = {
    document: {
      ...used,
      manifest: { ...used.manifest, pages },
      components: empty ? [...components, empty] : components,
      ...(used.quality_reviews
        ? { quality_reviews: used.quality_reviews.filter((review) => !left.has(review.node_id.value)) }
        : {}),
    },
    left: [],
  };
  // The releases of a pinned library still hold the private layers; a reduced document has none.
  delete (result.document as { library?: unknown }).library;
  result.document.tokens = withoutWords(used, result.document);
  if (used.component_sets) {
    if (cleanSets.length > 0) result.document.component_sets = cleanSets;
    else delete result.document.component_sets;
  }
  if (valueSets.length > 0) {
    // What an instance kept for a variant that is left out goes with it. The instances here can still be those of the caller.
    const after = result.document;
    const before = { sets: valueSets, components: used.components };
    const drops = new Map(orphanedResting(after, before, { sets: cleanSets, components: after.components }).map((drop) => [drop.node.id.value, drop]));
    if (drops.size > 0) {
      const without = (node: Node): Node => {
        const drop = drops.get(node.id.value);
        if (!drop) return node;
        const copy: Node = {
          ...node,
          overrides: { ...node.overrides },
          ...(node.variant ? { variant: { ...node.variant } } : {}),
          ...(node.variant_tokens ? { variant_tokens: { ...node.variant_tokens } } : {}),
        };
        dropResting([{ ...drop, node: copy }]);
        return copy;
      };
      after.manifest = { ...after.manifest, pages: after.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.map(without) })) };
      after.components = after.components.map((component) => ({ ...component, nodes: component.nodes.map(without) }));
    }
  }

  const listed: LeftOutLayer[] = [];
  const hasLeftOutAncestor = (node: Node): boolean => {
    let parent = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    const seen = new Set<string>();
    while (parent && !seen.has(parent.id.value)) {
      if (left.has(parent.id.value)) return true;
      seen.add(parent.id.value);
      parent = parent.parent_id ? byId.get(parent.parent_id.value) : undefined;
    }
    return false;
  };
  for (const page of used.manifest.pages) {
    for (const node of page.nodes) {
      if (!left.has(node.id.value) || hasLeftOutAncestor(node)) continue;
      listed.push({
        id: node.id.value,
        name: node.name,
        where: "page",
        holderId: page.id.value,
        holderName: page.name,
        inside: countInside(node, byId),
      });
    }
  }
  for (const component of used.components) {
    for (const node of component.nodes) {
      if (!left.has(node.id.value) || hasLeftOutAncestor(node)) continue;
      listed.push({
        id: node.id.value,
        name: node.name,
        where: "component",
        holderId: component.id.value,
        holderName: component.name,
        inside: countInside(node, byId),
      });
    }
  }
  result.left = listed;
  return result;
}
