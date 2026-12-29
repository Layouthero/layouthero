/**
 * One color changed everywhere (C100), and the colors a file uses. The walk over every place a color is stored is
 * written once here; the change is one batch of commands both cores know, so it is one undo step.
 *
 * Changed: fills, gradient stops, strokes, shadows, the color of a text, of its parts and of their underlines, page
 * canvases, layers of components with their variants, values an instance has of its own (also an instance placed in a
 * component; their own fills, strokes and shadows by `SetOverride`), saved styles, and the variables the person chooses, also in the values of their modes and in shadow tokens.
 * What a saved style or the token of an item covers is not drawn, so it is no place of the layer.
 * Left and named: locked and private layers, and what a pinned library release shows. Editor helpers (guides,
 * layout grids) have colors too and are not colors of the design.
 */
import type { Component, ComponentNodePatch, Document, Node, NodePatch, Operation, Rgba, Token } from "./index";
import { ownValueLocked, ownValueRefused } from "./commands";
import { componentSources, sourceLayers } from "./componentSource";
import { componentsInUse } from "./library";
import { styledNode, type SavedStyle } from "./styles";
import { itemTokenUses } from "./surfaceTokens";
import { colorValueToHex, parseColorValue } from "./tokens";

export type ColorKind = "fill" | "stroke" | "gradient_stop" | "shadow" | "text_run" | "page_canvas" | "variable";
/** Which of a variable's values: its own, one theme's, or one mode's of its collection. */
export type ColorValueAt = "value" | "light" | "dark" | `mode:${string}`;

export interface ColorPlace {
  kind: ColorKind;
  /** `instance`: a value an instance has of its own. */
  where: "layer" | "instance" | "component" | "page" | "variable" | "style";
  /** The page, component, variable, saved style or library release. */
  holderId: string;
  holderName: string;
  nodeId?: string;
  nodeName?: string;
}

/** `*_source`: the layer a component is made from is not changed, so the component keeps its color too. */
export type ColorLeftReason = "locked" | "private" | "library" | "locked_source" | "private_source";
export interface ColorLeftPlace extends ColorPlace {
  reason: ColorLeftReason;
}

export interface ColorVariable {
  id: string;
  name: string;
  /** Which of its values are that color. */
  modes: ColorValueAt[];
  /** Layers that take their fill from it. */
  layers: number;
}

export interface ColorChangePlan {
  places: ColorPlace[];
  left: ColorLeftPlace[];
  /** Variables with that color. They change only when chosen: a variable reaches further than one color. */
  variables: ColorVariable[];
  /** Places in layers the caller may not read. They are counted and not named. */
  withheld: number;
  operations: Operation[];
}

export interface ColorChangeInput {
  from: Rgba;
  /** Similar colors the person wants changed with it. */
  also?: readonly Rgba[];
  to: Rgba;
  /** Ids of the variables to change with the layers. */
  variables?: readonly string[];
  /** Layers that are neither read nor changed, with all they hold already named. */
  excluded?: ReadonlySet<string>;
}

type Loose = Record<string, unknown>;
/** Gets every color, returns another one for it or null to keep it. */
type Recolor = (color: Rgba, kind: ColorKind) => Rgba | null;

const isObject = (value: unknown): value is Loose => typeof value === "object" && value !== null && !Array.isArray(value);
const isColor = (value: unknown): value is Rgba => isObject(value) && ["r", "g", "b", "a"].every((key) => typeof value[key] === "number");
const sameColor = (a: Rgba, b: Rgba) => a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
const rgba = ({ r, g, b, a }: Rgba): Rgba => ({ r, g, b, a });

/** `items` with those that `change` returns in their place; null when it returns none. */
function changed<T>(items: readonly T[] | null | undefined, change: (item: T) => T | null): T[] | null {
  let any = false;
  const out = (items ?? []).map((item) => {
    const next = change(item);
    any ||= next !== null;
    return next ?? item;
  });
  return any ? out : null;
}

/** A color field, kept in its own shape. */
function recolored<T extends { color?: unknown }>(holder: T, kind: ColorKind, recolor: Recolor): T | null {
  if (!isColor(holder.color)) return null;
  const next = recolor(holder.color, kind);
  return next ? { ...holder, color: { ...holder.color, ...next } } : null;
}

/** The fills, strokes and shadows that change. A color that an item takes from a token is not the stored one. */
function itemPatch(surface: Pick<NonNullable<Node["surface"]>, "fills" | "strokes" | "shadows">, recolor: Recolor) {
  const paintOf = <T>(paint: T): T | null => {
    const stops = isObject(paint) && paint.kind === "gradient" && isObject(paint.gradient) ? (paint.gradient.stops as Array<{ color: unknown; color_token?: string }>) : null;
    const next = changed(stops, (stop) => (stop.color_token ? null : recolored(stop, "gradient_stop", recolor)));
    return next ? ({ ...paint, gradient: { ...(paint as Loose).gradient as Loose, stops: next } } as T) : null;
  };
  return {
    fills: changed(surface.fills, (fill) => {
      if (fill.paint.kind === "solid") {
        const paint = fill.paint.color_token ? null : recolored(fill.paint, "fill", recolor);
        return paint ? { ...fill, paint } : null;
      }
      const paint = paintOf(fill.paint);
      return paint ? { ...fill, paint } : null;
    }),
    strokes: changed(surface.strokes, (stroke) => {
      if (!stroke.paint) return stroke.color_token ? null : recolored(stroke, "stroke", recolor);
      const paint = paintOf(stroke.paint);
      return paint ? { ...stroke, paint } : null;
    }),
    shadows: changed(surface.shadows, (shadow) => (shadow.color_token ? null : recolored(shadow, "shadow", recolor))),
  };
}

/** A paint as an override or a variant holds it: `{kind: "solid", r…}` or `{solid: {r…}}`. */
function paintValue(value: unknown, recolor: Recolor): unknown {
  if (!isObject(value)) return null;
  if (value.kind === "solid" && isColor(value)) {
    const next = recolor(rgba(value), "fill");
    return next ? { ...value, ...next } : null;
  }
  if (isColor(value.solid)) {
    const next = recolor(value.solid, "fill");
    return next ? { ...value, solid: { ...value.solid, ...next } } : null;
  }
  return null;
}

function textValue<T>(text: T, recolor: Recolor): T | null {
  if (!isObject(text)) return null;
  const runs = changed(text.runs as Array<{ color?: unknown; underline_color?: unknown }> | undefined, (run) => {
    const letters = recolored(run, "text_run", recolor);
    const line = recolored({ color: run.underline_color }, "text_run", recolor);
    return letters || line ? { ...(letters ?? run), ...(line ? { underline_color: line.color } : {}) } : null;
  });
  return runs ? ({ ...text, runs } as T) : null;
}

const OWN_LIST = /(?:^|\.)surface\.(fills|strokes|shadows)$/;

/** The own fills, strokes and shadows (`surface.fills`, `<layer>.surface.fills`) that change, by key. */
function listValues(values: Readonly<Loose>, recolorFor: (key: string) => Recolor): [string, unknown][] {
  return Object.entries(values).flatMap(([key, value]): [string, unknown][] => {
    const list = OWN_LIST.exec(key)?.[1] as "fills" | "strokes" | "shadows" | undefined;
    if (!list || !Array.isArray(value)) return [];
    const next = itemPatch({ [list]: value } as Parameters<typeof itemPatch>[0], recolorFor(key))[list];
    return next ? [[key, next]] : [];
  });
}

/** The values of an instance or of a variant rule, by key: `paint`, `text`, `<layer>.paint`, `<layer>/<layer>.text`. */
function valueMap(values: Readonly<Loose>, recolorFor: (key: string) => Recolor): Loose | null {
  let next: Loose | null = null;
  for (const [key, value] of listValues(values, recolorFor)) next = { ...(next ?? values), [key]: value };
  for (const [key, value] of Object.entries(values)) {
    const property = key.slice(key.lastIndexOf(".") + 1);
    const replaced = property === "paint" ? paintValue(value, recolorFor(key)) : property === "text" ? textValue(value, recolorFor(key)) : null;
    if (replaced) next = { ...(next ?? values), [key]: replaced };
  }
  return next;
}

/**
 * The fields of a layer that change. What is stored but never drawn is passed over: the plain paint under fills
 * (but not the color of a text), the paint of a bound layer, the color of a stroke that has a paint of its own, and
 * what a saved style or a shadow token gives in place of the stored lists.
 */
function layerPatch(styles: Pick<Document, "styles">, node: Node, recolor: Recolor, ownValues: (key: string) => Recolor, inSurface: Recolor = recolor): NodePatch {
  const patch: NodePatch = {};
  const surface = node.surface;
  // The own lists of an instance are not written here: `SetOverride` writes them, one key at a time.
  const lists = Object.fromEntries(Object.entries(node.overrides).filter(([key]) => OWN_LIST.test(key)));
  const written = valueMap(Object.fromEntries(Object.entries(node.overrides).filter(([key]) => !OWN_LIST.test(key))), ownValues);
  const overrides = written ? { ...written, ...lists } : null;
  if (overrides) patch.overrides = overrides;
  const seen = styledNode(styles, node);
  const underFills = Boolean(seen.surface?.fills?.length) && (node.kind !== "text" || seen.surface?.on_content === true);
  const fromElsewhere = node.overrides.paint !== undefined || Boolean(node.token_bindings?.fill) || node.overrides["token_bindings.fill"] !== undefined;
  if (node.paint.kind === "solid" && seen.paint.kind === "solid" && !underFills && !fromElsewhere) {
    const next = recolor(rgba(node.paint), "fill");
    if (next) patch.paint = { ...node.paint, ...next };
  }
  if (surface) {
    const has = (id: string | null | undefined, kind: SavedStyle["kind"]) => Boolean(id) && Boolean(styles.styles?.some((style) => style.id.value === id && style.kind === kind));
    const appearance = has(node.style, "appearance");
    const shadowed = appearance || has(node.effect_style, "effects") || Boolean(node.token_bindings?.shadow);
    const { fills, strokes, shadows } = itemPatch({ fills: appearance ? undefined : surface.fills, strokes: appearance ? undefined : surface.strokes, shadows: shadowed ? undefined : surface.shadows }, inSurface);
    if (fills || strokes || shadows) {
      patch.surface = { ...surface, ...(fills ? { fills } : {}), ...(strokes ? { strokes } : {}), ...(shadows ? { shadows } : {}) };
    }
  }
  const text = textValue(node.text, recolor);
  if (text) patch.text = text;
  return patch;
}

export type LayerReason = "locked" | "private" | "excluded" | null;

/** Why a layer of `nodes` is left as it is: itself or a layer around it. */
export function layerReasons(nodes: readonly Node[], excluded: ReadonlySet<string>): (id: string) => LayerReason {
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  return (id) => {
    let locked = false;
    let secret = false;
    const seen = new Set<string>();
    for (let node = byId.get(id); node && !seen.has(node.id.value); node = node.parent_id ? byId.get(node.parent_id.value) : undefined) {
      seen.add(node.id.value);
      if (excluded.has(node.id.value)) return "excluded";
      locked ||= node.locked;
      secret ||= node.semantic_role === "private" || node.semantic_role === "confidential";
    }
    return locked ? "locked" : secret ? "private" : null;
  };
}

interface Walk {
  /** A color of a place: returns the new one to change it, null to keep it. */
  color(color: Rgba, place: ColorPlace, left: ColorLeftReason | "excluded" | null): Rgba | null;
}

/**
 * Whether a map of values holds one of a layer that may not be read: by the key, or as a property of the component
 * that writes to such a layer. A change rewrites the whole map, so such a map is left as a whole.
 */
function holdsExcluded(values: Readonly<Loose>, excluded: ReadonlySet<string>, component: Component | undefined): boolean {
  const about = (path: string) => path.split(/[/.]/).some((part) => excluded.has(part));
  return excluded.size > 0 && Object.keys(values).some((key) => {
    const target = component?.properties?.find((property) => property.name === key)?.target;
    return about(key.slice(0, Math.max(0, key.lastIndexOf(".")))) || (target !== undefined && about(target));
  });
}

/**
 * Whether the effects of a layer name a layer that may not be read, as its mask or in its boolean shape. A change
 * writes the effects as a whole, so such effects are left as a whole.
 */
function namesExcluded(surface: Node["surface"], excluded: ReadonlySet<string>): boolean {
  return [surface?.mask?.mask_id, ...(surface?.boolean?.argument_ids ?? [])].some((id) => id !== undefined && excluded.has(id));
}

/** Every place of the file a color is stored in, and the commands that write what `walk` gave back. */
function walkColors(document: Document, excluded: ReadonlySet<string>, walk: Walk): Operation[] {
  const operations: Operation[] = [];
  const recolorAt = (place: Omit<ColorPlace, "kind">, left: ColorLeftReason | "excluded" | null): Recolor => (color, kind) => walk.color(color, { kind, ...place }, left);

  // Built once: a file can hold thousands of layers and hundreds of components.
  const components = new Map(document.components.map((component) => [component.id.value, component]));
  const sourceOf = componentSources(document);
  const onPage = new Map(document.manifest.pages.map((page) => [page.id.value, layerReasons(page.nodes, excluded)]));

  // A lock refuses another value of its key; most files have none.
  const locks = componentsInUse(document).some((component) => component.locked_overrides?.length);
  const ownAt = (node: Node, place: Omit<ColorPlace, "kind">, left: ColorLeftReason | "excluded" | null) => (key: string) =>
    recolorAt(place, left ?? (locks && ownValueLocked(document, node, key) ? "locked" : null));

  /** The own lists of an instance, through the command that knows what it may hold. */
  const setLists = (node: Node, held: Readonly<Loose>, place: Omit<ColorPlace, "kind">, left: ColorLeftReason | "excluded" | null) => {
    for (const [key, value] of listValues(held, (key) => recolorAt(place, left ?? (ownValueRefused(document, node, key) ? "locked" : null)))) {
      operations.push({ kind: "SetOverride", instance_id: node.id, key, value: value as never });
    }
  };

  for (const style of document.styles ?? []) {
    const at = recolorAt({ where: "style", holderId: style.id.value, holderName: style.name }, null);
    const { fills, strokes, shadows } = itemPatch(style, at);
    if (fills || strokes || shadows) {
      operations.push({ kind: "UpdateStyle", id: style.id, patch: { ...(fills ? { fills } : {}), ...(strokes ? { strokes } : {}), ...(shadows ? { shadows } : {}) } });
    }
  }

  for (const page of document.manifest.pages) {
    const reason = onPage.get(page.id.value)!;
    if (page.canvas_color) {
      const next = walk.color(page.canvas_color, { kind: "page_canvas", where: "page", holderId: page.id.value, holderName: page.name }, null);
      if (next) operations.push({ kind: "SetPageCanvas", id: page.id, color: next });
    }
    for (const node of page.nodes) {
      const at = { holderId: page.id.value, holderName: page.name, nodeId: node.id.value, nodeName: node.name };
      const left = reason(node.id.value);
      const component = node.component_ref ? components.get(node.component_ref.value) : undefined;
      const ownLeft = holdsExcluded(node.overrides, excluded, component) ? "excluded" : left;
      const surfaceLeft = !left && namesExcluded(node.surface, excluded) ? "excluded" : left;
      const patch = layerPatch(document, node, recolorAt({ ...at, where: "layer" }, left), ownAt(node, { ...at, where: node.kind === "instance" ? "instance" : "layer" }, ownLeft), recolorAt({ ...at, where: "layer" }, surfaceLeft));
      if (Object.keys(patch).length > 0) operations.push({ kind: "UpdateNode", id: node.id, patch });
      setLists(node, node.overrides, { ...at, where: "instance" }, ownLeft);
    }
  }

  for (const component of document.components) {
    const reason = layerReasons(component.nodes, excluded);
    const source = sourceOf(component);
    const from = source ? sourceLayers(component, source) : new Map<string, Node>();
    const sourceReason = source ? onPage.get(source.page.id.value)! : null;
    const leftIn = (templateId: string): ColorLeftReason | "excluded" | null => {
      const own = reason(templateId);
      if (own) return own;
      const layer = from.get(templateId);
      const there = layer && sourceReason ? sourceReason(layer.id.value) : null;
      return there === "locked" ? "locked_source" : there === "private" ? "private_source" : there;
    };
    const at = (node: Node) => ({ where: "component" as const, holderId: component.id.value, holderName: component.name, nodeId: node.id.value, nodeName: node.name });
    const patches: ComponentNodePatch[] = [];
    const own: [Node, Loose, ColorLeftReason | "excluded" | null][] = [];
    for (const node of component.nodes) {
      // A component placed in this one is drawn with the values its layer holds. What another layer of a definition
      // holds as its own values is not drawn: instances resolve their own.
      const placed = node.component_ref ? components.get(node.component_ref.value) : undefined;
      const held = placed ? node.overrides : {};
      const left = leftIn(node.id.value);
      const patch = layerPatch(
        document,
        { ...node, overrides: held },
        recolorAt(at(node), left),
        ownAt(node, at(node), holdsExcluded(held, excluded, placed) ? "excluded" : left),
        recolorAt(at(node), !left && namesExcluded(node.surface, excluded) ? "excluded" : left),
      );
      if (Object.keys(patch).length > 0) patches.push({ id: node.id, patch });
      own.push([node, held, holdsExcluded(held, excluded, placed) ? "excluded" : left]);
    }
    // The rules are written as one list.
    const hiddenRules = component.variants?.some((variant) => holdsExcluded(variant.properties, excluded, component));
    const variants = changed(component.variants, (variant) => {
      const properties = valueMap(variant.properties, (key) => {
        const named = key.includes(".") ? key.slice(0, key.indexOf(".")).split("/")[0]! : component.root_node_id.value;
        const node = component.nodes.find((item) => item.id.value === named) ?? component.nodes.find((item) => item.id.value === component.root_node_id.value)!;
        return recolorAt(at(node), hiddenRules ? "excluded" : leftIn(node.id.value));
      });
      return properties ? { ...variant, properties } : null;
    });
    if (patches.length > 0 || variants) {
      operations.push({ kind: "UpdateComponent", id: component.id, patch: { ...(patches.length > 0 ? { node_patches: patches } : {}), ...(variants ? { variants } : {}) } });
    }
    // After the patches, which write the whole map of a placed component.
    for (const [node, held, left] of own) setLists(node, held, at(node), left);
  }
  return operations;
}

/** What instances show from the pinned release: it is published and stays as it is. */
function releasedColors(document: Document, excluded: ReadonlySet<string>, visit: (color: Rgba, place: ColorPlace, excluded: boolean) => void): void {
  const release = document.library?.releases.find((entry) => entry.version === document.library?.pin);
  for (const component of release?.components ?? []) {
    const at = (node: Node): Omit<ColorPlace, "kind"> => ({ where: "component", holderId: release!.version, holderName: release!.version, nodeId: node.id.value, nodeName: node.name });
    const look = (node: Node): Recolor => (color, kind) => {
      visit(color, { kind, ...at(node) }, excluded.has(node.id.value));
      return null;
    };
    for (const node of component.nodes) {
      layerPatch(document, node.component_ref ? node : { ...node, overrides: {} }, look(node), () => look(node));
      if (node.component_ref) listValues(node.overrides, () => look(node));
    }
    const root = component.nodes.find((node) => node.id.value === component.root_node_id.value);
    if (root) for (const variant of component.variants ?? []) valueMap(variant.properties, () => look(root));
  }
}

/** The color of a variable's value, which may also be written as `#RRGGBB` or `#RRGGBBAA`. */
function tokenColor(value: unknown): Rgba | null {
  if (typeof value !== "string") return isColor(value) ? value : null;
  const parsed = parseColorValue(value);
  return parsed.ok ? parsed.value : null;
}

/** A value of a shadow token with its colors replaced; null when none is. */
function shadowValue(value: unknown, change: (value: unknown) => unknown): unknown {
  const next = changed(Array.isArray(value) ? (value as Array<{ color: unknown }>) : null, (item) => {
    const color = change(item.color);
    return color === null ? null : { ...item, color: color as (typeof item)["color"] };
  });
  return next;
}

/** Layers that take a fill, a stroke or a shadow from each variable, also through other variables that stand for it. */
function boundFills(document: Document, excluded: ReadonlySet<string>): Map<string, number> {
  const tokens = new Map(document.tokens.map((token) => [token.id.value, token]));
  const counts = new Map<string, number>();
  for (const holder of [...document.manifest.pages, ...document.components]) {
    for (const node of holder.nodes) {
      const own = (node.overrides["token_bindings.fill"] as { token_id?: unknown } | null | undefined)?.token_id;
      const first = typeof own === "string" ? own : (node.token_bindings?.fill?.value ?? node.token_bindings?.shadow?.value ?? null);
      if (excluded.has(node.id.value)) continue;
      const items = itemTokenUses(node.surface).flatMap((use) => (use.property === "color" ? [use.token_id] : []));
      // A layer that names a variable in several places is one layer.
      const ends = new Set([...(first ? [first] : []), ...items].map((id) => {
        for (const seen = new Set<string>(); tokens.get(id)?.alias && !seen.has(id); ) {
          seen.add(id);
          id = tokens.get(id)!.alias!.value;
        }
        return id;
      }));
      for (const id of ends) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/** Whether a color is one of those to change. */
const wanted = (input: ColorChangeInput) => {
  const from = [input.from, ...(input.also ?? [])].filter((color) => !sameColor(color, input.to));
  return (color: Rgba) => from.some((one) => sameColor(one, color));
};

/** The variables of their own value that are `from` in some mode, and the command for the chosen ones. */
function colorVariables(document: Document, input: ColorChangeInput): { variables: ColorVariable[]; places: ColorPlace[]; operations: Operation[] } {
  const chosen = new Set(input.variables ?? []);
  const layers = boundFills(document, input.excluded ?? new Set());
  const variables: ColorVariable[] = [];
  const places: ColorPlace[] = [];
  const operations: Operation[] = [];
  const to = rgba(input.to);
  const match = wanted(input);
  // Each value stays in the form it was written in.
  const color = (value: unknown): unknown => {
    const read = tokenColor(value);
    return read !== null && match(read) ? (typeof value === "string" ? colorValueToHex(to) : to) : null;
  };
  for (const token of document.tokens as Token[]) {
    if ((token.kind.kind !== "color" && token.kind.kind !== "shadow") || token.alias) continue;
    const change = token.kind.kind === "color" ? color : (value: unknown) => shadowValue(value, color);
    const modes: ColorValueAt[] = [];
    /** The new value, noted under `at`; null when this one keeps what it has. */
    const next = (value: unknown, at: ColorValueAt): unknown => {
      const out = value === undefined || value === null ? null : change(value);
      if (out !== null) modes.push(at);
      return out;
    };
    const themes = (held: Token["modes"], at: (theme: "light" | "dark") => ColorValueAt) => {
      const out = (["light", "dark"] as const).flatMap((theme) => {
        const value = next(held?.[theme], at(theme));
        return value === null ? [] : [[theme, value] as const];
      });
      return out.length > 0 ? ({ ...held, ...Object.fromEntries(out) } as NonNullable<Token["modes"]>) : null;
    };
    const value = next(token.value, "value");
    const themed = themes(token.modes, (theme) => theme);
    const inModes = Object.entries(token.mode_values ?? {}).map(([mode, entry]) => {
      // A reference gives the value: what is stored beside it is not used.
      if (entry.alias !== undefined) return [mode, entry, false] as const;
      const own = next(entry.value, `mode:${mode}`);
      const under = themes(entry.modes, () => `mode:${mode}`);
      return [mode, { ...entry, ...(own !== null ? { value: own } : {}), ...(under ? { modes: under } : {}) }, own !== null || under !== null] as const;
    });
    if (modes.length === 0) continue;
    variables.push({ id: token.id.value, name: token.name, modes: [...new Set(modes)], layers: layers.get(token.id.value) ?? 0 });
    if (!chosen.has(token.id.value)) continue;
    places.push({ kind: "variable", where: "variable", holderId: token.id.value, holderName: token.name });
    operations.push({
      kind: "UpdateToken",
      id: token.id,
      patch: {
        ...(value !== null ? { value } : {}),
        ...(themed ? { modes: themed } : {}),
        ...(inModes.some(([, , touched]) => touched) ? { mode_values: Object.fromEntries(inModes.map(([mode, entry]) => [mode, entry])) } : {}),
      },
    });
  }
  return { variables, places, operations };
}

/** What changing `from` into `to` does: every place, what is left and why, and the commands of one step. */
export function planColorChange(document: Document, input: ColorChangeInput): ColorChangePlan {
  const excluded = input.excluded ?? new Set<string>();
  const plan: ColorChangePlan = { places: [], left: [], variables: [], withheld: 0, operations: [] };
  if (![input.from, ...(input.also ?? [])].some((color) => !sameColor(color, input.to))) return plan;
  const to = rgba(input.to);
  const match = wanted(input);
  plan.operations = walkColors(document, excluded, {
    color(color, place, left) {
      if (!match(color)) return null;
      if (left === "excluded") plan.withheld += 1;
      else if (left) plan.left.push({ ...place, reason: left });
      else {
        plan.places.push(place);
        return to;
      }
      return null;
    },
  });
  releasedColors(document, excluded, (color, place, hidden) => {
    if (!match(color)) return;
    if (hidden) plan.withheld += 1;
    else plan.left.push({ ...place, reason: "library" });
  });
  const variables = colorVariables(document, input);
  plan.variables = variables.variables;
  plan.places.push(...variables.places);
  plan.operations.push(...variables.operations);
  return plan;
}

export interface ColorPlaceEntry {
  color: Rgba;
  place: ColorPlace;
  left: ColorLeftReason | "excluded" | null;
}

/** Every place a color is stored in, with why a place is left as it is. The same walk a change uses, without changing. */
export function colorPlaces(document: Document, excluded: ReadonlySet<string> = new Set()): ColorPlaceEntry[] {
  const found: ColorPlaceEntry[] = [];
  walkColors(document, excluded, {
    color(color, place, left) {
      found.push({ color: rgba(color), place, left });
      return null;
    },
  });
  releasedColors(document, excluded, (color, place, hidden) => {
    found.push({ color: rgba(color), place, left: hidden ? "excluded" : "library" });
  });
  return found;
}

export interface UsedColor {
  color: Rgba;
  places: number;
}

/** The colors the layers, components and pages hold, the most used first. */
export function documentColors(document: Document, excluded: ReadonlySet<string> = new Set()): UsedColor[] {
  const colors = new Map<string, UsedColor>();
  walkColors(document, excluded, {
    color(color, _place, left) {
      if (left === "excluded") return null;
      const key = `${color.r},${color.g},${color.b},${color.a}`;
      const entry = colors.get(key) ?? colors.set(key, { color: rgba(color), places: 0 }).get(key)!;
      entry.places += 1;
      return null;
    },
  });
  return [...colors.values()].sort((a, b) => b.places - a.places);
}

/** Colors a person may take for `from`: no channel further off than `within`. They are listed, never changed with it. */
export function similarColors(colors: readonly UsedColor[], from: Rgba, within = 8): UsedColor[] {
  return colors.filter(({ color }) => !sameColor(color, from) && (["r", "g", "b", "a"] as const).every((key) => Math.abs(color[key] - from[key]) <= within));
}
