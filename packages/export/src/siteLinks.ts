// Site links in the exports (`links.site.1`): one resolver from a target and the pages being written
// to the address of the page and the anchor of a layer. The HTML, Tailwind and React exporters all read
// links here, so a link to a page or a place means the same in every package.
import { documentInUse, parseLinkTarget, widthSets } from "@layouthero/core";
import type { Document, Node, Page } from "@layouthero/core";
import { planElements, tagOf } from "./elements";
import { expandInstances } from "./expandInstances";
import { fromPageOrigin } from "./pageOrigin";
import { exportPages } from "./pages";
import { slugOf } from "@layouthero/core";

/** The hidden phrase of a link that opens in a new tab, in the languages the export knows. */
const NEW_TAB_NOTES: Record<string, string> = {
  en: " (opens in a new tab)",
  pl: " (otwiera się w nowej karcie)",
  de: " (öffnet in einem neuen Tab)",
  fr: " (s'ouvre dans un nouvel onglet)",
  es: " (se abre en una pestaña nueva)",
  cs: " (otevře se v nové kartě)",
};

/** The hidden phrase for a page language; an unknown language gets English with `lang="en"`. */
export function newTabNote(language: string): { text: string; lang?: "en" } {
  const base = language.toLowerCase().split(/[-_]/)[0] ?? "";
  const text = NEW_TAB_NOTES[base];
  if (text !== undefined) return { text };
  return { text: NEW_TAB_NOTES.en!, lang: "en" };
}

/** Why a target has no address in this export. */
export type SiteLinkReason = "invalid" | "page-not-written" | "node-missing" | "node-hidden" | "node-private" | "node-in-instance";

/** What a target becomes in the export: an href, and for a layer its anchor, or the reason there is none. */
export type SiteLinkResult =
  | { ok: true; kind: "address" | "page" | "node"; href: string; anchorOf?: string; nodeId?: string; pageId?: string }
  | { ok: false; reason: SiteLinkReason; privateTarget?: true };

export interface SiteLinkPage {
  id: string;
  slug: string;
  lang: string;
}

interface NodeInfo {
  pageId: string;
  visible: boolean;
  hiddenByAncestor: boolean;
  isPrivate: boolean;
  insideInstance: boolean;
  anchor?: string;
}

export interface SiteLinks {
  pages: readonly SiteLinkPage[];
  /** The pages written, by id. */
  page(id: string): SiteLinkPage | undefined;
  /** Where `target` goes from the page `fromPageId`: its href, the anchor of a layer, or why there is none. */
  resolve(target: string, fromPageId: string): SiteLinkResult;
  /** The anchor of an addressable layer, written on it only when something links to it. */
  anchorFor(nodeId: string): string | undefined;
  /** The anchor to write as `id` on a layer that something in this export links to. */
  targetAnchor(nodeId: string): string | undefined;
  /**
   * What a target that resolves can be called: the page's name, the layer's name, or the address without its
   * scheme. For a link on a layer that is artwork only, whose own name says nothing about where it leads.
   */
  nameOf(target: string): string;
  /** Whether the layer exists but its name is private; nothing of it may be named. */
  isPrivate(nodeId: string): boolean;
}

const escapeFilterId = (id: string): string => String(id ?? "").replace(/[^A-Za-z0-9-]/g, (char) => `_${char.charCodeAt(0).toString(16)}`);
const escapeNetId = (id: string): string => String(id ?? "").replace(/[^a-zA-Z0-9_-]/g, "-");

/** Every id of a page file that is not a link anchor: the page wrapper, the app root, filters and SVG definitions. */
function reservedIds(document: Document, page: Page): Set<string> {
  const out = new Set<string>(["root", document.manifest.document_id.value]);
  for (const node of page.nodes) {
    const id = node.id?.value;
    if (!id) continue;
    out.add(`lh-fx-${escapeFilterId(id)}`);
    const prefix = `lh-net-${escapeNetId(id)}`;
    out.add(prefix);
    for (const suffix of ["-clip", "-out", "-own"]) out.add(`${prefix}${suffix}`);
    for (let index = 0; index < 32; index += 1) {
      out.add(`${prefix}-clip-${index}`);
      out.add(`${prefix}-out-${index}`);
    }
    for (const fill of node.surface?.fills ?? []) out.add(`${prefix}-fill-${escapeNetId((fill as { id?: string }).id ?? "")}`);
    for (const stroke of node.surface?.strokes ?? []) out.add(`${prefix}-stroke-${escapeNetId((stroke as { id?: string }).id ?? "")}`);
  }
  return out;
}

/** Reading order of the file: roots as ordered, then each layer's children in turn. */
function readingOrder(page: Page): Node[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const out: Node[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const node = byId.get(id);
    if (!node) return;
    out.push(node);
    for (const child of node.children) visit(child.value);
  };
  for (const root of page.ordered_root_ids) visit(root.value);
  return out;
}

/**
 * The links of one document as the exporters write them: pages by slug, anchors by layer name, and the
 * reasons a target is not part of the export. `source` must hold every page being written.
 */
export function buildSiteLinks(
  source: Document,
  written?: readonly SiteLinkPage[],
): SiteLinks {
  const pages: SiteLinkPage[] = written
    ? written.map((page) => ({ id: page.id, slug: page.slug, lang: page.lang }))
    : exportPages(source).map((page) => ({ id: page.document.manifest.pages[0]!.id.value, slug: page.slug, lang: page.lang }));
  const expanded = expandInstances(source);
  const planned = planElements(fromPageOrigin(expanded.document), expanded.templateLayers).document;
  const privateLayers = expanded.privateLayers;
  const templateLayers = expanded.templateLayers;
  const pageById = new Map(pages.map((page) => [page.id, page]));
  const documentById = new Map(planned.manifest.pages.map((page) => [page.id.value, page]));
  const componentLayers = new Set(source.components.flatMap((component) => component.nodes.map((node) => node.id.value)));
  const nodes = new Map<string, NodeInfo>();
  const anchors = new Map<string, string>();

  for (const page of pages) {
    const sourcePage = documentById.get(page.id);
    if (!sourcePage) continue;
    const byId = new Map(sourcePage.nodes.map((node) => [node.id.value, node]));
    const taken = reservedIds(planned, sourcePage);
    const order = readingOrder(sourcePage);
    const shownMemo = new Map<string, boolean>();
    const shown = (node: Node, seen = new Set<string>()): boolean => {
      const cached = shownMemo.get(node.id.value);
      if (cached !== undefined) return cached;
      if (seen.has(node.id.value)) return false;
      seen.add(node.id.value);
      const parent = node.parent_id ? byId.get(node.parent_id.value) : undefined;
      const visible = node.visible && (parent ? shown(parent, seen) : true);
      shownMemo.set(node.id.value, visible);
      return visible;
    };
    order.forEach((node, index) => {
      const id = node.id.value;
      const mapped = templateLayers.get(id);
      const insideInstance = mapped !== undefined && mapped.value !== id;
      const isPrivate = privateLayers.has(id);
      const visible = shown(node);
      const info: NodeInfo = {
        pageId: page.id,
        visible: node.visible,
        hiddenByAncestor: node.visible && !visible,
        isPrivate,
        insideInstance,
        anchor: undefined,
      };
      nodes.set(id, info);
      if (!visible || isPrivate || insideInstance) return;
      const base = slugOf(node.name) || `section-${index + 1}`;
      let anchor = base;
      for (let n = 2; taken.has(anchor); n += 1) anchor = `${base}-${n}`;
      taken.add(anchor);
      anchors.set(id, anchor);
      info.anchor = anchor;
    });
  }

  const resolve = (target: string, fromPageId: string): SiteLinkResult => {
    const parsed = parseLinkTarget(target);
    if (!parsed.ok) return { ok: false, reason: "invalid" };
    if (parsed.kind === "address") return { ok: true, kind: "address", href: parsed.value };
    if (parsed.kind === "page") {
      const page = pageById.get(parsed.id);
      return page
        ? { ok: true, kind: "page", href: `${page.slug}.html`, pageId: page.id }
        : { ok: false, reason: "page-not-written" };
    }
    const info = nodes.get(parsed.id);
    if (!info) return componentLayers.has(parsed.id) ? { ok: false, reason: "node-in-instance" } : { ok: false, reason: "node-missing" };
    if (info.insideInstance) return { ok: false, reason: "node-in-instance" };
    if (info.isPrivate) return { ok: false, reason: "node-private", privateTarget: true };
    if (!info.visible || info.hiddenByAncestor || info.anchor === undefined) return { ok: false, reason: "node-hidden" };
    const page = pageById.get(info.pageId);
    if (!page) return { ok: false, reason: "page-not-written" };
    const anchor = info.anchor;
    return {
      ok: true,
      kind: "node",
      href: info.pageId === fromPageId ? `#${anchor}` : `${page.slug}.html#${anchor}`,
      anchorOf: anchor,
      nodeId: parsed.id,
      pageId: info.pageId,
    };
  };

  // The layers that something written in the export links to: only those take an `id`.
  const targeted = new Set<string>();
  const isControl = (node: Node): boolean => ["a", "button"].includes(tagOf(node));
  const collect = (page: Page): void => {
    const pageId = page.id.value;
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const seen = new Set<string>();
    const visit = (id: string, insideControl: boolean): void => {
      if (seen.has(id)) return;
      seen.add(id);
      const node = byId.get(id);
      if (!node) return;
      const layerResult = node.link?.to !== undefined ? resolve(node.link.to, pageId) : undefined;
      const layerEmitted = layerResult?.ok === true && !insideControl;
      if (layerEmitted && layerResult.kind === "node" && layerResult.nodeId !== undefined) targeted.add(layerResult.nodeId);
      const selfControl = layerEmitted || isControl(node);
      if (!insideControl && !selfControl) {
        for (const run of node.text?.runs ?? []) {
          if (run.link === undefined) continue;
          const result = resolve(run.link, pageId);
          if (result.ok && result.kind === "node" && result.nodeId !== undefined) targeted.add(result.nodeId);
        }
      }
      for (const child of node.children) visit(child.value, insideControl || selfControl);
    };
    for (const root of page.ordered_root_ids) visit(root.value, false);
  };
  for (const page of pages) {
    const sourcePage = documentById.get(page.id);
    if (sourcePage) collect(sourcePage);
  }
  // `expanded` has the variants of the present widths; the files have the usual ones and those of every range.
  const ranges = widthSets(documentInUse(source)).length > 0 ? [null, ...(source.manifest.breakpoints ?? []).map((range) => range.id.value)] : [];
  for (const range of ranges) {
    const at = expandInstances(source, { range });
    for (const page of planElements(fromPageOrigin(at.document), at.templateLayers).document.manifest.pages) if (pageById.has(page.id.value)) collect(page);
  }

  const nameOf = (target: string): string => {
    const parsed = parseLinkTarget(target);
    if (!parsed.ok) return "";
    if (parsed.kind === "page") return documentById.get(parsed.id)?.name ?? "";
    if (parsed.kind === "node") {
      for (const page of documentById.values()) {
        const found = page.nodes.find((node) => node.id.value === parsed.id);
        if (found) return found.name;
      }
      return "";
    }
    return parsed.value.replace(/^[a-z][a-z0-9+.-]*:(\/\/)?/i, "").replace(/\/$/, "");
  };

  const targetedAnchors = new Map<string, string>();
  for (const id of targeted) {
    const anchor = anchors.get(id);
    if (anchor !== undefined) targetedAnchors.set(id, anchor);
  }

  return {
    pages,
    page: (id) => pageById.get(id),
    resolve,
    nameOf,
    anchorFor: (nodeId) => anchors.get(nodeId),
    targetAnchor: (nodeId) => targetedAnchors.get(nodeId),
    isPrivate: (nodeId) => nodes.get(nodeId)?.isPrivate === true,
  };
}
