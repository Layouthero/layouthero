/**
 * Check against the design system (V5-F11, E146, C102, E147). Values written by hand where the file has variables for
 * their kind, one entry per value with its places; fonts, components and library entries that do not belong; and the
 * one batch that binds places to the variable with exactly their value. Pure: nothing here changes the document.
 *
 * A place is bound only where a variable can reach it and the drawing stays the same in the current mode.
 */
import {
  BUNDLED_FACES,
  bundledFace,
  canonicalJson,
  colorPlaces,
  colorValueToHex,
  componentSources,
  effectiveArtworkTheme,
  bindingAccepts,
  layerReasons,
  modesAt,
  parseColorValue,
  projectFace,
  projectFaceOfId,
  resolveToken,
  scopeAllows,
  scopeOfBinding,
  sourceLayers,
  styleFace,
  type ArtworkTheme,
  type Component,
  type Document,
  type ModeChoice,
  type Node,
  type Operation,
  type Rgba,
  type Token,
  type TokenBindingProperty,
  type TokenBindings,
  type TypographyValue,
} from "@layouthero/core";

export type DesignKind = "color" | "text_style" | "spacing" | "radius";
export type DesignProperty = "fill" | "stroke" | "gradient_stop" | "shadow" | "text_run" | "typography" | "gap" | "row_gap" | "padding" | "radius";
/**
 * `no_binding`: no token reaches this kind of place. `scope`: the token may not be used there. `mode`: in the mode
 * in force at the layer the token has another value.
 */
export type DesignLeft = "locked" | "private" | "instance" | "no_binding" | "scope" | "mode";

export interface DesignPlace {
  where: "layer" | "component";
  /** The page or the component. */
  holderId: string;
  holderName: string;
  nodeId: string;
  nodeName: string;
  property: DesignProperty;
  left?: DesignLeft;
}

export interface DesignMatch {
  id: string;
  name: string;
  /** In that mode the variable has another value than the one written: binding changes what the mode shows. */
  differsIn?: ArtworkTheme;
  /** How many places it can be bound to, when its scopes or a mode keep it from some that another variable reaches. */
  reach?: number;
}

export interface DesignValue {
  /** The value itself, the same for the same value in any file: "color:#c81e28", "spacing:16". */
  key: string;
  kind: DesignKind;
  label: string;
  places: DesignPlace[];
  /** Variables with exactly this value in the current mode. */
  matches: DesignMatch[];
  /**
   * No new variable can say this value, and why: a text style variable needs a set line height, and a face that is
   * known.
   */
  noToken?: "line_height" | "font";
}

export interface DesignOptions {
  /** Layers that are neither read nor changed. Their places are counted, not named. */
  excluded?: ReadonlySet<string>;
}

export interface DesignValues {
  values: DesignValue[];
  withheld: number;
}

/** A place, and the layers a binding of it writes: the layer itself and, for a source, the layer of its component. */
interface Target {
  componentId?: string;
  node: Node;
}

interface Found {
  value: DesignValue;
  /** What a new variable with this value holds; absent: none can say it. */
  raw?: unknown;
  targets: Map<DesignPlace, Target[]>;
}

/** Whether a token may be bound to this property of a layer: its kind fits and its scopes let it go there. */
function tokenAllows(token: Token, property: TokenBindingProperty): boolean {
  return bindingAccepts(property, token.kind.kind) && scopeAllows(token, scopeOfBinding(property));
}

const SIDES = ["top", "right", "bottom", "left"] as const;
/** A text that takes one of these from a token is not drawn with the face written on it. */
const TEXT_PROPERTIES: readonly TokenBindingProperty[] = ["typography", "font_size", "line_height", "letter_spacing", "font_weight", "font_family"];

/** Whether the layer already takes this property from somewhere: a token, a value of its own or a saved style. */
function isHeld(document: Pick<Document, "styles">, node: Node, property: TokenBindingProperty): boolean {
  if (property === "fill" || property === "radius") {
    const style = node.style ? document.styles?.find((item) => item.id.value === node.style && item.kind === "appearance") : undefined;
    if (style && (property === "fill" || (style.corners !== undefined && node.kind !== "text" && node.kind !== "ellipse"))) return true;
  }
  const bound = (one: TokenBindingProperty) => Boolean(node.token_bindings?.[one]) || node.overrides[`token_bindings.${one}`] !== undefined;
  return (property === "typography" ? TEXT_PROPERTIES : [property]).some(bound) || node.overrides[property === "fill" ? "paint" : property] !== undefined;
}

const KIND_OF: Record<DesignKind, Token["kind"]["kind"]> = { color: "color", text_style: "typography", spacing: "spacing", radius: "radius" };
const BINDING: Partial<Record<DesignProperty, TokenBindingProperty>> = { fill: "fill", typography: "typography", gap: "gap", padding: "padding", radius: "radius" };

const colorKey = (color: Rgba) => `color:${colorValueToHex(color)}`;
const textKey = (fontId: string, size: number, lineHeight: number | null, spacing: number) => `text:${fontId}/${size}/${lineHeight ?? "auto"}/${spacing}`;

/** The value a variable has in a mode, as the key of a place with that value; null when it says none. */
function tokenKey(document: Document, token: Token, theme: ArtworkTheme, choice?: ModeChoice): string | null {
  const resolved = resolveToken(document.tokens, token.id, theme, choice);
  if (!resolved.ok) return null;
  const typed = resolved.value.typed;
  if (typed.kind === "color") {
    const color = parseColorValue(typed.value);
    return color.ok ? colorKey(color.value) : null;
  }
  if (typed.kind === "typography") {
    const style: TypographyValue = typed.value;
    const face = styleFace(style, document.fonts);
    return face ? textKey(face.id, style.font_size, style.line_height, style.letter_spacing ?? 0) : null;
  }
  return `${typed.kind}:${typed.value}`;
}

/** The variables of each value, in the order the file keeps them. */
function matchesByKey(document: Document): Map<string, DesignMatch[]> {
  const theme = effectiveArtworkTheme(document);
  const other: ArtworkTheme = theme === "light" ? "dark" : "light";
  const matches = new Map<string, DesignMatch[]>();
  for (const token of document.tokens) {
    const key = tokenKey(document, token, theme);
    if (key === null) continue;
    const match: DesignMatch = { id: token.id.value, name: token.name, ...(tokenKey(document, token, other) === key ? {} : { differsIn: other }) };
    // A number token stands for gaps and for corners, as far as its scopes let it.
    const keys = key.startsWith("number:")
      ? ([["spacing", "gap"], ["radius", "radius"]] as const).filter(([, property]) => tokenAllows(token, property)).map(([kind]) => `${kind}${key.slice("number".length)}`)
      : [key];
    for (const one of keys) matches.set(one, [...(matches.get(one) ?? []), match]);
  }
  return matches;
}

function scan(document: Document, options: DesignOptions): { found: Map<string, Found>; withheld: number } {
  const excluded = options.excluded ?? new Set<string>();
  const kinds = new Set(document.tokens.map((token) => token.kind.kind));
  // Asked for every place of the file, so it is worked out once.
  const taken = new Set<DesignKind>(
    (["color", "text_style", "spacing", "radius"] as const).filter((kind) =>
      kind === "spacing" || kind === "radius" ? document.tokens.some((token) => tokenAllows(token, kind === "spacing" ? "gap" : "radius")) : kinds.has(KIND_OF[kind])),
  );
  const has = (kind: DesignKind) => taken.has(kind);
  const found = new Map<string, Found>();
  const matches = matchesByKey(document);
  let withheld = 0;

  const add = (key: string, kind: DesignKind, label: string, place: DesignPlace, targets: Target[], raw?: unknown): void => {
    let entry = found.get(key);
    if (!entry) found.set(key, (entry = { value: { key, kind, label, places: [], matches: matches.get(key) ?? [] }, raw, targets: new Map() }));
    entry.value.places.push(place);
    entry.targets.set(place, targets);
  };

  // A component without a root or layers is not a document a command would write; it has no places to list.
  const components = document.components.filter((component) => Array.isArray(component.nodes) && Boolean(component.root_node_id?.value));
  // The layer of a component that is made from a layer on a page is the same place as that layer.
  const sourceOf = componentSources(document);
  const templates = new Map<string, Array<{ component: Component; node: Node }>>();
  const sourced = new Set<string>();
  const sourceLayerByTemplate = new Map<string, Node>();
  for (const component of components) {
    const source = sourceOf(component);
    if (!source) continue;
    const byId = new Map(component.nodes.map((node) => [node.id.value, node]));
    for (const [templateId, layer] of sourceLayers(component, source)) {
      const node = byId.get(templateId);
      if (!node) continue;
      templates.set(layer.id.value, [...(templates.get(layer.id.value) ?? []), { component, node }]);
      sourced.add(`${component.id.value}/${templateId}`);
      sourceLayerByTemplate.set(`${component.id.value}/${templateId}`, layer);
    }
  }

  const holders = [
    ...document.manifest.pages.map((page) => ({ where: "layer" as const, id: page.id.value, name: page.name, nodes: page.nodes })),
    ...components.map((component) => ({ where: "component" as const, id: component.id.value, name: component.name, nodes: component.nodes })),
  ];
  const reasonOf = new Map(holders.map((holder) => [holder.id, layerReasons(holder.nodes, excluded)]));
  const colorsFromPaint = new Set<string>();

  for (const holder of holders) {
    const reason = reasonOf.get(holder.id)!;
    for (const node of holder.nodes) {
      const left = reason(node.id.value);
      // A template that says the same as its source is listed with the source.
      const twins = holder.where === "component" && sourced.has(`${holder.id}/${node.id.value}`) ? null : (templates.get(node.id.value) ?? []);
      const at = { where: holder.where, holderId: holder.id, holderName: holder.name, nodeId: node.id.value, nodeName: node.name };
      const put = (kind: DesignKind, property: DesignProperty, key: string, label: string, stopped?: DesignLeft, raw?: unknown, same: (other: Node) => boolean = () => false) => {
        if (!has(kind)) return;
        if (left === "excluded") {
          withheld += 1;
          return;
        }
        const binding = BINDING[property];
        // A source speaks for its templates that still say the same; a template that differs is listed by itself.
        if (holder.where === "component" && twins === null) {
          const layer = sourceLayerByTemplate.get(`${holder.id}/${node.id.value}`);
          if (layer && same(layer)) return;
        }
        const targets: Target[] = [
          { ...(holder.where === "component" ? { componentId: holder.id } : {}), node },
          ...(binding ? (twins ?? []).filter((twin) => !isHeld(document, twin.node, binding) && same(twin.node)).map((twin) => ({ componentId: twin.component.id.value, node: twin.node })) : []),
        ];
        add(key, kind, label, { ...at, property, ...((left ?? stopped) ? { left: left ?? stopped } : {}) }, targets, raw);
      };

      // Color: the plain paint is the one place a variable reaches; the others come from the walk below.
      const surface = node.surface;
      const underFills = Boolean(surface?.fills?.length) && (node.kind !== "text" || surface?.on_content === true);
      if (node.paint.kind === "solid" && node.paint.a > 0 && !underFills && !isHeld(document, node, "fill")) {
        const { r, g, b, a } = node.paint;
        const color = { r, g, b, a };
        colorsFromPaint.add(`${holder.id}/${node.id.value}/${colorKey(color)}`);
        put("color", "fill", colorKey(color), colorValueToHex(color).toUpperCase(), node.kind === "instance" ? "instance" : undefined, color,
          (other) => other.paint.kind === "solid" && colorKey(other.paint) === colorKey(color));
      }

      if (node.layout.kind !== "none") {
        const layout = node.layout;
        if (layout.gap > 0 && !isHeld(document, node, "gap")) {
          put("spacing", "gap", `spacing:${layout.gap}`, `${layout.gap}`, undefined, layout.gap, (other) => other.layout.kind !== "none" && other.layout.gap === layout.gap);
        }
        if ("row_gap" in layout && typeof layout.row_gap === "number" && layout.row_gap > 0 && !isHeld(document, node, "row_gap")) {
          put("spacing", "row_gap", `spacing:${layout.row_gap}`, `${layout.row_gap}`, "no_binding", layout.row_gap, (other) => "row_gap" in other.layout && other.layout.row_gap === layout.row_gap);
        }
        if (!isHeld(document, node, "padding")) {
          const sides = SIDES.map((side) => layout.padding[side]);
          const own = SIDES.filter((side) => !isHeld(document, node, `padding_${side}`));
          // A token for all four sides at once; a side with a token of its own is left as it is.
          const uniform = own.length === SIDES.length && sides.every((side) => side === sides[0]);
          for (const side of new Set(own.map((name) => layout.padding[name]).filter((item) => item > 0))) {
            put("spacing", "padding", `spacing:${side}`, `${side}`, uniform ? undefined : "no_binding", side,
              (other) => other.layout.kind !== "none" && canonicalJson(other.layout.padding) === canonicalJson(layout.padding));
          }
        }
      }

      const radii = surface?.corners?.radii;
      if (radii && !isHeld(document, node, "radius")) {
        const uniform = radii.every((radius) => radius === radii[0]);
        for (const radius of new Set(radii.filter((item) => item > 0))) {
          put("radius", "radius", `radius:${radius}`, `${radius}`, uniform ? undefined : "no_binding", radius,
            (other) => canonicalJson(other.surface?.corners?.radii ?? null) === canonicalJson(radii));
        }
      }

      const text = node.text;
      if (node.kind === "text" && text && !isHeld(document, node, "typography")) {
        const key = textKey(text.font_id, text.font_size, text.line_height ?? null, text.letter_spacing ?? 0);
        const face = bundledFace(text.font_id) ?? projectFaceOfId(document.fonts, text.font_id);
        const label = `${face?.family ?? text.font_id} ${face?.weight ?? ""} ${text.font_size} / ${text.line_height ?? "auto"}`.replaceAll(/ +/g, " ");
        const raw = face && text.line_height != null
          ? { font_family: face.family, font_size: text.font_size, line_height: text.line_height, font_weight: face.weight, ...(text.letter_spacing ? { letter_spacing: text.letter_spacing } : {}) }
          : undefined;
        put("text_style", "typography", key, label, undefined, raw,
          (other) => Boolean(other.text) && textKey(other.text!.font_id, other.text!.font_size, other.text!.line_height ?? null, other.text!.letter_spacing ?? 0) === key);
        const entry = found.get(key);
        if (entry && raw === undefined) entry.value.noToken = face ? "line_height" : "font";
      }
    }
  }

  if (has("color")) {
    // Every other place a color is written: the same walk the color window uses. None takes a variable.
    // Pages come before components in the walk, so a source layer's places are counted before its templates
    // are seen. A template speaks for its source only for as many places of each kind and color as the source
    // itself has; a place beyond those, or of a color the source does not hold, is its own.
    const sourceCounts = new Map<string, Map<string, number>>();
    const sourceOfTemplate = new Map<string, string>();
    for (const [sourceId, list] of templates) for (const { component, node } of list) sourceOfTemplate.set(`${component.id.value}/${node.id.value}`, sourceId);
    const remaining = new Map<string, Map<string, Map<string, number>>>();
    const take = (componentId: string, templateId: string, countKey: string): boolean => {
      const sourceId = sourceOfTemplate.get(`${componentId}/${templateId}`);
      if (sourceId === undefined) return false;
      let bySource = remaining.get(componentId);
      if (!bySource) remaining.set(componentId, (bySource = new Map()));
      let counts = bySource.get(sourceId);
      if (!counts) bySource.set(sourceId, (counts = new Map(sourceCounts.get(sourceId) ?? [])));
      const left = counts.get(countKey) ?? 0;
      if (left <= 0) return false;
      counts.set(countKey, left - 1);
      return true;
    };
    for (const { color, place, left } of colorPlaces(document, excluded)) {
      if (place.where === "page" || place.where === "variable" || color.a === 0 || !place.nodeId) continue;
      const key = colorKey(color);
      const countKey = `${place.kind}\0${key}`;
      if (place.where === "layer") {
        const counts = sourceCounts.get(place.nodeId) ?? new Map<string, number>();
        sourceCounts.set(place.nodeId, counts);
        counts.set(countKey, (counts.get(countKey) ?? 0) + 1);
      }
      if (place.kind === "fill" && place.where !== "instance" && colorsFromPaint.delete(`${place.holderId}/${place.nodeId}/${key}`)) {
        if (place.where === "component") take(place.holderId, place.nodeId, countKey);
        continue;
      }
      if (place.where === "component" && take(place.holderId, place.nodeId, countKey)) continue;
      if (left === "excluded") {
        withheld += 1;
        continue;
      }
      // A published release cannot be changed, and its layer ids are not in the document.
      if (left === "library") continue;
      const stopped: DesignLeft = left === "locked_source" ? "locked" : left === "private_source" ? "private" : (left ?? (place.where === "instance" ? "instance" : "no_binding"));
      add(key, "color", colorValueToHex(color).toUpperCase(), {
        where: place.where === "component" ? "component" : "layer",
        holderId: place.holderId,
        holderName: place.holderName,
        nodeId: place.nodeId,
        nodeName: place.nodeName ?? "",
        property: place.kind as DesignProperty,
        left: stopped,
      }, [], color);
    }
  }
  // A place no token of its value can be bound to: their scopes keep them from it, or the mode in force there gives
  // each of them another value. And how far each token gets, when it gets less far than another.
  const tokens = new Map(document.tokens.map((token) => [token.id.value, token]));
  for (const entry of found.values()) {
    if (entry.value.matches.length === 0) continue;
    const reached = entry.value.matches.map(() => 0);
    let free = 0;
    for (const place of entry.value.places) {
      const property = BINDING[place.property];
      if (place.left || !property) continue;
      const targets = entry.targets.get(place)!;
      const allowed = entry.value.matches.map((match) => tokenAllows(tokens.get(match.id)!, property));
      const binds = entry.value.matches.map((match, index) => allowed[index]! && !otherInMode(document, tokens.get(match.id)!, entry.value.key, targets));
      if (!binds.includes(true)) {
        place.left = allowed.includes(true) ? "mode" : "scope";
        continue;
      }
      free += 1;
      binds.forEach((bound, index) => (reached[index]! += bound ? 1 : 0));
    }
    // Copies: a number token is one match of its gaps and of its corners.
    entry.value.matches = entry.value.matches.map((match, index) => (reached[index]! < free ? { ...match, reach: reached[index]! } : match));
  }
  return { found, withheld };
}

/** Whether at one of the layers the mode in force gives the token another value than the one written. */
function otherInMode(document: Document, token: Token, key: string, targets: readonly Target[]): boolean {
  const theme = effectiveArtworkTheme(document);
  return targets.some((target) => {
    const choice = modesAt(document, target.node);
    if (Object.keys(choice).length === 0) return false;
    // A number token says `number:16` for the place `spacing:16`: the value after the kind is what counts.
    const there = tokenKey(document, token, theme, choice);
    return there === null || there.slice(there.indexOf(":")) !== key.slice(key.indexOf(":"));
  });
}

/** The values written by hand, the most used first. */
export function designValues(document: Document, options: DesignOptions = {}): DesignValues {
  const { found, withheld } = scan(document, options);
  const values = [...found.values()].map((entry) => entry.value).sort((a, b) => b.places.length - a.places.length || a.key.localeCompare(b.key));
  return { values, withheld };
}

export interface LinkPick {
  key: string;
  /** The variable to bind to; absent: the only one with the value. */
  tokenId?: string;
  /** Makes a variable with the value and binds to it, where the file has none. */
  createName?: string;
  /** Binds although the other mode will show the variable's value there. */
  acceptModeDifference?: boolean;
}

export type LinkRefusal = "unknown_value" | "no_variable" | "several" | "not_this_value" | "differs_in_mode" | "no_value";

export interface LinkPlan {
  operations: Operation[];
  /** Places that are bound. */
  linked: number;
  /** Places of the picked values that stay as they are, each with why. */
  left: DesignPlace[];
  refused: Array<{ key: string; reason: LinkRefusal }>;
}

/** One batch for all picks: page layers with `BindToken`, layers of components with `UpdateComponent`. */
export function planLinkValues(document: Document, picks: readonly LinkPick[], options: DesignOptions & { newId?: () => string } = {}): LinkPlan {
  const { found } = scan(document, options);
  const plan: LinkPlan = { operations: [], linked: 0, left: [], refused: [] };
  const tokens = new Map(document.tokens.map((token) => [token.id.value, token]));
  const names = new Set(document.tokens.map((token) => token.name));
  const patches = new Map<string, Map<string, TokenBindings>>();

  for (const pick of picks) {
    const entry = found.get(pick.key);
    const refuse = (reason: LinkRefusal) => plan.refused.push({ key: pick.key, reason });
    if (!entry) {
      refuse("unknown_value");
      continue;
    }
    const { matches, kind } = entry.value;
    let token: Token | undefined;
    if (pick.createName !== undefined) {
      if (entry.raw === undefined) {
        refuse("no_value");
        continue;
      }
      let name = pick.createName;
      for (let n = 2; names.has(name); n += 1) name = `${pick.createName} ${n}`;
      names.add(name);
      token = { id: { value: options.newId?.() ?? globalThis.crypto.randomUUID() }, name, kind: { kind: KIND_OF[kind] } as Token["kind"], value: entry.raw, alias: null };
    } else {
      if (pick.tokenId === undefined && matches.length !== 1) {
        refuse(matches.length === 0 ? "no_variable" : "several");
        continue;
      }
      const match = pick.tokenId === undefined ? matches[0] : matches.find((item) => item.id === pick.tokenId);
      if (!match) {
        refuse("not_this_value");
        continue;
      }
      if (match.differsIn && !pick.acceptModeDifference) {
        refuse("differs_in_mode");
        continue;
      }
      token = tokens.get(match.id)!;
    }

    const bound: Operation[] = [];
    for (const place of entry.value.places) {
      const property = BINDING[place.property];
      if (place.left || !property) {
        plan.left.push(place.left ? place : { ...place, left: "no_binding" });
        continue;
      }
      if (!tokenAllows(token, property)) {
        plan.left.push({ ...place, left: "scope" });
        continue;
      }
      if (pick.createName === undefined && otherInMode(document, token, pick.key, entry.targets.get(place)!)) {
        plan.left.push({ ...place, left: "mode" });
        continue;
      }
      for (const target of entry.targets.get(place)!) {
        if (target.componentId === undefined) {
          bound.push({ kind: "BindToken", node_id: target.node.id, property, token_id: token.id });
          continue;
        }
        const layers = patches.get(target.componentId) ?? new Map<string, TokenBindings>();
        const bindings = layers.get(target.node.id.value) ?? { ...target.node.token_bindings };
        layers.set(target.node.id.value, { ...bindings, [property]: token.id });
        patches.set(target.componentId, layers);
      }
      plan.linked += 1;
    }
    if (pick.createName !== undefined) plan.operations.push({ kind: "CreateToken", token });
    plan.operations.push(...bound);
  }
  for (const [componentId, layers] of patches) {
    plan.operations.push({
      kind: "UpdateComponent",
      id: { value: componentId },
      patch: { node_patches: [...layers].map(([nodeId, token_bindings]) => ({ id: { value: nodeId }, patch: { token_bindings } })) },
    });
  }
  return plan;
}

export interface ForeignValues {
  /** Fonts no text style of the file names. */
  fonts: Array<{ family: string; places: Array<Omit<DesignPlace, "property">> }>;
  /** Components whose layers are the same in everything but names and ids. */
  duplicates: Array<{ ids: string[]; names: string[] }>;
  /** Components in use that the pinned library release does not have. */
  notReleased: Array<{ id: string; name: string; places: Array<Omit<DesignPlace, "property">> }>;
}

/** A component as it is drawn: its layers without ids and names, children by their order. */
function shape(component: Component): string {
  const byId = new Map(component.nodes.map((node) => [node.id.value, node]));
  const order: string[] = [];
  const tree = (id: string, root: boolean): unknown => {
    const node = byId.get(id);
    if (!node) return null;
    order.push(id);
    const { id: _id, name: _name, parent_id: _parent, children, geometry, component_ref, ...rest } = node;
    // Where the root stood on its page says nothing about the component.
    return { ...rest, component: component_ref?.value ?? null, geometry: root ? { ...geometry, x: 0, y: 0 } : geometry, children: children.map((child) => tree(child.value, false)) };
  };
  const layers = tree(component.root_node_id.value, true);
  let variants = canonicalJson({ axes: component.variant_axes ?? null, variants: component.variants ?? null, slots: component.slots ?? null, properties: component.properties ?? null });
  order.forEach((id, index) => (variants = variants.replaceAll(id, `#${index}`)));
  return `${canonicalJson(layers)}${variants}`;
}

export function foreignValues(document: Document, options: DesignOptions = {}): ForeignValues {
  const excluded = options.excluded ?? new Set<string>();
  const holders = [
    ...document.manifest.pages.map((page) => ({ where: "layer" as const, id: page.id.value, name: page.name, nodes: page.nodes })),
    ...document.components.map((component) => ({ where: "component" as const, id: component.id.value, name: component.name, nodes: component.nodes })),
  ];
  const styles = document.tokens.filter((token) => token.kind.kind === "typography");
  const theme = effectiveArtworkTheme(document);
  const named = new Set(styles.flatMap((token) => {
    const resolved = resolveToken(document.tokens, token.id, theme);
    if (!resolved.ok || resolved.value.typed.kind !== "typography") return [];
    const style = resolved.value.typed.value;
    return [(styleFace(style, document.fonts)?.family ?? style.font_family).toLowerCase()];
  }));
  // A text names a face by id; a range names a family, which may itself be a bundled face id.
  const familyOfId = (fontId: string) => (bundledFace(fontId) ?? projectFaceOfId(document.fonts, fontId))?.family ?? fontId;
  const familyOfName = (family: string) =>
    (bundledFace(family) ?? projectFace(document.fonts, family, 400))?.family ?? BUNDLED_FACES.find((face) => face.family.toLowerCase() === family.trim().toLowerCase())?.family ?? family;

  const fonts = new Map<string, Array<Omit<DesignPlace, "property">>>();
  const release = document.library?.pin ? document.library.releases.find((entry) => entry.version === document.library!.pin) : undefined;
  const released = new Set(release?.components.map((component) => component.id.value));
  const components = new Map(document.components.map((component) => [component.id.value, component]));
  const notReleased = new Map<string, Array<Omit<DesignPlace, "property">>>();

  for (const holder of holders) {
    const reason = layerReasons(holder.nodes, excluded);
    for (const node of holder.nodes) {
      if (reason(node.id.value) === "excluded") continue;
      const at = { where: holder.where, holderId: holder.id, holderName: holder.name, nodeId: node.id.value, nodeName: node.name };
      if (styles.length > 0 && node.kind === "text" && node.text && !isHeld(document, node, "typography")) {
        const families = [familyOfId(node.text.font_id), ...(node.text.runs ?? []).flatMap((run) => (run.font_family ? [familyOfName(run.font_family)] : []))];
        for (const family of new Set(families)) {
          if (!named.has(family.toLowerCase())) fonts.set(family, [...(fonts.get(family) ?? []), at]);
        }
      }
      const used = node.component_ref?.value;
      if (release && used && components.has(used) && !released.has(used)) notReleased.set(used, [...(notReleased.get(used) ?? []), at]);
    }
  }

  const shapes = new Map<string, Component[]>();
  for (const component of document.components) {
    // A component with an excluded layer is not compared: saying that it is like another would say what it holds.
    if (component.nodes.some((node) => excluded.has(node.id.value))) continue;
    const key = shape(component);
    shapes.set(key, [...(shapes.get(key) ?? []), component]);
  }

  return {
    fonts: [...fonts].map(([family, places]) => ({ family, places })),
    duplicates: [...shapes.values()].filter((group) => group.length > 1).map((group) => ({ ids: group.map((item) => item.id.value), names: group.map((item) => item.name) })),
    notReleased: [...notReleased].map(([id, places]) => ({ id, name: components.get(id)!.name, places })),
  };
}
