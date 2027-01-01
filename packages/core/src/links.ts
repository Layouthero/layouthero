// The grammar of a link target (`links.site.1`): today's addresses, and `page:<id>` / `node:<id>`.
// One function, run by `links-site-cases.json` in both cores. Mirrors `links.rs`.
import { charLength } from "./textRuns";
import type { Component, Document, Node } from "./index";
import { canonicalCombinationKey } from "./components";
import type { Operation } from "./commands";

export const LINKS_SITE_FEATURE = "links.site.1";
export const MAX_LINK_CHARS = 2048;

export type LinkTargetKind = "address" | "page" | "node";

export type ParsedLinkTarget =
  | { ok: true; kind: "address"; value: string }
  | { ok: true; kind: "page" | "node"; value: string; id: string }
  | { ok: false; error: string };

// Without the `u` flag the case is folded in ASCII only, as in the Rust core: a long s is not the s of `https`.
const SCHEME = /^(?:https?:\/\/[^/?#]|mailto:.|tel:.)/i;
const FORBIDDEN = /[\s\p{Cc}\p{Cs}"<>\\`\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;

/** The target `text` names, or why it names nothing. */
export function parseLinkTarget(text: unknown): ParsedLinkTarget {
  if (typeof text !== "string" || text.length === 0) return { ok: false, error: "a link needs an address" };
  if (text.length > 2 * MAX_LINK_CHARS || charLength(text) > MAX_LINK_CHARS) {
    return { ok: false, error: `a link can have at most ${MAX_LINK_CHARS} characters` };
  }
  if (FORBIDDEN.test(text)) {
    return { ok: false, error: "a link cannot have spaces, controls, quotes, angle brackets or a backslash" };
  }
  for (const kind of ["page", "node"] as const) {
    const prefix = `${kind}:`;
    if (text.startsWith(prefix)) {
      const id = text.slice(prefix.length);
      return id.length > 0
        ? { ok: true, kind, value: text, id }
        : { ok: false, error: "a link to a page or a layer needs an id" };
    }
  }
  return SCHEME.test(text)
    ? { ok: true, kind: "address", value: text }
    : { ok: false, error: "a link starts with http://, https://, mailto: or tel:, page: or node:" };
}

/** A link on a layer: where it goes, and whether a new tab holds it. `new_tab` only with an address. */
export interface LayerLink {
  to: string;
  new_tab?: true;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Why `value` cannot be a layer link; null when it can. `null` and no value are fine. */
export function layerLinkError(value: unknown, context: string): string | null {
  if (value === undefined || value === null) return null;
  const at = `${context}.link`;
  if (!isRecord(value)) return `${at} must be an object`;
  const extra = Object.keys(value).find((key) => key !== "to" && key !== "new_tab");
  if (extra !== undefined) return `${at}.${extra} is not a key of a link`;
  if (value["new_tab"] !== undefined && value["new_tab"] !== true) return `${at}.new_tab is only true`;
  const parsed = parseLinkTarget(value["to"]);
  if (!parsed.ok) {
    const error = parsed.error;
    if (error === "a link needs an address") return `${at}.to is not a link target`;
    if (error === "a link to a page or a layer needs an id") return `${at}.to needs an id for a page or a layer`;
    return `${at}.to ${error.replace(/^a link /, "")}`;
  }
  if (value["new_tab"] === true && parsed.kind !== "address") return `${at}.new_tab is only for an address`;
  return null;
}

/** The record as it is stored: in one order, `new_tab` only when true; undefined when absent. */
export function normalizedLayerLink(value: LayerLink | null | undefined): LayerLink | undefined {
  if (!value) return undefined;
  const out: LayerLink = { to: value.to };
  if (value.new_tab === true) out.new_tab = true;
  return out;
}

/** A `page:` or `node:` target, by its leading word only: an address may hold those words later on. */
export function isSiteTarget(target: string): boolean {
  return target.startsWith("page:") || target.startsWith("node:");
}

const runHoldsSiteLink = (run: unknown): boolean =>
  isRecord(run) && (run["link_new_tab"] === true || (typeof run["link"] === "string" && isSiteTarget(run["link"])));

const textHoldsSiteLink = (value: unknown): boolean =>
  isRecord(value) && Array.isArray(value["runs"]) && value["runs"].some(runHoldsSiteLink);

/** A value that can hold a link: a link record (`{to}`), a text body (`{runs}`), or either. */
const valueHoldsSiteLink = (value: unknown): boolean =>
  (isRecord(value) && typeof value["to"] === "string" && isSiteTarget(value["to"])) || textHoldsSiteLink(value);

const isLinkKey = (key: string): boolean => key === "link" || key.endsWith(".link");

/** Whether a raw layer needs the feature for its own link, or a site link in its text or an override. */
export function nodeUsesSiteLink(node: Record<string, unknown>): boolean {
  if (isRecord(node["link"]) && normalizedLayerLink(node["link"] as unknown as LayerLink) !== undefined) return true;
  if (textHoldsSiteLink(node["text"])) return true;
  for (const [key, value] of Object.entries(isRecord(node["overrides"]) ? (node["overrides"] as Record<string, unknown>) : {})) {
    // Taking a link away (`<layer>.link: null`) still uses the key, so the gate is asked for it.
    if (isLinkKey(key) && value === null) return true;
    if (valueHoldsSiteLink(value)) return true;
  }
  return false;
}

/** Whether a raw component needs the feature apart from its layers. */
export function componentUsesSiteLink(component: Record<string, unknown>): boolean {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return (
    list(component["variants"]).some((variant) => isRecord(variant) && Object.values(isRecord(variant["properties"]) ? (variant["properties"] as Record<string, unknown>) : {}).some(valueHoldsSiteLink)) ||
    list(component["properties"]).some((property) => isRecord(property) && valueHoldsSiteLink(property["default"]))
  );
}


/**
 * Write every link of a layer anew with `retarget`: its own, its runs, and the link records and text
 * bodies of its overrides. Changes `node` in place. The one walk for pointing links at copies.
 */
export function retargetLinks(node: Node, retarget: (target: string) => string): void {
  if (node.link) node.link = { ...node.link, to: retarget(node.link.to) };
  for (const run of node.text?.runs ?? []) if (run.link !== undefined) run.link = retarget(run.link);
  for (const value of Object.values(node.overrides ?? {})) {
    if (!isRecord(value)) continue;
    if (typeof value["to"] === "string") value["to"] = retarget(value["to"]);
    if (!Array.isArray(value["runs"])) continue;
    for (const run of value["runs"] as unknown[]) {
      if (isRecord(run) && typeof run["link"] === "string") run["link"] = retarget(run["link"]);
    }
  }
}

// ── Taking site links away ───────────────────────────────────────────────────

/** One link on a layer: its layer link, a run link, or one inside an override value. */
export interface NodeLinkRef {
  kind: "layer" | "run" | "override";
  start?: number;
  end?: number;
  target: string;
}

/** The links inside one value: a link record (`{to}`) and/or a text body (`{runs}`). */
function valueLinks(value: unknown, kind: NodeLinkRef["kind"]): NodeLinkRef[] {
  if (!isRecord(value)) return [];
  const out: NodeLinkRef[] = [];
  if (typeof value["to"] === "string") out.push({ kind, target: value["to"] });
  if (Array.isArray(value["runs"])) {
    for (const run of value["runs"] as unknown[]) {
      if (isRecord(run) && typeof run["link"] === "string") {
        out.push({
          kind,
          start: typeof run["start"] === "number" ? run["start"] : undefined,
          end: typeof run["end"] === "number" ? run["end"] : undefined,
          target: run["link"],
        });
      }
    }
  }
  return out;
}

/** Every link of a layer: its own, its runs, and the link records and text bodies of its overrides. */
export function linksOfNode(node: Node): NodeLinkRef[] {
  const out: NodeLinkRef[] = [];
  if (node.link?.to) out.push({ kind: "layer", target: node.link.to });
  for (const run of node.text?.runs ?? []) {
    if (run.link !== undefined) out.push({ kind: "run", start: run.start, end: run.end, target: run.link });
  }
  for (const value of Object.values(node.overrides ?? {})) out.push(...valueLinks(value, "override"));
  return out;
}

/** Every link of a component: its layers, property defaults and variant values. */
export function linksOfComponent(component: import("./index").Component): NodeLinkRef[] {
  const out: NodeLinkRef[] = [];
  for (const node of component.nodes) out.push(...linksOfNode(node));
  for (const property of Array.isArray(component.properties) ? component.properties : []) if (property && typeof property === "object") out.push(...valueLinks(property.default, "override"));
  for (const variant of component.variants ?? []) {
    for (const value of Object.values(variant.properties ?? {})) out.push(...valueLinks(value, "override"));
  }
  return out;
}

/** The internal (`page:` / `node:`) links of components, for the question before publishing and the message. */
export function siteLinksOf(components: readonly import("./index").Component[]): NodeLinkRef[] {
  return components.flatMap((component) => linksOfComponent(component)).filter((link) => isSiteTarget(link.target));
}

const sameStyle = (a: Record<string, unknown>, b: Record<string, unknown>): boolean =>
  JSON.stringify({ ...a, start: 0, end: 0 }) === JSON.stringify({ ...b, start: 0, end: 0 });

/** A runs list with the site links `keep` refuses taken out; empty runs go and equal neighbours join. */
function stripSiteRuns(runs: readonly Record<string, unknown>[], keep: (target: string) => boolean): { runs: Record<string, unknown>[]; removed: number } {
  let removed = 0;
  const out: Record<string, unknown>[] = [];
  for (const run of runs) {
    const next: Record<string, unknown> = { ...run };
    if (typeof next["link"] === "string" && isSiteTarget(next["link"]) && !keep(next["link"])) {
      removed += 1;
      delete next["link"];
      delete next["link_new_tab"];
    }
    const styleKeys = Object.keys(next).filter((key) => key !== "start" && key !== "end");
    if (styleKeys.length === 0) continue;
    const last = out[out.length - 1];
    if (last && last["end"] === next["start"] && sameStyle(last, next)) last["end"] = next["end"];
    else out.push(next);
  }
  return { runs: out, removed };
}

/**
 * Take the site links `keep` refuses out of a layer, keeping everything else: only `link` and
 * `link_new_tab` go. A run that says nothing afterwards goes, and equal neighbours are joined.
 * Returns how many links were taken. Changes `node` in place.
 */
export function withoutSiteLinks(node: Node, keep: (target: string) => boolean): number {
  let removed = 0;
  if (node.link && isSiteTarget(node.link.to) && !keep(node.link.to)) {
    removed += 1;
    delete node.link;
  }
  if (node.text?.runs) {
    const stripped = stripSiteRuns(node.text.runs as unknown as Record<string, unknown>[], keep);
    removed += stripped.removed;
    if (stripped.runs.length === 0) delete node.text.runs;
    else node.text.runs = stripped.runs as unknown as typeof node.text.runs;
  }
  if (node.overrides) {
    for (const [key, value] of Object.entries(node.overrides)) {
      if (!isRecord(value)) continue;
      if (typeof value["to"] === "string" && isSiteTarget(value["to"]) && !keep(value["to"])) {
        removed += 1;
        delete node.overrides[key];
        continue;
      }
      if (Array.isArray(value["runs"])) {
        const stripped = stripSiteRuns(value["runs"] as Record<string, unknown>[], keep);
        removed += stripped.removed;
        if (stripped.runs.length === 0) delete value["runs"];
        else value["runs"] = stripped.runs;
      }
    }
  }
  return removed;
}

/** Take refused site links out of a whole component: its layers, property defaults and variants. */
export function withoutSiteLinksInComponent(component: import("./index").Component, keep: (target: string) => boolean): number {
  let removed = 0;
  for (const node of component.nodes) removed += withoutSiteLinks(node, keep);
  const stripValue = (value: unknown): void => {
    if (!isRecord(value)) return;
    if (typeof value["to"] === "string" && isSiteTarget(value["to"]) && !keep(value["to"])) {
      removed += 1;
      delete value["to"];
    }
    if (Array.isArray(value["runs"])) {
      const stripped = stripSiteRuns(value["runs"] as Record<string, unknown>[], keep);
      removed += stripped.removed;
      if (stripped.runs.length === 0) delete value["runs"];
      else value["runs"] = stripped.runs;
    }
  };
  for (const property of Array.isArray(component.properties) ? component.properties : []) if (property && typeof property === "object") stripValue(property.default);
  for (const variant of component.variants ?? []) {
    for (const value of Object.values(variant.properties ?? {})) stripValue(value);
  }
  return removed;
}

// ── Commands ─────────────────────────────────────────────────────────────────

type Container = { kind: "page" | "component"; nodes: readonly Node[] };

function containersOf(document: Document): Container[] {
  return [
    ...document.manifest.pages.map((page) => ({ kind: "page" as const, nodes: page.nodes })),
    ...document.components.map((component) => ({ kind: "component" as const, nodes: component.nodes })),
  ];
}

function ancestorsOf(nodes: readonly Node[], node: Node): Node[] {
  const byId = new Map(nodes.map((item) => [item.id.value, item]));
  const out: Node[] = [];
  const seen = new Set<string>();
  let parent = node.parent_id;
  while (parent && !seen.has(parent.value)) {
    seen.add(parent.value);
    const found = byId.get(parent.value);
    if (!found) break;
    out.push(found);
    parent = found.parent_id;
  }
  return out;
}

function descendantsOf(nodes: readonly Node[], node: Node): Node[] {
  const byId = new Map(nodes.map((item) => [item.id.value, item]));
  const out: Node[] = [];
  const seen = new Set<string>();
  const walk = (ids: readonly { value: string }[]) => {
    for (const id of ids) {
      if (seen.has(id.value)) continue;
      seen.add(id.value);
      const found = byId.get(id.value);
      if (!found) continue;
      out.push(found);
      walk(found.children);
    }
  };
  walk(node.children);
  return out;
}

function isLinkOrButton(node: Node): boolean {
  return node.element?.tag === "a" || node.element?.tag === "button" || node.semantic_role === "link" || node.semantic_role === "button";
}

function hasRunLink(node: Node): boolean {
  return (node.text?.runs ?? []).some((run) => run.link !== undefined);
}

/** The site targets the runs of `node` already point at. */
function heldRunTargets(node: Node | undefined): Set<string> {
  return new Set((node?.text?.runs ?? []).flatMap((run) => (run.link === undefined ? [] : [run.link])));
}

/** The runs of a written text that link somewhere the layer's text did not link to before. */
function newRuns(node: Node | undefined, runs: unknown): { start: number; end: number; link: string }[] {
  if (!Array.isArray(runs)) return [];
  const held = heldRunTargets(node);
  return runs.filter((run): run is { start: number; end: number; link: string } => isRecord(run) && typeof run["link"] === "string" && !held.has(run["link"]));
}

const sameLink = (a: LayerLink | null | undefined, b: LayerLink | null | undefined): boolean => {
  const left = normalizedLayerLink(a);
  const right = normalizedLayerLink(b);
  return left?.to === right?.to && left?.new_tab === right?.new_tab;
};

/** Why a new run link must not run where it is; null when it may. Missing targets are judged by `batchLinkIssue`. */
function runLinkIssue(document: Document, container: Container | undefined, node: Node, runs: readonly { start: number; end: number; link?: string }[], allowNested = false): string | null {
  for (const run of runs) {
    if (run.link === undefined) continue;
    if (!parseLinkTarget(run.link).ok) return `run link on node ${node.id.value} is not a link target`;
    if (normalizedLayerLink(node.link) !== undefined) {
      return `run link on node ${node.id.value} is inside its own link`;
    }
    if (container && !allowNested) {
      for (const other of ancestorsOf(container.nodes, node)) {
        if (normalizedLayerLink(other.link) !== undefined) {
          return `run link on node ${node.id.value} is inside linked layer ${other.id.value}`;
        }
        if (isLinkOrButton(other)) {
          return `run link on node ${node.id.value} is inside layer ${other.id.value}, which is written as a link or a button`;
        }
        if (other.kind === "instance" && other.component_ref) {
          const component = document.components.find((item) => item.id.value === other.component_ref!.value);
          if (component && component.nodes.some((item) => normalizedLayerLink(item.link) !== undefined || isLinkOrButton(item))) {
            return `run link on node ${node.id.value} is inside instance ${other.id.value}, whose component holds a link or a button`;
          }
        }
      }
    }
  }
  return null;
}

/** Why the targets written in an override or a variant value are not targets at all; null when they are. */
function valueGrammarIssue(context: string, value: unknown): string | null {
  return valueLinks(value, "override").some((link) => !parseLinkTarget(link.target).ok) ? `${context} is not a link target` : null;
}

function componentHoldsLink(component: Component): boolean {
  return component.nodes.some((item) => normalizedLayerLink(item.link) !== undefined || isLinkOrButton(item) || hasRunLink(item));
}

function componentHoldsLinkInside(component: Component): boolean {
  // A linked text is inside its component also when it is the root: the link would go around its letters.
  return component.nodes.some(
    (item) => hasRunLink(item) || (item.id.value !== component.root_node_id.value && (normalizedLayerLink(item.link) !== undefined || isLinkOrButton(item))),
  );
}

/**
 * Why a command that writes a link must not run where it writes it; null when it may. Only a link that is
 * new or changed is judged, so a layer beside one that a move nested can still be edited. Whether the
 * targets are there is judged over the whole batch by `batchLinkIssue`.
 */
export function linkOperationIssue(document: Document, operation: Operation): string | null {
  const check = (node: Node, link: unknown, container: Container | undefined): string | null => {
    if (!node?.id) return null;
    const shape = layerLinkError(link, `node ${node.id.value}`);
    if (shape) return shape;
    if (link === undefined || link === null) return null;
    const tag = node.element?.tag ?? (node.semantic_role === "link" ? "a" : node.semantic_role === "button" ? "button" : node.semantic_role === "heading" ? "h2" : undefined);
    if (tag === "ul" || tag === "ol") return `link on node ${node.id.value} is a ${tag}, which cannot hold a link`;
    // A link on an instance itself is allowed when only the root of its component is a link or a button.
    // A copy keeps the link of its original, also when the component gained one since: `nestedLinks` lists it.
    if (container && node.kind === "instance" && node.component_ref) {
      const component = document.components.find((item) => item.id.value === node.component_ref!.value);
      if (component && componentHoldsLinkInside(component)) {
        return `link on instance ${node.id.value} goes around a link or a button inside its component`;
      }
    }
    if (container) {
      for (const other of [...ancestorsOf(container.nodes, node), ...descendantsOf(container.nodes, node)]) {
        if (other.id.value === node.id.value) continue;
        if (normalizedLayerLink(other.link) !== undefined) {
          return `link on node ${node.id.value} goes around or inside linked layer ${other.id.value}`;
        }
        if (isLinkOrButton(other)) {
          return `link on node ${node.id.value} goes around or inside layer ${other.id.value}, which is written as a link or a button`;
        }
        // The export would write the inner link as plain text, without a word: it is refused like a linked layer.
        if (hasRunLink(other)) {
          return `link on node ${node.id.value} goes around linked text in layer ${other.id.value}`;
        }
        if (other.kind === "instance" && other.component_ref) {
          const component = document.components.find((item) => item.id.value === other.component_ref!.value);
          if (component && componentHoldsLink(component)) {
            return `link on node ${node.id.value} goes around or inside instance ${other.id.value}, whose component holds a link or a button`;
          }
        }
      }
    }
    if (hasRunLink(node)) return `link on node ${node.id.value} holds a text with a run link`;
    return null;
  };
  /** An edit of a layer that is there: `before` as it is, `next` as the command leaves it. */
  const edit = (before: Node, next: Node, patch: { link?: LayerLink | null; text?: unknown }, container: Container): string | null => {
    if (patch.link !== undefined) {
      const shape = layerLinkError(patch.link, `node ${next.id.value}`);
      if (shape) return shape;
      if (!sameLink(before.link, patch.link)) {
        const issue = check(next, patch.link, container);
        if (issue) return issue;
      }
    }
    return patch.text ? runLinkIssue(document, container, next, newRuns(before, next.text?.runs)) : null;
  };
  const patched = (node: Node, patch: { link?: LayerLink | null; text?: Node["text"] | null }): Node => ({
    ...node,
    ...(patch.link !== undefined ? { link: patch.link ?? undefined } : {}),
    ...(patch.text ? { text: patch.text } : {}),
  });
  switch (operation.kind) {
    case "CreateNode": {
      // Nesting under an already linked layer comes from moving and from paste, and is listed
      // by `nestedLinks` rather than refused here; what is refused is a layer that links and
      // holds run links itself.
      const shape = layerLinkError(operation.node.link, `node ${operation.node.id.value}`);
      if (shape) return shape;
      if (operation.node.link !== undefined && operation.node.link !== null) {
        const issue = check(operation.node, operation.node.link, undefined);
        if (issue) return issue;
      }
      return runLinkIssue(document, undefined, operation.node, operation.node.text?.runs ?? [], true);
    }
    case "UpdateNode": {
      const container = containersOf(document).find((c) => c.nodes.some((item) => item.id.value === operation.id.value));
      const node = container?.nodes.find((item) => item.id.value === operation.id.value);
      return container && node ? edit(node, patched(node, operation.patch), operation.patch, container) : null;
    }
    case "CreateComponent": {
      const container: Container = { kind: "component", nodes: operation.component.nodes };
      return firstIssue(
        operation.component.nodes,
        (node) => check(node, node.link, container) ?? runLinkIssue(document, container, node, node.text?.runs ?? []),
      );
    }
    case "UpdateComponent": {
      const before = document.components.find((component) => component.id.value === operation.id.value);
      for (const item of operation.patch.node_patches ?? []) {
        const node = before?.nodes.find((entry) => entry.id.value === item.id.value);
        if (!node) continue;
        const issue = edit(node, patched(node, item.patch), item.patch, { kind: "component", nodes: before!.nodes });
        if (issue) return issue;
      }
      const list: Container = { kind: "component", nodes: operation.patch.nodes ?? [] };
      const held = new Map((before?.nodes ?? []).map((node) => [node.id.value, node]));
      const issue = firstIssue(operation.patch.nodes, (node) => {
        if (!node?.id) return null;
        const old = held.get(node.id.value);
        const shape = layerLinkError(node.link, `node ${node.id.value}`);
        if (shape) return shape;
        return (
          (sameLink(old?.link, node.link) ? null : check(node, node.link, list)) ??
          runLinkIssue(document, list, node, newRuns(old, node.text?.runs))
        );
      });
      if (issue) return issue;
      for (const variant of operation.patch.variants ?? []) {
        for (const value of Object.values(variant.properties ?? {})) {
          const found = valueGrammarIssue(`variant property of component ${operation.id.value}`, value);
          if (found) return found;
        }
      }
      return null;
    }
    case "FormatText": {
      if (operation.format.link === undefined || operation.format.link === null) return null;
      const container = containersOf(document).find((c) => c.nodes.some((item) => item.id.value === operation.id.value));
      const node = container?.nodes.find((item) => item.id.value === operation.id.value);
      return node ? runLinkIssue(document, container, node, newRuns(node, [{ start: operation.start, end: operation.end, link: operation.format.link }])) : null;
    }
    case "SetTextRuns": {
      const container = containersOf(document).find((c) => c.nodes.some((item) => item.id.value === operation.id.value));
      const node = container?.nodes.find((item) => item.id.value === operation.id.value);
      return node ? runLinkIssue(document, container, node, newRuns(node, operation.runs)) : null;
    }
    case "SetOverride": {
      if (operation.key === "link" || operation.key.endsWith(".link")) {
        const shape = layerLinkError(operation.value, `node ${operation.key}`);
        if (shape) return shape;
      }
      return valueGrammarIssue(`override ${operation.key}`, operation.value);
    }
    default:
      return null;
  }
}

function firstIssue<T>(items: readonly T[] | undefined, issue: (item: T) => string | null): string | null {
  for (const item of items ?? []) {
    const found = issue(item);
    if (found) return found;
  }
  return null;
}

export interface NestedLink {
  outer: string;
  inner: string;
  start?: number;
  end?: number;
}

/**
 * Pairs of a linked layer (or a layer written as a link or a button) around a layer inside it
 * that holds a link or is written as a link or a button. Commands refuse to create these directly,
 * but moving, grouping and paste can. For a run link the inner range is given. An instance counts as
 * holding what its component holds; one that has a link around those inside it is both of the pair.
 */
export function nestedLinks(document: Document): NestedLink[] {
  const out: NestedLink[] = [];
  const holding = new Set(document.components.filter(componentHoldsLink).map((component) => component.id.value));
  const holdingInside = new Set(document.components.filter(componentHoldsLinkInside).map((component) => component.id.value));
  for (const { nodes } of containersOf(document)) {
    const byId = new Map(nodes.map((node) => [node.id.value, node]));
    for (const outer of nodes) {
      const linked = normalizedLayerLink(outer.link) !== undefined;
      if (!linked && !isLinkOrButton(outer)) continue;
      const pair = (inner: Node, range = {}): void => void out.push({ outer: outer.id.value, inner: inner.id.value, ...range });
      if (linked && outer.component_ref && holdingInside.has(outer.component_ref.value)) pair(outer);
      const seen = new Set([outer.id.value]);
      const stack = [...outer.children].reverse();
      while (stack.length > 0) {
        const inner = byId.get(stack.pop()!.value);
        if (!inner || seen.has(inner.id.value)) continue;
        seen.add(inner.id.value);
        if (normalizedLayerLink(inner.link) !== undefined || isLinkOrButton(inner) || (inner.component_ref && holding.has(inner.component_ref.value))) pair(inner);
        for (const run of inner.text?.runs ?? []) if (run.link !== undefined) pair(inner, { start: run.start, end: run.end });
        stack.push(...[...inner.children].reverse());
      }
    }
  }
  return out;
}

// ── Every link, and where it is ──────────────────────────────────────────────

/** Where a link is. A layer's own link has only `node_id` (and `key` in an override, `start`/`end` in a text). */
export interface LinkPlace {
  node_id?: string;
  /** With `property` or `variant`: a property default or a variant value of this component. */
  component_id?: string;
  property?: string;
  variant?: Record<string, string>;
  /** The override key, on an instance or in a variant. */
  key?: string;
  start?: number;
  end?: number;
  target: string;
}

interface FoundLink {
  slot: "layer" | "run" | "override" | "default" | "variant";
  /** A layer of a component, which may not link to a layer. */
  inComponent: boolean;
  place: LinkPlace;
}

function allNodes(document: Document): Node[] {
  return [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)];
}

/** Every link of the document: layers, their overrides, property defaults and variants. */
function allLinks(document: Document): FoundLink[] {
  const out: FoundLink[] = [];
  const ofNode = (node: Node, inComponent: boolean): void => {
    const node_id = node.id.value;
    if (node.link?.to) out.push({ slot: "layer", inComponent, place: { node_id, target: node.link.to } });
    for (const run of node.text?.runs ?? []) {
      if (run.link !== undefined) out.push({ slot: "run", inComponent, place: { node_id, start: run.start, end: run.end, target: run.link } });
    }
    for (const [key, value] of Object.entries(node.overrides ?? {})) {
      for (const { start, end, target } of valueLinks(value, "override")) {
        out.push({ slot: "override", inComponent, place: { node_id, key, ...(start !== undefined ? { start, end } : {}), target } });
      }
    }
  };
  for (const page of document.manifest.pages) for (const node of page.nodes) ofNode(node, false);
  for (const component of document.components) {
    const component_id = component.id.value;
    for (const node of component.nodes) ofNode(node, true);
    for (const property of Array.isArray(component.properties) ? component.properties : []) {
      if (!property || typeof property !== "object") continue;
      for (const { start, end, target } of valueLinks(property.default, "override")) {
        out.push({ slot: "default", inComponent: true, place: { component_id, property: property.name, ...(start !== undefined ? { start, end } : {}), target } });
      }
    }
    for (const variant of component.variants ?? []) {
      for (const [key, value] of Object.entries(variant.properties ?? {})) {
        for (const { start, end, target } of valueLinks(value, "override")) {
          out.push({ slot: "variant", inComponent: true, place: { component_id, variant: variant.combination, key, ...(start !== undefined ? { start, end } : {}), target } });
        }
      }
    }
  }
  return out;
}

// ── Targets, judged over a whole batch ───────────────────────────────────────

type TargetState = "no-page" | "no-layer" | "in-component" | null;

/** Why the target of `link` does not work in `document`; null when it does. */
function targetStates(document: Document): (link: FoundLink) => TargetState {
  const pages = new Set(document.manifest.pages.map((page) => page.id.value));
  const onPages = new Set(document.manifest.pages.flatMap((page) => page.nodes.map((node) => node.id.value)));
  const inComponents = new Set(document.components.flatMap((component) => component.nodes.map((node) => node.id.value)));
  return ({ place }) => {
    if (!isSiteTarget(place.target)) return null;
    const parsed = parseLinkTarget(place.target);
    if (!parsed.ok || parsed.kind === "address") return null;
    if (parsed.kind === "page") return pages.has(parsed.id) ? null : "no-page";
    if (onPages.has(parsed.id)) return null;
    return inComponents.has(parsed.id) ? "in-component" : "no-layer";
  };
}

/** The ids of the pages and layers that links of `document` name in vain. */
export function notWorkingTargets(document: Document): string[] {
  const state = targetStates(document);
  return allLinks(document).filter(state).map(({ place }) => place.target);
}

const placeKey = ({ slot, place }: FoundLink): string =>
  JSON.stringify([slot, place.node_id, place.component_id, place.property, place.variant && canonicalCombinationKey(place.variant), place.key]);

/** Whether the layer, override key or component value that holds `link` was in `document`. */
function placeExisted(document: Document): (link: FoundLink) => boolean {
  const nodes = new Map(allNodes(document).map((node) => [node.id.value, node]));
  const components = new Map(document.components.map((component) => [component.id.value, component]));
  return ({ slot, place }) => {
    if (slot === "layer" || slot === "run") return nodes.has(place.node_id!);
    if (slot === "override") return Object.hasOwn(nodes.get(place.node_id!)?.overrides ?? {}, place.key!);
    const component = components.get(place.component_id!);
    if (slot === "default") return component?.properties?.some((property) => property.name === place.property) ?? false;
    const combination = canonicalCombinationKey(place.variant!);
    return component?.variants?.some((variant) => canonicalCombinationKey(variant.combination) === combination && Object.hasOwn(variant.properties ?? {}, place.key!)) ?? false;
  };
}

function targetMessage({ slot, place }: FoundLink, state: Exclude<TargetState, null>): string {
  const context =
    slot === "layer" ? `link on node ${place.node_id}`
    : slot === "run" ? `run link on node ${place.node_id}`
    : slot === "override" ? `override ${place.key}`
    : `${slot === "default" ? "property default" : "variant property"} of component ${place.component_id}`;
  const id = place.target.slice(place.target.indexOf(":") + 1);
  if (state === "no-page") return `${context} points to page ${id}, which is not there`;
  return `${context} points to layer ${id}, which ${state === "no-layer" ? "is not there" : "lies in a component"}`;
}

/**
 * Why a batch must not leave the document as `after`; null when it may. A target that does not work is refused
 * only when the batch brought it: a place that had it keeps it, and a new place (a pasted or copied layer, a
 * new override) may take a target that `before` already held broken.
 */
export function batchLinkIssue(before: Document, after: Document): { message: string; place: LinkPlace } | null {
  const stateAfter = targetStates(after);
  const broken = allLinks(after).flatMap((link) => {
    const state = stateAfter(link);
    return state ? [{ link, state }] : [];
  });
  if (broken.length === 0) return null;
  const stateBefore = targetStates(before);
  const held = new Map<string, Set<string>>();
  const heldBroken = new Set<string>();
  for (const link of allLinks(before)) {
    const key = placeKey(link);
    held.set(key, (held.get(key) ?? new Set()).add(link.place.target));
    if (stateBefore(link)) heldBroken.add(link.place.target);
  }
  const existed = placeExisted(before);
  const refused = broken.find(({ link }) =>
    !held.get(placeKey(link))?.has(link.place.target) && !(heldBroken.has(link.place.target) && !existed(link)));
  return refused ? { message: targetMessage(refused.link, refused.state), place: refused.link.place } : null;
}

// ── Broken targets ───────────────────────────────────────────────────────────

export interface BrokenLink extends LinkPlace {
  missing: "page" | "layer";
}

export type LinkTo = LinkPlace;

/** The links of `document` whose page or layer is not there. Deleting a target leaves them; undo heals. */
export function brokenLinks(document: Document): BrokenLink[] {
  const pages = new Set(document.manifest.pages.map((page) => page.id.value));
  const layers = new Set(allNodes(document).map((node) => node.id.value));
  return allLinks(document).flatMap(({ place }) => {
    const parsed = parseLinkTarget(place.target);
    if (!parsed.ok || parsed.kind === "address") return [];
    const there = parsed.kind === "page" ? pages.has(parsed.id) : layers.has(parsed.id);
    return there ? [] : [{ ...place, missing: parsed.kind === "page" ? ("page" as const) : ("layer" as const) }];
  });
}

export interface LinkProblem extends Omit<LinkPlace, "target"> {
  kind: "broken" | "nested";
  target?: string;
  missing?: "page" | "layer";
  outer?: string;
  /** The operation that takes the link away. None where there is no link to take, or no command writes it. */
  fix?: Operation;
}

function clearRunLink(node: Node, start: number, end: number): Operation {
  return { kind: "SetTextRuns", id: { value: node.id.value }, runs: withoutRunLink(node.text?.runs ?? [], start, end) };
}

/** `runs` without the link of the run at `start`..`end`; a run that says nothing afterwards goes. */
function withoutRunLink<T extends { start: number; end: number }>(runs: readonly T[], start: number, end: number): T[] {
  return runs.flatMap((run) => {
    if (run.start !== start || run.end !== end) return [run];
    const { link: _link, link_new_tab: _newTab, ...rest } = run as T & { link?: unknown; link_new_tab?: unknown };
    return Object.keys(rest).some((key) => key !== "start" && key !== "end") ? [rest as unknown as T] : [];
  });
}

/** An override or variant value without the one link at `place`: null when the value was only the link. */
function withoutValueLink(value: unknown, place: LinkPlace): unknown {
  if (!isRecord(value) || place.start === undefined) return null;
  const { runs, ...rest } = value as { runs?: { start: number; end: number }[] };
  const kept = withoutRunLink(runs ?? [], place.start, place.end!);
  return kept.length > 0 ? { ...rest, runs: kept } : rest;
}

function fixOf(document: Document, { slot, place }: FoundLink): Operation | undefined {
  if (slot === "default") return undefined;
  if (slot === "variant") {
    const component = document.components.find((item) => item.id.value === place.component_id);
    if (!component?.variants) return undefined;
    const combination = canonicalCombinationKey(place.variant!);
    const variants = component.variants.map((variant) =>
      canonicalCombinationKey(variant.combination) === combination
        ? { ...variant, properties: { ...variant.properties, [place.key!]: withoutValueLink(variant.properties[place.key!], place) } }
        : variant);
    return { kind: "UpdateComponent", id: { value: component.id.value }, patch: { variants } };
  }
  const node = allNodes(document).find((item) => item.id.value === place.node_id);
  if (!node) return undefined;
  if (slot === "layer") return { kind: "UpdateNode", id: { value: node.id.value }, patch: { link: null } };
  if (slot === "run") return clearRunLink(node, place.start!, place.end!);
  return { kind: "SetOverride", instance_id: { value: node.id.value }, key: place.key!, value: withoutValueLink(node.overrides[place.key!], place) };
}

/** Broken and nested links, each with a fix that takes only that link away. */
export function linkProblems(document: Document): LinkProblem[] {
  const out: LinkProblem[] = [];
  const found = allLinks(document);
  const broken = new Map(brokenLinks(document).map((link) => [JSON.stringify([link.node_id, link.component_id, link.property, link.variant, link.key, link.start]), link.missing]));
  for (const link of found) {
    const { place } = link;
    const missing = broken.get(JSON.stringify([place.node_id, place.component_id, place.property, place.variant, place.key, place.start]));
    if (!missing) continue;
    const fix = fixOf(document, link);
    out.push({ kind: "broken", ...place, missing, ...(fix ? { fix } : {}) });
  }
  for (const pair of nestedLinks(document)) {
    const nodes = allNodes(document);
    const node = nodes.find((item) => item.id.value === pair.inner);
    if (!node) continue;
    const linked = [node, nodes.find((item) => item.id.value === pair.outer)].find((item) => normalizedLayerLink(item?.link) !== undefined);
    const fix: Operation | undefined = pair.start !== undefined
      ? clearRunLink(node, pair.start, pair.end!)
      : linked && { kind: "UpdateNode", id: { value: linked.id.value }, patch: { link: null } };
    out.push({
      kind: "nested",
      node_id: pair.inner,
      ...(pair.start !== undefined ? { start: pair.start, end: pair.end } : {}),
      outer: pair.outer,
      ...(fix ? { fix } : {}),
    });
  }
  return out;
}

/** The links that point at one of the pages or layers `ids` names. */
export function linksTo(document: Document, ids: readonly string[]): LinkTo[] {
  const wanted = new Set(ids);
  return allLinks(document).flatMap(({ place }) => {
    const parsed = parseLinkTarget(place.target);
    return parsed.ok && parsed.kind !== "address" && wanted.has(parsed.id) ? [place] : [];
  });
}
