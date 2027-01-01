// Prototype preview: hotspots from the document's prototype links (layer -> frame). Pure functions,
// no DOM, no React. The brief transitions in playNavigation.ts stay the fallback for frames that
// have no hotspot.
import {
  prototypeDiagnostics,
  variantChangeProblem,
  withBoundValues,
  type Document,
  type Node,
  type Page,
  type PrototypeAction,
  type PrototypeDiagnosticCode,
  type PrototypeOverlay,
  type PrototypeTransition,
  type PrototypeTrigger,
  type PrototypeVariantChange,
  type VariantChangeProblem,
} from "@layouthero/core";
import type { PlayVariants } from "./playNavigation.ts";

/** Rectangle in CSS px, relative to the frame's top-left corner. */
export interface HotspotRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees about the centre of the box; absent when upright. */
  rotation?: number;
}

export interface PlayHotspot {
  linkId: string;
  nodeId: string;
  nodeName: string;
  trigger: PrototypeTrigger;
  delayMs: number | null;
  action: "navigate" | PrototypeAction;
  /** Set for `open_overlay`. */
  overlay: PrototypeOverlay | null;
  targetFrameId: string;
  /** Name of the target frame; null when it no longer exists. */
  targetName: string | null;
  /** Set for `set_variant`. */
  /** `instanceName` is null when the instance is no longer on the page. */
  variant: { instanceId: string; instanceName: string | null; values: PrototypeVariantChange["values"] } | null;
  /** Why a `set_variant` link cannot be applied. */
  problem: VariantChangeProblem | null;
  transition: PrototypeTransition | null;
  /** The link cannot be followed (missing target or unusable variant change): shown, but inactive. */
  blocked: boolean;
  /** Where to draw the hotspot; null when the layer has no box (hidden, or not measured). */
  rect: HotspotRect | null;
}

function pageOfFrame(document: Document, frameId: string): Page | null {
  return document.manifest.pages.find((page) => page.nodes.some((node) => node.id.value === frameId)) ?? null;
}

/** True when `node` is `frame` or sits anywhere below it. */
export function isInsideFrame(page: Page, node: Node, frameId: string): boolean {
  const byId = new Map(page.nodes.map((entry) => [entry.id.value, entry]));
  let cursor: Node | undefined = node;
  for (let depth = 0; cursor && depth < 1000; depth += 1) {
    if (cursor.id.value === frameId) return true;
    cursor = cursor.parent_id ? byId.get(cursor.parent_id.value) : undefined;
  }
  return false;
}

/** Hotspots whose source layer is shown by `frameId`, in stored order. `rects` positions them over the rendered frame. */
export function hotspotsForFrame(
  stored: Document,
  frameId: string,
  rects: Readonly<Record<string, HotspotRect>> = {},
  variants: PlayVariants = {},
): PlayHotspot[] {
  const document = withBoundValues(stored);
  const page = pageOfFrame(document, frameId);
  if (!page?.prototype) return [];
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const out: PlayHotspot[] = [];
  for (const link of page.prototype.links) {
    const source = byId.get(link.source_node_id.value);
    if (!source || !isInsideFrame(page, source, frameId)) continue;
    const target = byId.get(link.target_frame_id.value);
    const change = link.variant_change;
    const instanceId = change?.instance_node_id.value ?? "";
    const problem = change ? variantChangeProblem(page, link, document.components, variants[instanceId]) : null;
    out.push({
      linkId: link.id.value,
      nodeId: source.id.value,
      nodeName: source.name,
      trigger: link.trigger,
      delayMs: link.delay_ms ?? null,
      action: link.action ?? "navigate",
      overlay: link.overlay ?? null,
      targetFrameId: link.target_frame_id.value,
      targetName: target ? target.name : null,
      variant: change
        ? { instanceId, instanceName: byId.get(instanceId)?.name ?? null, values: change.values }
        : null,
      problem,
      transition: link.transition ?? null,
      blocked: !target || problem !== null,
      rect: source.visible ? (rects[source.id.value] ?? null) : null,
    });
  }
  return out;
}

/** The stored start frame: the first page whose start frame still exists. */
export function playStartFrame(document: Document): string | null {
  for (const page of document.manifest.pages) {
    const start = page.prototype?.start_frame_id;
    if (start && page.nodes.some((node) => node.id.value === start.value && node.kind === "frame")) return start.value;
  }
  return null;
}

export function documentHasLinks(document: Document): boolean {
  return document.manifest.pages.some((page) => (page.prototype?.links.length ?? 0) > 0);
}

export function documentHasOverlayLinks(document: Document): boolean {
  return document.manifest.pages.some((page) => page.prototype?.links.some((link) => link.action === "open_overlay"));
}

export interface PlayDiagnostic {
  code: PrototypeDiagnosticCode;
  linkId: string | null;
  pageId: string;
  /** Name of the link's source layer; null when the layer is gone. Empty for a problem of no layer. */
  layer: string | null;
}

/**
 * Prototype problems of the whole project. `no_start_frame` is reported once, when no page has a
 * usable start frame; a start frame that was deleted is reported as `dangling_start_frame` instead.
 */
export function playDiagnostics(document: Document): PlayDiagnostic[] {
  const out: PlayDiagnostic[] = [];
  let hasStart = false;
  let hasFrame = false;
  let danglingStart = false;
  for (const page of document.manifest.pages) {
    if (page.nodes.some((node) => node.kind === "frame")) hasFrame = true;
    if (page.prototype?.start_frame_id) hasStart = true;
    for (const diagnostic of prototypeDiagnostics(page, document.components)) {
      if (diagnostic.code === "no_start_frame") continue;
      if (diagnostic.code === "dangling_start_frame") danglingStart = true;
      const source = page.nodes.find((node) => node.id.value === diagnostic.nodeId);
      const layer = source ? source.name : diagnostic.nodeId ? null : "";
      out.push({ code: diagnostic.code, linkId: diagnostic.linkId ?? null, pageId: page.id.value, layer });
    }
  }
  if (!hasStart && !danglingStart && hasFrame) out.unshift({ code: "no_start_frame", linkId: null, pageId: "", layer: "" });
  return out;
}

/** "state = on, size = large" */
export function variantValuesText(values: Readonly<Record<string, string>>): string {
  return Object.entries(values)
    .map(([axis, value]) => `${axis} = ${value}`)
    .join(", ");
}

/**
 * The values of the instances that lie in a frame. No other value changes its picture, so a change on an overlay
 * leaves the picture of the screen below as it is, and the other way round.
 */
export function variantsOfFrame(document: Document | null, frameId: string | null, variants: PlayVariants): PlayVariants {
  const page = document && frameId ? pageOfFrame(document, frameId) : null;
  if (!page || !frameId) return variants;
  const inside = page.nodes.filter((node) => variants[node.id.value] && isInsideFrame(page, node, frameId));
  return Object.fromEntries(inside.map((node) => [node.id.value, variants[node.id.value]!]));
}

/**
 * The document the preview draws: instances carry the session's variant values. A copy for the
 * renderer only. Values an instance's component no longer has are left out.
 */
export function applyPlayVariants(document: Document, variants: PlayVariants): Document {
  if (Object.keys(variants).length === 0) return document;
  const patch = (node: Node): Node => {
    const values = variants[node.id.value];
    if (!values || node.kind !== "instance") return node;
    const component = document.components.find((entry) => entry.id.value === node.component_ref?.value);
    const kept = Object.entries(values).filter(([name, value]) =>
      component?.variant_axes?.some((axis) => axis.name === name && axis.values.includes(value)),
    );
    return kept.length > 0 ? { ...node, variant: { ...node.variant, ...Object.fromEntries(kept) } } : node;
  };
  return {
    ...document,
    manifest: {
      ...document.manifest,
      pages: document.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.map(patch) })),
    },
  };
}
