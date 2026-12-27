// 0.3.8: the looks of the controls as one format writes them. The format says how it writes a layer and its words;
// this file asks it for every look and hands the answers to `lookRules`.
import { modesAt, parseId, resolveToken, effectiveArtworkTheme, iconOf, type Document, type Node } from "@layouthero/core";
import type { ExportControl, LookLayer, StatePlan } from "./controlStates";
import type { ExpandedDocument } from "./expandInstances";
import { beside, lookRules, sharedClasses, type Declarations, type StateRule } from "./stateRules";
import { filterId, lookRasterNode } from "./surface";
import { textCharacters } from "./textCss";
import type { ExtraRule } from "./strokeBox";
import type { ExportContext, ExportDiagnostic } from "./types";

export interface FormatWriter<T> {
  /** The declarations of a layer as the format writes them, in order; extra rules and filters go into the lists. */
  declarations: (layer: LookLayer, extras: ExtraRule[], filters: string[], diags: ExportDiagnostic[]) => Array<[string, string]>;
  content: (node: Node, document: Document, diags: ExportDiagnostic[]) => { written: T; key: string };
  /** The content with words that only a screen reader takes after it. */
  named: (written: T, extra: string) => T;
  /** The content with `from` replaced by `to` in the rules it brings. */
  renamed: (written: T, from: RegExp, to: string) => T;
}

export interface Looks<T> {
  controls: ReadonlyMap<string, ExportControl>;
  /** Rules of the looks, in their order. */
  rules: StateRule[];
  /** Rules the page at rest needs for them. */
  css: string;
  contents: ReadonlyMap<string, T[]>;
  layers: ReadonlySet<string>;
  /** SVG filters that the looks of an element refer to. */
  filtersOf: (id: string) => string[];
  /** Controls whose words differ between looks: their name is not an `aria-label`, which would hide the words. */
  named: ReadonlySet<string>;
  /** Controls written without their element, which HTML does not allow inside the one around them. */
  nested: ReadonlySet<string>;
  native: (control: ExportControl) => boolean;
  /** The class an element shares with its copies, whose rules are written once. */
  shared: ReadonlyMap<string, string>;
  /** What the looks report about their layers. */
  diagnostics: ExportDiagnostic[];
}

const kebab = (key: string): string => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const escapeClass = (value: string): string => value.replace(/[^a-zA-Z0-9_-]/g, "-");

/** A short mark of a text, the same for the same text. */
function mark(text: string): string {
  let hash = 2166136261;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 16777619) >>> 0;
  return hash.toString(36);
}

/** Whether a screen reader finds words in the layer or in what it shows. */
function speaks(layer: LookLayer): boolean {
  const byId = new Map(layer.document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
  const said = (node: Node): boolean =>
    Boolean(node.text && "characters" in node.text && textCharacters(node.text).trim()) ||
    Boolean(iconOf(node)?.label) ||
    node.children.some((child) => {
      const next = byId.get(child.value);
      return next !== undefined && next.visible && said(next);
    });
  return said(layer.node);
}

const NAME_CSS = ".lh__name { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }\n";

export function looksOf<T>(
  plan: StatePlan,
  context: ExportContext,
  interactive: (node: Node) => "a" | "button" | null,
  escape: (value: string) => string,
  nameElement: (name: string) => string,
  /** The language of each page, in the order of the pages. */
  languages: readonly (string | undefined)[],
  format: FormatWriter<T>,
): Looks<T> {
  const found = new Map<string, ExportDiagnostic>();
  const pageOf = new Map<string, number>();
  const resting = new Map<string, Node>();
  const atRest = (id: string): Node | undefined => {
    if (!resting.has(id)) plan.document().manifest.pages.forEach((page) => page.nodes.forEach((node) => resting.set(node.id.value, node)));
    return resting.get(id);
  };
  /** Words are written for the language of the page they stand on. */
  const speak = (id: string) => {
    if (!pageOf.has(id)) plan.document().manifest.pages.forEach((page, index) => page.nodes.forEach((node) => pageOf.set(node.id.value, index)));
    context.language = languages[pageOf.get(id) ?? 0];
  };
  /** What a look reports about its layer is said of the element it is written as. */
  const note = (diags: ExportDiagnostic[], layer: LookLayer, id: string) => {
    for (const diag of diags) {
      const own = layer.node.id.value;
      const written = { ...diag, ...(diag.nodeId?.value === own ? { nodeId: parseId(id) } : {}), message: diag.message.replaceAll(own, id) };
      found.set(`${written.ruleId}\n${written.nodeId?.value ?? ""}\n${written.message}`, written);
    }
  };
  const filters = new Map<string, Map<string, string>>();

  const named = new Set<string>();
  for (const family of plan.families) {
    for (const control of family.controls) {
      const layers = [family.look([]), ...control.states.map((state) => family.look([{ control: control.id, state }]))].flatMap((look) => look.get(control.id) ?? []);
      const spoken = layers.map(speaks);
      if (spoken.includes(true) && spoken.includes(false)) named.add(control.id);
    }
  }

  const byId = new Map(plan.document().manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
  const nested = new Set<string>();
  const native = new Set<string>();
  for (const [id] of plan.controls) {
    const node = byId.get(id);
    const own = node && interactive(node);
    if (!node || !own) continue;
    let inside = false;
    for (let at = node.parent_id ? byId.get(node.parent_id.value) : undefined, left = byId.size; at && left > 0; left -= 1) {
      const kind = interactive(at);
      if (kind && (own === "button" || kind === "a")) inside = true;
      at = at.parent_id ? byId.get(at.parent_id.value) : undefined;
    }
    if (inside) nested.add(id);
    else if (own === "button") native.add(id);
  }

  // The layers that say a mode under some look write the variables of each look themselves.
  const moded = new Set(
    [...byId.values(), ...plan.lookNodes].filter((node) => Object.keys(node.modes ?? {}).length > 0).map((node) => node.id.value.replace(/~\d+$/, "")),
  );
  const variables = (layer: LookLayer, id: string): Array<[string, string]> => {
    const modes = context.modes;
    if (!modes || !moded.has(id)) return [];
    const choice = modesAt(layer.document, layer.node);
    return [...context.tokenMap.keys()].flatMap((token): Array<[string, string]> => {
      if (!modes.axes.depends.has(token.value)) return [];
      const resolved = resolveToken(layer.document.tokens, token, effectiveArtworkTheme(layer.document), choice);
      const value = resolved.ok && resolved.value.typed.kind === "color" ? resolved.value.typed.value : resolved.ok ? resolved.value.typed.value : null;
      const text =
        value !== null && typeof value === "object" && "r" in value ? `rgba(${value.r},${value.g},${value.b},${Number((value.a / 255).toFixed(4))})` : typeof value === "number" ? `${value}px` : typeof value === "string" ? value : null;
      return text === null ? [] : [[context.tokenMap.get(token)!, text]];
    });
  };

  const declarations = (found: LookLayer, id: string): Declarations => {
    speak(id);
    const layer = { ...found, node: lookRasterNode(found.node, atRest(id)) };
    const extras: ExtraRule[] = [];
    const own: string[] = [];
    const diags: ExportDiagnostic[] = [];
    let lines = format.declarations(layer, extras, own, diags);
    note(diags, layer, id);
    // A filter is named by the layer it was made for: here by the element, and by what it is.
    for (const markup of own) {
      const from = filterId(layer.node);
      const body = markup.replaceAll(`"${from}"`, '"#"');
      const to = `${filterId({ ...layer.node, id: parseId(id) })}--${mark(body)}`;
      lines = lines.map(([property, value]) => [property, value.replaceAll(`#${from}"`, `#${to}"`)]);
      const held = filters.get(id) ?? new Map<string, string>();
      filters.set(id, held.set(to, body.replaceAll('"#"', `"${to}"`)));
    }
    const out: Declarations = new Map([["", new Map([...lines, ...variables(layer, id)])]]);
    for (const extra of extras) {
      const key = beside(extra.suffixes.join("\u0000"), extra.media);
      const held = out.get(key) ?? new Map<string, string>();
      for (const [property, value] of Object.entries(extra.style)) held.set(kebab(property), value);
      out.set(key, held);
    }
    return out;
  };

  const content = (layer: LookLayer, id: string, variant: number) => {
    const name = variant ? `${id}-w${variant}` : id;
    const node: Node = { ...layer.node, id: parseId(name) };
    speak(id);
    const diags: ExportDiagnostic[] = [];
    let { written, key } = format.content(node, layer.document, diags);
    note(diags, { ...layer, node }, id);
    // A rule for the element itself names the element, whichever of its contents brought it.
    if (variant) written = format.renamed(written, new RegExp(`\\.lh-${escapeClass(name)}(?![\\w-])`, "g"), `.lh-${escapeClass(id)}`);
    if (named.has(id) && !speaks(layer)) {
      const element = byId.get(id)!;
      written = format.named(written, nameElement(escape(element.name)));
      key += "\nname";
    }
    return { written, key };
  };

  const made = lookRules(plan, { declarations, content });
  const isNative = (control: ExportControl) => native.has(control.id);
  return {
    shared: sharedClasses(made.rules, plan.families.map((family) => family.elements(family.root)), isNative),
    diagnostics: [...found.values()],
    controls: plan.controls,
    rules: made.rules,
    css: named.size > 0 ? NAME_CSS : "",
    contents: made.contents,
    layers: made.layers,
    filtersOf: (id) => [...(filters.get(id)?.values() ?? [])],
    named,
    nested,
    native: isNative,
  };
}

/** The layers that only looks have, so that a remark about one is said of its component's layer. */
export function withAdded(expanded: ExpandedDocument, plan: StatePlan | null): ExpandedDocument {
  if (!plan) return expanded;
  return {
    ...expanded,
    templates: new Map([...expanded.templates, ...plan.templates]),
    templateLayers: new Map([...expanded.templateLayers, ...plan.templateLayers]),
  };
}
