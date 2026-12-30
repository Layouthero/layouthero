// E075: what differs between the text the export wrote and the text a person handed back. Both are read by the
// same reader, so what was not touched can never count as a change.
import { classesOf, layerKeyOf, attributeOf, type FrameCode, type LayerRef } from "./generate.ts";
import { parseMarkup, parseStyles, type MarkupElement, type MarkupNode, type ParseError, type StyleDeclaration, type StyleRule } from "./parse.ts";

export interface CodeText {
  html: string;
  css: string;
}

export type FindingCode =
  | ParseError["code"]
  | "frame_removed" | "outside_frame" | "layer_unknown" | "layer_twice" | "layer_moved" | "tag_changed" | "attribute_changed" | "element_new" | "loose_text"
  | "text_styling" | "text_structure"
  | "css_line" | "css_rule" | "css_read_only" | "css_rule_removed";

export interface Finding {
  code: FindingCode | string;
  part: "html" | "css";
  line: number;
  column: number;
  layer?: string;
  property?: string;
  /** Words for the sentence: names of layers or of variables. */
  name?: string;
  /** The refusal of the core, for `commandErrorText`; its words are never shown. */
  error?: { code: string; details?: unknown; message: string };
}

export interface Written {
  value: string;
  line: number;
  column: number;
}

/** A new element: a layer to make. */
export interface Added {
  tag: string;
  /** Its words; null: it holds elements, or nothing. */
  text: string | null;
  style: Map<string, Written>;
  children: Added[];
  line: number;
  column: number;
}

export type Change =
  | { kind: "text"; key: string; from: string[]; to: string[]; line: number; column: number }
  | { kind: "style"; key: string; property: string; from: string | null; to: string | null; line: number; column: number }
  /** The line is that of the nearest layer around it that stays. */
  | { kind: "remove"; key: string; line: number; column: number }
  | { kind: "order"; key: string; from: string[]; to: string[]; line: number; column: number }
  | { kind: "add"; parent: string; after: string | null; added: Added; line: number; column: number };

export const NEW_TAGS = new Set(["div", "p", "span", "h1", "h2", "h3", "h4", "h5", "h6"]);

interface Item {
  element: MarkupElement;
  parent: string | null;
  /** The layers in it, in their order. */
  children: string[];
  /** For a text: its pieces of words and the elements between them. */
  words: string[];
  shape: string;
  /** Elements in it that are no layers and no new ones. */
  others: MarkupElement[];
}

interface Read {
  items: Map<string, Item>;
  added: { parent: string; after: string | null; element: MarkupElement }[];
  findings: Finding[];
}

const at = (code: Finding["code"], place: { line: number; column: number }, extra: Partial<Finding> = {}): Finding => ({ code, part: "html", line: place.line, column: place.column, ...extra });

const blank = (node: MarkupNode): boolean => node.kind === "text" && node.text.trim() === "";

/** The words of a text layer, piece by piece, and the elements they stand in. */
function wordsOf(element: MarkupElement): { words: string[]; shape: string } {
  const words: string[] = [];
  const plain = element.children.every((child) => child.kind === "text" || child.tag === "br");
  if (plain) {
    const text = element.children.map((child) => (child.kind === "text" ? child.text : "\n")).join("");
    return { words: text === "" ? [] : [text], shape: "" };
  }
  const walk = (node: MarkupElement): string =>
    node.children
      .map((child) => {
        if (child.kind === "text") {
          words.push(child.text);
          return "#";
        }
        return `<${child.tag} ${child.attributes.map((item) => `${item.name}=${item.value}`).join(" ")}>${walk(child)}</>`;
      })
      .join("");
  return { words, shape: walk(element) };
}

function read(nodes: readonly MarkupNode[], root: string, layers: ReadonlyMap<string, LayerRef>): Read {
  const out: Read = { items: new Map(), added: [], findings: [] };
  const visit = (element: MarkupElement, parent: string | null, key: string): void => {
    const layer = layers.get(key)!;
    const text = layer.kind === "text";
    const item: Item = { element, parent, children: [], others: [], ...(text ? wordsOf(element) : { words: [], shape: "" }) };
    out.items.set(key, item);
    if (text) return;
    let after: string | null = null;
    for (const child of element.children) {
      if (child.kind === "text") {
        if (!blank(child)) item.words.push(child.text.trim());
        continue;
      }
      const childKey = layerKeyOf(child, layers);
      if (childKey !== undefined && layers.has(childKey)) {
        if (out.items.has(childKey)) out.findings.push(at("layer_twice", child, { layer: childKey }));
        else {
          item.children.push(childKey);
          after = childKey;
          visit(child, key, childKey);
        }
      } else if (childKey !== undefined) out.findings.push(at("layer_unknown", child));
      else if (NEW_TAGS.has(child.tag)) out.added.push({ parent: key, after, element: child });
      else {
        item.shape += `<${child.tag}>`;
        item.others.push(child);
      }
    }
  };
  let found = false;
  for (const node of nodes) {
    if (blank(node)) continue;
    if (node.kind === "element" && !found && layerKeyOf(node, layers) === root) {
      found = true;
      visit(node, null, root);
    } else out.findings.push(at("outside_frame", node));
  }
  return out;
}

const attributes = (element: MarkupElement): string =>
  element.attributes.filter((item) => item.name !== "class").map((item) => `${item.name}=${item.value}`).sort().join("\n");
const classes = (element: MarkupElement): string => classesOf(element).sort().join(" ");

function compareMarkup(base: Read, edited: Read, changes: Change[], findings: Finding[]): Set<string> {
  findings.push(...edited.findings);
  const removed = new Set([...base.items.keys()].filter((key) => !edited.items.has(key)));
  for (const [key, before] of base.items) {
    const now = edited.items.get(key);
    if (!now) continue;
    const place = now.element;
    if (now.parent !== before.parent) findings.push(at("layer_moved", place, { layer: key }));
    if (now.element.tag !== before.element.tag) findings.push(at("tag_changed", place, { layer: key }));
    if (attributes(now.element) !== attributes(before.element) || classes(now.element) !== classes(before.element)) findings.push(at("attribute_changed", place, { layer: key }));
    if (before.shape === "" && now.shape !== "") {
      findings.push(at(before.children.length > 0 || now.words.length === 0 ? "element_new" : "text_styling", now.others[0] ?? place, { layer: key }));
    } else if (before.shape !== now.shape) findings.push(at("text_structure", place, { layer: key }));
    else if (before.words.join("\u0000") !== now.words.join("\u0000")) {
      if (before.children.length > 0 || now.children.length > 0 || edited.added.some((item) => item.parent === key)) findings.push(at("loose_text", place, { layer: key }));
      else changes.push({ kind: "text", key, from: before.words, to: now.words, line: place.line, column: place.column });
    }
    const stays = (list: readonly string[], other: readonly string[]) => list.filter((child) => other.includes(child));
    const from = stays(before.children, now.children);
    const to = stays(now.children, before.children);
    if (from.join(" ") !== to.join(" ")) changes.push({ kind: "order", key, from, to, line: place.line, column: place.column });
  }
  // A removal that took a layer along is one removal: the layers under a removed one go with it.
  for (const key of removed) {
    let around = base.items.get(key)!.parent;
    while (around !== null && removed.has(around)) around = base.items.get(around)!.parent;
    const place = edited.items.get(around ?? "")?.element ?? { line: 1, column: 1 };
    changes.push({ kind: "remove", key, line: place.line, column: place.column });
  }
  return removed;
}

const words = (value: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let index = 0; index <= value.length; index += 1) {
    const letter = value[index];
    if (letter === "(") depth += 1;
    else if (letter === ")") depth -= 1;
    if (letter === undefined || (depth === 0 && /\s/.test(letter))) {
      if (index > from) out.push(value.slice(from, index));
      from = index + 1;
    }
  }
  return out;
};

const SIDES = ["top", "right", "bottom", "left"] as const;
export const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"] as const;
/** The one to four values of a box shorthand, for each of its four. */
const four = <T>(list: readonly T[]): [T, T, T, T] => [list[0]!, list[1] ?? list[0]!, list[2] ?? list[0]!, list[3] ?? list[1] ?? list[0]!];

/** A declaration as the longhand ones it stands for, so that a shorthand and a longhand meet. */
function longhand(property: string, value: string): [string, string][] {
  const parts = words(value);
  if ((property === "padding" || property === "margin") && parts.length >= 1 && parts.length <= 4) return four(parts).map((part, i) => [`${property}-${SIDES[i]}`, part]);
  if (property === "gap" && parts.length >= 1 && parts.length <= 2) return [["row-gap", parts[0]!], ["column-gap", parts[1] ?? parts[0]!]];
  if (property === "border-radius" && parts.length >= 1 && parts.length <= 4 && !value.includes("/")) return four(parts).map((part, i) => [`border-${CORNERS[i]}-radius`, part]);
  if (property === "background" && parts.length === 1) return [["background-color", value]];
  return [[property, value]];
}

/** The declarations of the rules of one selector, as they count. */
function cascade(declarations: readonly StyleDeclaration[], into: Map<string, Written>): void {
  for (const { property, value, line, column } of declarations) for (const [name, part] of longhand(property, value)) into.set(name, { value: part, line, column });
}

/** Whether two values say the same: spaces and the case of words of CSS do not count, those in quotes do. */
const normal = (value: string): string => {
  const flat = value.replace(/\s+/g, " ").replace(/ ?, ?/g, ",");
  return /["']/.test(flat) ? flat : flat.toLowerCase();
};

interface Sheet {
  own: Map<string, { style: Map<string, Written>; line: number; column: number }>;
  others: Map<string, { text: string; line: number; column: number }>;
  /** Rules that a new element may name by a class of its own. */
  classes: Map<string, Map<string, Written>>;
}

function sheet(rules: readonly StyleRule[], layers: ReadonlyMap<string, LayerRef>): Sheet {
  const out: Sheet = { own: new Map(), others: new Map(), classes: new Map() };
  for (const rule of rules) {
    const key = rule.media === null && rule.selector.startsWith(".lh-") ? rule.selector.slice(4) : "";
    if (layers.has(key)) {
      const held = out.own.get(key) ?? { style: new Map<string, Written>(), line: rule.line, column: rule.column };
      cascade(rule.declarations, held.style);
      out.own.set(key, held);
      continue;
    }
    const name = `${rule.media ?? ""} ${rule.selector}`;
    const held = out.others.get(name);
    const text = rule.declarations.map((item) => `${item.property}:${normal(item.value)}`).join(";");
    out.others.set(name, held ? { ...held, text: `${held.text};${text}` } : { text, line: rule.line, column: rule.column });
    const single = rule.media === null ? /^\.([a-zA-Z0-9_-]+)$/.exec(rule.selector)?.[1] : undefined;
    if (single !== undefined && !single.startsWith("lh-")) {
      const style = out.classes.get(single) ?? new Map<string, Written>();
      cascade(rule.declarations, style);
      out.classes.set(single, style);
    }
  }
  return out;
}

const cssAt = (code: Finding["code"], place: { line: number; column: number }, extra: Partial<Finding> = {}): Finding => ({ ...at(code, place, extra), part: "css" });

/** What a new element says: its classes' rules, then its own `style`. */
function addedOf(element: MarkupElement, styles: Sheet, used: Set<string>, findings: Finding[]): Added {
  const style = new Map<string, Written>();
  for (const name of classesOf(element)) {
    const rule = styles.classes.get(name);
    if (rule) for (const [property, written] of rule) style.set(property, written);
    used.add(` .${name}`);
  }
  const inline = attributeOf(element, "style");
  if (inline !== undefined) {
    const parsed = parseStyles(`x{${inline.replace(/[{}]/g, "")}}`);
    for (const item of parsed.rules[0]?.declarations ?? []) cascade([{ ...item, line: element.line, column: element.column }], style);
  }
  if (element.attributes.some((item) => item.name !== "class" && item.name !== "style")) findings.push(at("attribute_changed", element));
  const inside = element.children.filter((child): child is MarkupElement => child.kind === "element");
  const holds = inside.filter((child) => child.tag !== "br");
  for (const child of holds) if (!NEW_TAGS.has(child.tag)) findings.push(at("element_new", child));
  const text = element.children.map((child) => (child.kind === "text" ? child.text : child.tag === "br" ? "\n" : "")).join("");
  if (holds.length > 0 && text.trim() !== "") findings.push(at("loose_text", element));
  return {
    tag: element.tag,
    text: holds.length === 0 && text.trim() !== "" ? text : null,
    style,
    children: holds.filter((child) => NEW_TAGS.has(child.tag)).map((child) => addedOf(child, styles, used, findings)),
    line: element.line,
    column: element.column,
  };
}

export interface ReadResult {
  changes: Change[];
  findings: Finding[];
  /** How many layers of the text were found in the edited one; for the proof that the reading is not empty. */
  layersRead: number;
}

/** The words of every text of the frame's code, piece by piece, by the layer's key. */
export function textPieces(code: CodeText & Pick<FrameCode, "layers">): Map<string, string[]> {
  const markup = parseMarkup(code.html, true);
  const root = layerKeyOf(markup.nodes.find((node): node is MarkupElement => node.kind === "element")!, code.layers)!;
  return new Map([...read(markup.nodes, root, code.layers).items].map(([key, item]) => [key, item.words]));
}

/** What `edited` changes against `base`, the text the export wrote for the frame of `code`. */
export function readChanges(code: CodeText & Pick<FrameCode, "layers">, edited: CodeText, base: CodeText = code): ReadResult {
  const layers = code.layers;
  const changes: Change[] = [];
  const findings: Finding[] = [];
  const baseMarkup = parseMarkup(base.html, true);
  const root = layerKeyOf(baseMarkup.nodes.find((node): node is MarkupElement => node.kind === "element")!, layers)!;
  const before = read(baseMarkup.nodes, root, layers);
  const editedMarkup = parseMarkup(edited.html);
  // With the structure broken nothing of the HTML is taken: a missing end would move and remove layers.
  const now = editedMarkup.error ? null : read(editedMarkup.nodes, root, layers);
  let removed = new Set<string>();
  if (editedMarkup.error) findings.push(at(editedMarkup.error.code, editedMarkup.error));
  else if (!now!.items.has(root)) findings.push(at("frame_removed", { line: 1, column: 1 }));
  else removed = compareMarkup(before, now!, changes, findings);

  const baseSheet = sheet(parseStyles(base.css, true).rules, layers);
  const parsed = parseStyles(edited.css);
  const used = new Set<string>();
  const styles = parsed.error ? null : sheet(parsed.rules, layers);
  if (parsed.error) findings.push(cssAt(parsed.error.code, parsed.error));

  if (now && now.items.has(root)) {
    for (const item of now.added) {
      changes.push({ kind: "add", parent: item.parent, after: item.after, added: addedOf(item.element, styles ?? baseSheet, used, findings), line: item.element.line, column: item.element.column });
    }
  }
  if (!styles) return { changes, findings, layersRead: now?.items.size ?? 0 };

  for (const item of parsed.broken) findings.push(cssAt("css_line", item));
  const broken = new Set(parsed.broken.filter((item) => item.media === null).map((item) => item.selector.slice(4)));
  for (const [key, rule] of styles.own) {
    if (removed.has(key)) continue;
    const was = baseSheet.own.get(key)?.style ?? new Map<string, Written>();
    for (const [property, written] of rule.style) {
      const old = was.get(property)?.value ?? null;
      if (old === null || normal(old) !== normal(written.value)) changes.push({ kind: "style", key, property, from: old, to: written.value, line: written.line, column: written.column });
    }
    // A line that cannot be read is not a line taken away.
    if (broken.has(key)) continue;
    for (const [property, written] of was) {
      if (!rule.style.has(property)) changes.push({ kind: "style", key, property, from: written.value, to: null, line: rule.line, column: rule.column });
    }
  }
  for (const [key, rule] of baseSheet.own) {
    if (!styles.own.has(key) && !removed.has(key)) findings.push(cssAt("css_rule_removed", rule, { layer: key }));
  }
  for (const [name, rule] of styles.others) {
    const was = baseSheet.others.get(name);
    if (!was && !used.has(name)) findings.push(cssAt("css_rule", rule));
    else if (was && normal(was.text) !== normal(rule.text)) findings.push(cssAt("css_read_only", rule));
  }
  for (const [name, rule] of baseSheet.others) if (!styles.others.has(name)) findings.push(cssAt("css_read_only", rule));
  return { changes, findings, layersRead: now?.items.size ?? 0 };
}
