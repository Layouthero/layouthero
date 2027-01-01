import type { Document, Node, Operation } from "@layouthero/core";
import { instantiateRustWasmHost, type RustWasmHost } from "@layouthero/renderer";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { translateNow, type MessageKey } from "../i18n/index.ts";
import { loadCanvasWasmBytes } from "./wasmArtifact.ts";
import type { CanvasBatch } from "./types.ts";

export interface OutlineEnginePlan {
  ok: boolean;
  operations?: Operation[];
  losses?: { kind: string; name: string; what: string }[];
  code?: string;
  error?: string;
}

let hostPromise: Promise<RustWasmHost> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

/** How long the outline host may idle before it is released. */
export const OUTLINE_HOST_IDLE_MS = 60_000;

/**
 * The outline and flatten exports of the engine are stateless: they read
 * only the document JSON, so they need no session, no project fonts and no
 * pictures. The canvas session does not forward them, so plans are made on
 * this host instead; it is released after a while idle and started again
 * on the next plan.
 */
function armIdleRelease(host: RustWasmHost): void {
  if (idleTimer !== null) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    hostPromise = null;
    host.dispose();
  }, OUTLINE_HOST_IDLE_MS);
}

async function engine(): Promise<RustWasmHost> {
  if (!hostPromise) {
    hostPromise = loadCanvasWasmBytes().then((bytes) => instantiateRustWasmHost(bytes));
    // A start that failed is not kept: the next command tries again.
    hostPromise.catch(() => {
      hostPromise = null;
    });
  }
  const host = await hostPromise;
  armIdleRelease(host);
  return host;
}

const visibleStroke = (node: Node): boolean =>
  (node.surface?.strokes ?? []).some((stroke) => stroke.visible !== false && stroke.thickness > 0);

export function outlineStrokeReason(nodes: readonly Node[]): MessageKey | null {
  if (nodes.length !== 1) return "outline.needOne";
  const node = nodes[0]!;
  if (node.locked) return "cmdErr.LOCKED";
  if (!visibleStroke(node) && !(node.style)) return "cmdErr.outline.noStroke";
  // A saved style may replace the strokes; the engine reads them and answers.
  const first = node.style ? undefined : node.surface?.strokes?.find((stroke) => stroke.visible !== false);
  if (first?.align === "inner") return "cmdErr.outline.innerStroke";
  if (first?.align === "outer") return "cmdErr.outline.outerStroke";
  return null;
}

export function flattenReason(nodes: readonly Node[]): MessageKey | null {
  if (nodes.length === 0) return "flatten.needLayers";
  if (nodes.some((node) => node.locked)) return "cmdErr.LOCKED";
  if (nodes.some((node) => node.visible === false)) return "cmdErr.flatten.hiddenLayer";
  // The engine never makes a path of these: the command is not offered where it would always be refused.
  if (nodes.some((node) => node.kind === "text")) return "cmdErr.flatten.textLayer";
  if (nodes.some((node) => node.kind === "image")) return "cmdErr.flatten.imageLayer";
  if (nodes.some((node) => node.kind === "instance")) return "cmdErr.flatten.instanceLayer";
  // A frame or a group has no path of its own. A boolean group has one: its parts.
  if (nodes.some((node) => (node.kind === "frame" || node.kind === "group") && !node.shape && !node.surface?.curves?.length && !node.surface?.network && !node.surface?.boolean)) {
    return "cmdErr.flatten.frameLayer";
  }
  if (nodes.length === 1 && nodes[0]!.surface?.boolean && nodes[0]!.surface.boolean.op !== "union") return "cmdErr.flatten.booleanOperation";
  if (nodes.length > 1 && nodes.some((node) => !node.style && visibleStroke(node))) return "cmdErr.flatten.visibleStroke";
  const parent = nodes[0]!.parent_id?.value ?? null;
  if (nodes.some((node) => (node.parent_id?.value ?? null) !== parent)) return "cmdErr.flatten.notSiblings";
  return null;
}

/** A refusal of the engine, thrown with its code, as a plan that says why; anything else stays a failure. */
function answered(plan: () => OutlineEnginePlan): OutlineEnginePlan {
  try {
    return plan();
  } catch (error) {
    const { code, message } = error as { code?: unknown; message?: string };
    if (typeof code !== "string") throw error;
    return { ok: false, code, ...(message ? { error: message } : {}) };
  }
}

export async function planOutline(document: Document, nodeId: string): Promise<OutlineEnginePlan> {
  const host = await engine();
  if (!host.outlineStroke) return { ok: false, code: "no-geometry", error: "the engine cannot outline" };
  return answered(() => host.outlineStroke!(document, nodeId) as OutlineEnginePlan);
}

export async function planFlatten(document: Document, layerIds: string[]): Promise<OutlineEnginePlan> {
  const host = await engine();
  if (!host.flatten) return { ok: false, code: "no-geometry", error: "the engine cannot flatten" };
  return answered(() => host.flatten!(document, layerIds) as OutlineEnginePlan);
}

/** Two refusals are worded for outlining; flattening has its own words for them. */
const FLATTEN_REASONS: Partial<Record<string, MessageKey>> = {
  "no-geometry": "cmdErr.flatten.noGeometry",
  "too-many-curves": "cmdErr.flatten.tooManyCurves",
};

export function planFailureText(plan: OutlineEnginePlan, kind: "outline-stroke" | "flatten"): string {
  const own = kind === "flatten" ? FLATTEN_REASONS[plan.code ?? ""] : undefined;
  return own ? translateNow(own) : commandErrorText({ code: plan.code, message: plan.error });
}

/** What one loss means in words, with no id and no field name. */
function lossFragment(loss: { kind: string; what: string }): string {
  const key = ((): MessageKey => {
    switch (loss.kind) {
      case "stroke": return "outline.loss.stroke";
      case "fill": return "outline.loss.fill";
      case "token":
        return loss.what === "width_token" || loss.what === "stroke_width" ? "outline.loss.tokenWidth" : "outline.loss.token";
      case "style": return "outline.loss.style";
      case "effects":
        switch (loss.what) {
          case "shadows": return "outline.loss.effectsShadows";
          case "blur": return "outline.loss.effectsBlur";
          case "more_blur": return "outline.loss.effectsMoreBlur";
          case "blend": return "outline.loss.effectsBlend";
          default: return "outline.loss.effects";
        }
      case "opacity": return "outline.loss.opacity";
      case "override": return "outline.loss.override";
      case "variant": return "outline.loss.variant";
      case "prototype-link": return "outline.loss.prototypeLink";
      case "layer": return "outline.loss.layer";
      default: return "outline.loss.other";
    }
  })();
  return translateNow(key);
}

/**
 * The losses as lines for the question before an outline or a flatten:
 * grouped by layer, saying what goes. The stroke that becomes the shape is
 * not a loss and never stands in the list, so an outline that loses nothing
 * asks nothing. Private layers are counted, never named. At most five lines;
 * the rest stand as a count.
 */
export function describeLosses(
  kind: "outline-stroke" | "flatten",
  losses: OutlineEnginePlan["losses"],
  document: Document,
): { lines: string[]; extra: number; privateCount: number; total: number } {
  const privateNames = new Set(
    [...document.manifest.pages, ...document.components]
      .flatMap((owner) => owner.nodes)
      .filter((node) => node.semantic_role === "private" || node.semantic_role === "confidential")
      .flatMap((node) => [node.name, node.id.value]),
  );
  const grouped = new Map<string, string[]>();
  const privateLayers = new Set<string>();
  let total = 0;
  for (const loss of losses ?? []) {
    if (kind === "outline-stroke" && loss.kind === "stroke") continue;
    total += 1;
    if (privateNames.has(loss.name) || privateNames.has(loss.what)) {
      privateLayers.add(loss.name);
      continue;
    }
    const fragments = grouped.get(loss.name) ?? [];
    const fragment = lossFragment(loss);
    if (!fragments.includes(fragment)) fragments.push(fragment);
    grouped.set(loss.name, fragments);
  }
  const lines = [...grouped.entries()].map(([name, fragments]) => `${name}: ${fragments.join(", ")}`);
  return {
    lines: lines.slice(0, 5),
    extra: Math.max(0, lines.length - 5),
    privateCount: privateLayers.size,
    total,
  };
}

export function batchOf(document: Document, operations: Operation[]): CanvasBatch {
  return { expected_revision: document.manifest.revision, operations };
}

export function resultSelection(plan: OutlineEnginePlan, fallback: string[]): string[] {
  const created = (plan.operations ?? []).find((operation) => operation.kind === "CreateNode") as { node?: { id?: { value?: string } } } | undefined;
  if (created?.node?.id?.value) return [created.node.id.value];
  const updated = (plan.operations ?? []).find((operation) => operation.kind === "UpdateNode") as { id?: { value?: string } } | undefined;
  if (updated?.id?.value) return [updated.id.value];
  return fallback;
}

export function outlineNeedText(key: MessageKey): string {
  return translateNow(key);
}
