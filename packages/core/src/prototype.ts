// Prototype interactions: optional page-level start frame + hotspot links (layer -> frame).
// Pure helpers and command builders. Storage lives on `Page.prototype`; the format version stays
// 1 and documents that carry it declare the `prototype.1` feature (see migrations.ts).
//
// Policy: a link whose source layer or target frame is gone is *dangling*. That is a reported
// diagnostic (`prototypeDiagnostics`), never a load error and never a silent removal. Commands
// are strict: they only create links to an existing frame.
import { validateVariantSelection } from "./components";
import type {
  Component,
  Document,
  Id,
  Node,
  Page,
  PagePrototype,
  PrototypeAction,
  PrototypeEasing,
  PrototypeLink,
  PrototypeOverlay,
  PrototypeOverlayPosition,
  PrototypeTransition,
  PrototypeTrigger,
  PrototypeVariantChange,
} from "./index";
import type { Batch, Operation } from "./commands";

export const PROTOTYPE_TRIGGERS: readonly PrototypeTrigger[] = ["click", "hover", "after_delay"];
export const PROTOTYPE_MIN_DELAY_MS = 100;
export const PROTOTYPE_MAX_DELAY_MS = 60_000;
export const PROTOTYPE_MAX_LINKS = 1000;

export function isPrototypeTrigger(value: unknown): value is PrototypeTrigger {
  return typeof value === "string" && (PROTOTYPE_TRIGGERS as readonly string[]).includes(value);
}

export function isValidPrototypeDelay(ms: unknown): ms is number {
  return (
    typeof ms === "number" &&
    Number.isInteger(ms) &&
    ms >= PROTOTYPE_MIN_DELAY_MS &&
    ms <= PROTOTYPE_MAX_DELAY_MS
  );
}

/** Trigger/delay pairing rule shared by commands and load validation. Null when valid. */
export function checkTriggerAndDelay(trigger: unknown, delay: unknown): string | null {
  if (!isPrototypeTrigger(trigger)) {
    return `Unknown prototype trigger ${JSON.stringify(trigger)}`;
  }
  if (trigger === "after_delay") {
    return isValidPrototypeDelay(delay)
      ? null
      : `after_delay needs an integer delay_ms in ${PROTOTYPE_MIN_DELAY_MS}..${PROTOTYPE_MAX_DELAY_MS}`;
  }
  return delay === undefined || delay === null ? null : `${trigger} must not carry delay_ms`;
}

/** Declared by documents with a link that carries `action` or `overlay`. */
export const PROTOTYPE_OVERLAY_FEATURE = "prototype.2";
/** Declared by documents with a link that carries `set_variant`, `variant_change` or `transition`. */
export const PROTOTYPE_STATE_FEATURE = "prototype.3";
export const PROTOTYPE_ACTIONS: readonly PrototypeAction[] = ["open_overlay", "close_overlay", "set_variant"];
export const PROTOTYPE_EASINGS: readonly PrototypeEasing[] = ["ease_in_out", "linear"];
export const PROTOTYPE_MIN_TRANSITION_MS = 100;
export const PROTOTYPE_MAX_TRANSITION_MS = 1000;
export const PROTOTYPE_DEFAULT_TRANSITION_MS = 200;

export function isValidTransitionDuration(ms: unknown): ms is number {
  return (
    typeof ms === "number" &&
    Number.isInteger(ms) &&
    ms >= PROTOTYPE_MIN_TRANSITION_MS &&
    ms <= PROTOTYPE_MAX_TRANSITION_MS
  );
}

/** Actions whose `target_frame_id` is the frame that owns the source layer. */
function targetsOwnFrame(action: unknown): boolean {
  return action === "close_overlay" || action === "set_variant";
}
export const PROTOTYPE_OVERLAY_POSITIONS: readonly PrototypeOverlayPosition[] = [
  "center",
  "top",
  "bottom",
  "left",
  "right",
];

/**
 * Rules for the optional link keys, shared by commands and load validation. `null` means absent.
 * `variant_change.instance_node_id` is only checked for presence: its form differs per caller.
 * Null when valid.
 */
export function checkLinkAction(link: {
  action?: unknown;
  overlay?: unknown;
  variant_change?: unknown;
  transition?: unknown;
}): string | null {
  const { action, overlay, variant_change: change, transition } = link;
  if (action !== undefined && action !== null && !(PROTOTYPE_ACTIONS as readonly unknown[]).includes(action)) {
    return `Unknown prototype action ${JSON.stringify(action)}`;
  }
  return checkOverlay(action, overlay) ?? checkVariantChange(action, change) ?? checkTransition(transition);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function unknownKey(value: Record<string, unknown>, keys: readonly string[]): string | undefined {
  return Object.keys(value).find((key) => !keys.includes(key));
}

function checkOverlay(action: unknown, overlay: unknown): string | null {
  const present = overlay !== undefined && overlay !== null;
  if (action !== "open_overlay") {
    return present ? "overlay is only allowed with the open_overlay action" : null;
  }
  if (!isObject(overlay)) return "open_overlay needs an overlay object";
  const unknown = unknownKey(overlay, ["modal", "position", "close_on_outside_click"]);
  if (unknown) return `Unknown overlay key ${JSON.stringify(unknown)}`;
  if (typeof overlay.modal !== "boolean") return "overlay.modal must be a boolean";
  if (!(PROTOTYPE_OVERLAY_POSITIONS as readonly unknown[]).includes(overlay.position)) {
    return `Unknown overlay position ${JSON.stringify(overlay.position)}`;
  }
  if (overlay.close_on_outside_click !== undefined && typeof overlay.close_on_outside_click !== "boolean") {
    return "overlay.close_on_outside_click must be a boolean";
  }
  return null;
}

function checkVariantChange(action: unknown, change: unknown): string | null {
  const present = change !== undefined && change !== null;
  if (action !== "set_variant") {
    return present ? "variant_change is only allowed with the set_variant action" : null;
  }
  if (!isObject(change)) return "set_variant needs a variant_change object";
  const unknown = unknownKey(change, ["instance_node_id", "values"]);
  if (unknown) return `Unknown variant_change key ${JSON.stringify(unknown)}`;
  if (!change.instance_node_id) return "variant_change.instance_node_id is required";
  const values = change.values;
  if (!isObject(values) || Object.keys(values).length === 0) {
    return "variant_change.values must name at least one variant axis";
  }
  return Object.values(values).every((value) => typeof value === "string")
    ? null
    : "variant_change.values must be strings";
}

function checkTransition(transition: unknown): string | null {
  if (transition === undefined || transition === null) return null;
  if (!isObject(transition)) return "transition must be an object";
  const unknown = unknownKey(transition, ["kind", "duration_ms", "easing"]);
  if (unknown) return `Unknown transition key ${JSON.stringify(unknown)}`;
  if (transition.kind !== "dissolve") return `Unknown transition kind ${JSON.stringify(transition.kind)}`;
  if (!isValidTransitionDuration(transition.duration_ms)) {
    return `transition.duration_ms must be an integer in ${PROTOTYPE_MIN_TRANSITION_MS}..${PROTOTYPE_MAX_TRANSITION_MS}`;
  }
  return (PROTOTYPE_EASINGS as readonly unknown[]).includes(transition.easing)
    ? null
    : `Unknown transition easing ${JSON.stringify(transition.easing)}`;
}

type LinkExtras = Pick<PrototypeLink, "action" | "overlay" | "variant_change" | "transition">;

/** The optional keys of a validated link, as copies; empty for an instant navigating link. */
export function linkActionFields(link: LinkExtras): LinkExtras {
  const out: LinkExtras = {};
  if (link.action) out.action = link.action;
  if (link.overlay) {
    const overlay: PrototypeOverlay = { modal: link.overlay.modal, position: link.overlay.position };
    if (link.overlay.close_on_outside_click !== undefined) {
      overlay.close_on_outside_click = link.overlay.close_on_outside_click;
    }
    out.overlay = overlay;
  }
  if (link.variant_change) {
    const change: PrototypeVariantChange = {
      instance_node_id: { value: link.variant_change.instance_node_id.value },
      values: { ...link.variant_change.values },
    };
    out.variant_change = change;
  }
  if (link.transition) {
    const transition: PrototypeTransition = {
      kind: link.transition.kind,
      duration_ms: link.transition.duration_ms,
      easing: link.transition.easing,
    };
    out.transition = transition;
  }
  return out;
}

/**
 * A `close_overlay` or `set_variant` link targets the frame that owns its source layer. After the
 * layer tree changes, point every such link at the current owner (undo restores the previous tree
 * and target together). A source that is gone or sits outside every frame keeps its last target.
 */
export function syncOwnFrameTargets(page: Page): void {
  for (const link of page.prototype?.links ?? []) {
    if (!targetsOwnFrame(link.action)) continue;
    const source = page.nodes.find((n) => n.id.value === link.source_node_id.value);
    const frame = source ? owningFrame(page, source) : null;
    if (frame && frame.id.value !== link.target_frame_id.value) link.target_frame_id = { value: frame.id.value };
  }
}

export type VariantChangeProblem =
  | "variant_instance_missing"
  | "variant_not_instance"
  | "variant_instance_outside"
  | "variant_axis_missing"
  | "variant_value_missing"
  | "variant_combination_missing";

/**
 * Why a `set_variant` link cannot be applied, or null. `current` holds values already applied on
 * top of the document (the preview session), which decide whether the combination exists.
 */
export function variantChangeProblem(
  page: Page,
  link: Pick<PrototypeLink, "source_node_id" | "variant_change">,
  components: readonly Component[],
  current: Readonly<Record<string, string>> = {},
): VariantChangeProblem | null {
  const change = link.variant_change;
  if (!change) return null;
  const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
  const instance = byId.get(change.instance_node_id.value);
  if (!instance) return "variant_instance_missing";
  if (instance.kind !== "instance" || !instance.component_ref) return "variant_not_instance";
  const component = components.find((c) => c.id.value === instance.component_ref!.value);
  if (!component) return "variant_not_instance";
  const source = byId.get(link.source_node_id.value);
  const frame = source ? owningFrame(page, source) : null;
  if (frame) {
    let cursor: Node | undefined = instance;
    while (cursor && cursor.id.value !== frame.id.value) {
      cursor = cursor.parent_id ? byId.get(cursor.parent_id.value) : undefined;
    }
    if (!cursor) return "variant_instance_outside";
  }
  const axes = new Map((component.variant_axes ?? []).map((axis) => [axis.name, axis.values]));
  for (const [name, value] of Object.entries(change.values)) {
    const values = axes.get(name);
    if (!values) return "variant_axis_missing";
    if (!values.includes(value)) return "variant_value_missing";
  }
  // Stale values the instance still holds (after a rename or swap) are not this link's problem.
  const kept = Object.entries({ ...(instance.variant ?? {}), ...current }).filter(([name, value]) =>
    axes.get(name)?.includes(value),
  );
  const merged = { ...Object.fromEntries(kept), ...change.values };
  return validateVariantSelection(component, merged).ok ? null : "variant_combination_missing";
}

/** Structure check of a loaded `page.prototype` (ids are `{ value }`). Null when valid. */
export function validatePrototypeShape(raw: unknown, context: string): string | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return `${context} must be an object`;
  }
  const p = raw as Record<string, unknown>;
  const isId = (v: unknown): boolean =>
    typeof v === "object" && v !== null && typeof (v as { value?: unknown }).value === "string";
  if (p.start_frame_id !== undefined && p.start_frame_id !== null && !isId(p.start_frame_id)) {
    return `${context}.start_frame_id must be an id`;
  }
  if (!Array.isArray(p.links)) return `${context}.links must be an array`;
  if (p.links.length > PROTOTYPE_MAX_LINKS) {
    return `${context}.links has more than ${PROTOTYPE_MAX_LINKS} entries`;
  }
  for (let i = 0; i < p.links.length; i++) {
    const l = p.links[i] as Record<string, unknown> | null;
    const lc = `${context}.links[${i}]`;
    if (typeof l !== "object" || l === null || Array.isArray(l)) return `${lc} must be an object`;
    for (const field of ["id", "source_node_id", "target_frame_id"]) {
      if (!isId(l[field])) return `${lc}.${field} must be an id`;
    }
    const pairing = checkTriggerAndDelay(l.trigger, l.delay_ms);
    if (pairing) return `${lc}: ${pairing}`;
    const actionError = checkLinkAction(l);
    if (actionError) return `${lc}: ${actionError}`;
    const change = l.variant_change as { instance_node_id?: unknown } | undefined | null;
    if (change && !isId(change.instance_node_id)) return `${lc}.variant_change.instance_node_id is not an id`;
  }
  return null;
}

/** Reference check: a target/start that exists must be a frame. Dangling ones are allowed. */
export function validatePrototypeRefs(page: Page): string | null {
  const proto = page.prototype;
  if (!proto) return null;
  const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
  const start = proto.start_frame_id ? byId.get(proto.start_frame_id.value) : undefined;
  if (start && start.kind !== "frame") {
    return `Prototype start ${start.id.value} is not a frame`;
  }
  for (const link of proto.links) {
    const target = byId.get(link.target_frame_id.value);
    if (target && target.kind !== "frame") {
      return `Prototype link ${link.id.value} target ${target.id.value} is not a frame`;
    }
    if (targetsOwnFrame(link.action)) {
      const source = byId.get(link.source_node_id.value);
      const frame = source ? owningFrame(page, source) : null;
      if (frame && frame.id.value !== link.target_frame_id.value) {
        return `Prototype link ${link.id.value} uses ${link.action}, so its target must be the frame of its source (${frame.id.value})`;
      }
    }
  }
  return null;
}

export type PrototypeDiagnosticCode =
  | "no_start_frame"
  | "dangling_start_frame"
  | "dangling_target"
  | "dangling_source"
  | "invalid_trigger"
  | VariantChangeProblem;

export interface PrototypeDiagnostic {
  code: PrototypeDiagnosticCode;
  /** Link the problem belongs to; absent for page-level problems. */
  linkId?: string;
  /** Layer the problem points at (the link source), when known. */
  nodeId?: string;
  message: string;
}

/**
 * Report prototype problems of one page. Pure. Tolerates malformed triggers (reported as
 * `invalid_trigger`) so a diagnostics view never throws on data from an untrusted source.
 */
export function prototypeDiagnostics(page: Page, components?: readonly Component[]): PrototypeDiagnostic[] {
  const exists = (id: Id): boolean => page.nodes.some((n) => n.id.value === id.value);
  const out: PrototypeDiagnostic[] = [];
  const proto = page.prototype;
  const hasFrame = page.nodes.some((n) => n.kind === "frame");
  if (!proto?.start_frame_id) {
    if (hasFrame) out.push({ code: "no_start_frame", message: "Page has no start frame" });
  } else if (!exists(proto.start_frame_id)) {
    out.push({
      code: "dangling_start_frame",
      nodeId: proto.start_frame_id.value,
      message: `Start frame ${proto.start_frame_id.value} no longer exists`,
    });
  }
  for (const link of proto?.links ?? []) {
    if (checkTriggerAndDelay(link.trigger, link.delay_ms)) {
      out.push({
        code: "invalid_trigger",
        linkId: link.id.value,
        nodeId: link.source_node_id.value,
        message: `Link ${link.id.value} has an unsupported trigger`,
      });
    }
    if (!exists(link.source_node_id)) {
      out.push({
        code: "dangling_source",
        linkId: link.id.value,
        nodeId: link.source_node_id.value,
        message: `Link ${link.id.value} source ${link.source_node_id.value} no longer exists`,
      });
    }
    if (!exists(link.target_frame_id)) {
      out.push({
        code: "dangling_target",
        linkId: link.id.value,
        nodeId: link.source_node_id.value,
        message: `Link ${link.id.value} target ${link.target_frame_id.value} no longer exists`,
      });
    }
    // Needs the component definitions; a link whose source is gone is already reported.
    const problem = components && exists(link.source_node_id) ? variantChangeProblem(page, link, components) : null;
    if (problem) {
      out.push({
        code: problem,
        linkId: link.id.value,
        nodeId: link.source_node_id.value,
        message: `Link ${link.id.value} cannot change the variant (${problem})`,
      });
    }
  }
  return out;
}

/** Links whose source is `nodeId`, in stored order. */
export function linksFromNode(page: Page, nodeId: string): PrototypeLink[] {
  return (page.prototype?.links ?? []).filter((l) => l.source_node_id.value === nodeId);
}

/** The frame that owns `node` (the node itself when it is a frame). */
export function owningFrame(page: Page, node: Node): Node | null {
  const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
  let cur: Node | undefined = node;
  while (cur) {
    if (cur.kind === "frame") return cur;
    cur = cur.parent_id ? byId.get(cur.parent_id.value) : undefined;
  }
  return null;
}

/** Page that holds node `id`, or null. */
export function findPageOfNode(document: Document, id: string): Page | null {
  return document.manifest.pages.find((p) => p.nodes.some((n) => n.id.value === id)) ?? null;
}

export interface PrototypeLinkInput {
  id: Id;
  sourceNodeId: Id;
  trigger: PrototypeTrigger;
  targetFrameId: Id;
  delayMs?: number;
  action?: PrototypeAction;
  overlay?: PrototypeOverlay;
  variantChange?: PrototypeVariantChange;
  transition?: PrototypeTransition;
}

function batchOf(document: Document, operations: Operation[]): Batch {
  return { expected_revision: document.manifest.revision, operations };
}

export function createPrototypeLinkBatch(
  document: Document,
  pageId: Id,
  input: PrototypeLinkInput,
): Batch {
  return batchOf(document, [
    {
      kind: "CreatePrototypeLink",
      page_id: pageId,
      id: input.id,
      source_node_id: input.sourceNodeId,
      trigger: input.trigger,
      target_frame_id: input.targetFrameId,
      ...(input.trigger === "after_delay" && input.delayMs !== undefined
        ? { delay_ms: input.delayMs }
        : {}),
      ...linkActionFields({
        ...(input.action ? { action: input.action } : {}),
        ...(input.overlay ? { overlay: input.overlay } : {}),
        ...(input.variantChange ? { variant_change: input.variantChange } : {}),
        ...(input.transition ? { transition: input.transition } : {}),
      }),
    },
  ]);
}

export function deletePrototypeLinkBatch(document: Document, pageId: Id, linkId: Id): Batch {
  return batchOf(document, [{ kind: "DeletePrototypeLink", page_id: pageId, id: linkId }]);
}

export function setPrototypeStartFrameBatch(
  document: Document,
  pageId: Id,
  frameId: Id | null,
): Batch {
  return batchOf(document, [
    { kind: "SetPrototypeStartFrame", page_id: pageId, frame_id: frameId },
  ]);
}

/** Drop an empty prototype block so a document without prototype data keeps its exact bytes. */
export function normalizePagePrototype(page: Page): void {
  const p: PagePrototype | undefined = page.prototype;
  if (p && !p.start_frame_id && p.links.length === 0) delete page.prototype;
}
