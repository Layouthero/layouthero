// E075: the text that is edited: the HTML and the CSS of one frame, as the export writes them. It is the
// export's own output, read by the reader that will read the edited text, and written again with one element on a
// line. Left out of the page's rules: its reset, its variables and its document box. Folded: drawings and data.
import { withoutPrivateLayers, type Document, type Node } from "@layouthero/core";
import { cssClassName, expandInstances, htmlParts, type ExportOptions } from "@layouthero/export";
import { MAX_CODE_BYTES, parseMarkup, parseStyles, VOID_TAGS, type MarkupElement, type MarkupNode, type StyleRule } from "./parse.ts";

export interface LayerRef {
  /** The word that names the layer in the classes: `lh-id-<key>`, `lh-<key>`. */
  key: string;
  /** The id of the layer in the exported tree; inside an instance it is not a layer of the document. */
  id: string;
  kind: Node["kind"];
  /** The instance on the page the layer is drawn by; absent: a layer of the page itself. */
  instanceId?: string;
  /** Inside an instance: the ids of the component's layers that lead to it, as an override names it. */
  path?: string;
}

export interface FrameCode {
  frameId: string;
  pageId: string;
  html: string;
  css: string;
  /** Every layer that stands in the text, by the key of its classes. */
  layers: Map<string, LayerRef>;
  /** The exported layers, with the values as they are seen, by their id in the export. */
  seen: Map<string, Node>;
}

export type CodeRefusal = "no_frame" | "not_a_frame" | "private" | "inside_instance" | "no_code" | "too_large";

export const CODE_OPTIONS: ExportOptions = { width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, format: "html" };

const escapeText = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const escapeValue = (value: string): string => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

export const attributeOf = (element: MarkupElement, name: string): string | undefined => element.attributes.find((item) => item.name === name)?.value;
export const classesOf = (element: MarkupElement): string[] => (attributeOf(element, "class") ?? "").split(/\s+/).filter(Boolean);
/** The key of the layer an element says it is; `lh-id-` first, else a class of a rule of a layer. */
export function layerKeyOf(element: MarkupElement, layers: ReadonlyMap<string, unknown>): string | undefined {
  const classes = classesOf(element);
  const named = classes.find((name) => name.startsWith("lh-id-"));
  if (named) return named.slice("lh-id-".length);
  return classes.find((name) => name.startsWith("lh-") && layers.has(name.slice(3)))?.slice(3);
}

/** A node of the printed text: what the reader reads, or a remark that says what is not there to edit. */
type Printed = MarkupNode | { kind: "remark"; text: string };

/** Takes out what stands for drawing only: the box around letters, and the drawings and filters. */
function folded(nodes: readonly MarkupNode[]): Printed[] {
  const out: Printed[] = [];
  const add = (node: Printed): void => {
    const last = out[out.length - 1];
    if (node.kind === "text" && last?.kind === "text") out[out.length - 1] = { ...last, text: last.text + node.text };
    else out.push(node);
  };
  for (const node of nodes) {
    if (node.kind === "text") add(node);
    else if (node.tag === "svg") add({ kind: "remark", text: "drawing, not edited here" });
    else if (node.tag === "span" && attributeOf(node, "class") === "lh__letters") folded(node.children).forEach(add);
    else add({ ...node, children: folded(node.children) as MarkupNode[] });
  }
  return out;
}

const openTag = (element: MarkupElement): string =>
  `<${element.tag}${element.attributes.map(({ name, value }) => ` ${name}="${escapeValue(value)}"`).join("")}>`;

function inline(node: Printed): string {
  if (node.kind === "text") return escapeText(node.text);
  if (node.kind === "remark") return `<!-- ${node.text} -->`;
  if (VOID_TAGS.has(node.tag)) return openTag(node);
  return `${openTag(node)}${(node.children as Printed[]).map(inline).join("")}</${node.tag}>`;
}

/** One layer on a line, its layers below it; the words of a text stay as they are. */
function print(element: MarkupElement, layers: ReadonlyMap<string, LayerRef>, depth: number, out: string[]): void {
  const pad = "  ".repeat(depth);
  const key = layerKeyOf(element, layers);
  const layer = key === undefined ? undefined : layers.get(key);
  const children = element.children as Printed[];
  const holdsLayers = layer?.kind !== "text" && children.some((child) => child.kind === "element") && children.every((child) => child.kind !== "text");
  if (layer?.instanceId && layer.path === "") out.push(`${pad}<!-- component: its texts and what it may change -->`);
  if (!holdsLayers) {
    out.push(`${pad}${inline(element)}`);
    return;
  }
  out.push(`${pad}${openTag(element)}`);
  for (const child of children) {
    if (child.kind === "element") print(child, layers, depth + 1, out);
    else out.push(`${pad}  ${inline(child)}`);
  }
  out.push(`${pad}</${element.tag}>`);
}

/** The layers of the page and of the exported tree, by the key of their classes. */
function layerRefs(expanded: ReturnType<typeof expandInstances>): { layers: Map<string, LayerRef>; seen: Map<string, Node> } {
  const nodes = expanded.document.manifest.pages.flatMap((page) => page.nodes);
  const seen = new Map(nodes.map((node) => [node.id.value, node]));
  // An id of an expanded layer is `<instance>__<layer of the component>`, however deep.
  const paths = new Map<string, { instanceId: string; path: string } | null>();
  const pathOf = (id: string): { instanceId: string; path: string } | null => {
    const known = paths.get(id);
    if (known !== undefined) return known;
    const template = expanded.templates.get(id);
    const owner = expanded.templateLayers.get(id)?.value;
    let found: { instanceId: string; path: string } | null = null;
    if (owner !== undefined && template === undefined) found = { instanceId: owner, path: "" };
    else if (owner !== undefined && template !== undefined && id.endsWith(`__${template}`)) {
      const above = pathOf(id.slice(0, -template.length - 2));
      // `<instance>__<layer>` names a layer of that instance's component; `above.path` leads to the instance.
      if (above) found = { instanceId: above.instanceId, path: above.path === "" ? template : `${above.path}/${template}` };
    }
    paths.set(id, found);
    return found;
  };
  const layers = new Map<string, LayerRef>();
  for (const node of nodes) {
    const key = cssClassName(node).slice(3);
    const inside = expanded.templateLayers.has(node.id.value) ? pathOf(node.id.value) : null;
    layers.set(key, { key, id: node.id.value, kind: node.kind, ...(inside ?? {}) });
  }
  return { layers, seen };
}

/** The declarations of a rule as they count: of a property written twice, the last one. */
function counted(rule: StyleRule): StyleRule["declarations"] {
  const last = new Map(rule.declarations.map((item, index) => [item.property, index]));
  return rule.declarations.filter((item, index) => last.get(item.property) === index);
}

const withoutData = (value: string): string => (value.includes("data:") ? value.replace(/url\((["']?)data:[^)]*\1\)/g, 'url("data:…")') : value);

/** The layer a selector names: its own rule, or one beside it (`__f`, `::after`, `:hover`). */
function ownerOf(selector: string, layers: ReadonlyMap<string, LayerRef>): { key: string; own: boolean } | undefined {
  const found = /^\.lh-(?:id-)?([a-zA-Z0-9_-]+)/.exec(selector);
  if (!found) return undefined;
  const word = found[1]!;
  if (layers.has(word)) return { key: word, own: selector === `.lh-${word}` };
  // `__f` of a layer is part of the word; an id of an expanded layer holds `__` too, so the longest one counts.
  for (let at = word.lastIndexOf("__"); at > 0; at = word.lastIndexOf("__", at - 1)) {
    const key = word.slice(0, at);
    if (layers.has(key)) return { key, own: false };
  }
  return undefined;
}

function styleText(rules: readonly StyleRule[], layers: ReadonlyMap<string, LayerRef>, inSubtree: ReadonlySet<string>): string {
  const out: string[] = [];
  let media: string | null = null;
  for (const rule of rules) {
    const owner = ownerOf(rule.selector, layers);
    if (!owner || !inSubtree.has(owner.key)) continue;
    if (rule.media !== media) {
      if (media !== null) out.push("}");
      if (rule.media !== null) out.push(`${rule.media} {`);
      media = rule.media;
    }
    const pad = media === null ? "" : "  ";
    if (!owner.own || media !== null) out.push(`${pad}/* read only */`);
    out.push(`${pad}${rule.selector} {`, ...counted(rule).map((item) => `${pad}  ${item.property}: ${withoutData(item.value)};`), `${pad}}`);
  }
  if (media !== null) out.push("}");
  return out.join("\n");
}

function findFrame(nodes: readonly MarkupNode[], key: string): MarkupElement | undefined {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    const found = classesOf(node).includes(`lh-id-${key}`) ? node : findFrame(node.children, key);
    if (found) return found;
  }
  return undefined;
}

export function codeOfFrame(document: Document, frameId: string): { ok: true; code: FrameCode } | { ok: false; reason: CodeRefusal } {
  const page = document.manifest.pages.find((item) => item.nodes.some((node) => node.id.value === frameId));
  const frame = page?.nodes.find((node) => node.id.value === frameId);
  if (!page || !frame) return { ok: false, reason: "no_frame" };
  if (frame.kind !== "frame") return { ok: false, reason: "not_a_frame" };
  // What is private never leaves the project by default, and it does not stand in the text either.
  const shown = withoutPrivateLayers(document).document;
  const publicPage = shown.manifest.pages.find((item) => item.id.value === page.id.value)!;
  if (!publicPage.nodes.some((node) => node.id.value === frameId)) return { ok: false, reason: "private" };
  const one: Document = { ...shown, manifest: { ...shown.manifest, pages: [publicPage] } };
  const parts = htmlParts(one, CODE_OPTIONS);
  const { layers, seen } = layerRefs(expandInstances(one));
  const element = findFrame(parseMarkup(parts.bodies[0] ?? "", true).nodes, cssClassName(frame).slice(3));
  if (!element) return { ok: false, reason: "no_code" };
  const root = folded([element])[0] as MarkupElement;

  const inSubtree = new Set<string>();
  const collect = (node: MarkupElement): void => {
    const key = layerKeyOf(node, layers);
    if (key !== undefined) inSubtree.add(key);
    for (const child of node.children as Printed[]) if (child.kind === "element") collect(child);
  };
  collect(root);
  const lines: string[] = [];
  print(root, layers, 0, lines);
  const html = lines.join("\n");
  const css = styleText(parseStyles(`${parts.nodeCss}\n${parts.responsiveCss}`, true).rules, layers, inSubtree);
  const size = new TextEncoder();
  if (size.encode(html).length > MAX_CODE_BYTES || size.encode(css).length > MAX_CODE_BYTES) return { ok: false, reason: "too_large" };
  for (const [key] of layers) if (!inSubtree.has(key)) layers.delete(key);
  return { ok: true, code: { frameId, pageId: page.id.value, html, css, layers, seen } };
}
