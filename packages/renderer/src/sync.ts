/**
 * PF06 — incremental change upload.
 *
 * Instead of re-sending the full document every frame, compute a revision +
 * field-level diff between two canonical snapshots and send only the changed
 * node fields. Structural changes (node add/remove/reparent, child order, page
 * set, tokens, components) or any field outside the patchable subset force a
 * full synchronization. A missing or mismatched base revision also forces a
 * full sync (PF06 negative test), enforced by the Rust session.
 *
 * D07: the canvas keeps one persistent session and drives it through this class.
 * The diff is generic: every node key is compared, so a field the patch path
 * cannot apply (or a new field nobody listed here) forces a full re-open instead
 * of silently drawing a stale frame. A field that disappeared is sent as `null`.
 * Every fallback names its reason ({@link SyncReason}).
 *
 * This module never mutates a document; it only observes successive snapshots
 * produced by the validated command/transaction API.
 */
import type { Document } from "@layouthero/core";
import { documentInUse, nodeToRustWire, toJson } from "@layouthero/core";
import type {
  NodeFieldChange,
  RendererFrameScene,
  RenderRegion,
  RustRenderer,
} from "./session.ts";

/** Node fields the Rust patch path can apply in place. */
export const PATCHABLE_FIELDS = [
  "geometry",
  "paint",
  "visible",
  "locked",
  "name",
  "text",
  "size_mode",
  "min",
  "max",
  "layout",
  "surface",
  "align_self",
  "margin",
  "keeps_space",
  "size_rel",
] as const;

export type PatchableField = (typeof PATCHABLE_FIELDS)[number];

export interface DocumentDiff {
  baseRevision: number;
  revision: number;
  changes: NodeFieldChange[];
  /** True when a full snapshot is required instead of a field diff. */
  structural: boolean;
  /** Present when `structural`: what could not be expressed as a patch. */
  why?: string;
}

/** Node fields that never reach pixels: editor-only metadata, ignored by the diff. */
const IGNORED_NODE_FIELDS: ReadonlySet<string> = new Set(["layout_grids", "baseline_grid", "export_settings", "guides", "element", "accessibility", "link"]);
/** Page fields that never reach pixels. */
const IGNORED_PAGE_FIELDS: ReadonlySet<string> = new Set(["name", "sections", "export_areas", "guides", "prototype", "nodes"]);
/** Manifest fields that never reach pixels (`pages` and `revision` are handled on their own). */
const IGNORED_MANIFEST_FIELDS: ReadonlySet<string> = new Set(["title", "updated_at", "pages", "revision"]);

const PATCHABLE_SET: ReadonlySet<string> = new Set(PATCHABLE_FIELDS);

/** The reference definition of "same JSON": equal text from `JSON.stringify` (object key order counts). */
export function sameJsonByText(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** What `JSON.stringify` writes for a value that is not skipped (`undefined`, functions, symbols). */
function jsonScalar(value: unknown): unknown {
  return typeof value === "number" && !Number.isFinite(value) ? null : value;
}

function skippedInObject(value: unknown): boolean {
  return value === undefined || typeof value === "function" || typeof value === "symbol";
}

/**
 * K07 stage 2: the same answer as {@link sameJsonByText} without building two strings per
 * comparison (it ran for every field of every node on every commit). Arrays compare element by
 * element, objects key by key in key order, `undefined`/function/symbol properties are skipped and
 * array slots holding them count as `null`, non-finite numbers count as `null`. A value with a
 * `toJSON` method (a `Date`, say) is compared by text.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const left = a ?? null;
  const right = b ?? null;
  // At the top level a function or symbol stringifies to nothing, and two of them are alike.
  const leftGone = typeof left === "function" || typeof left === "symbol";
  const rightGone = typeof right === "function" || typeof right === "symbol";
  if (leftGone || rightGone) return leftGone && rightGone;
  return sameJsonValue(left, right);
}

function sameJsonValue(left: unknown, right: unknown): boolean {
  const a = jsonScalar(left);
  const b = jsonScalar(right);
  if (a === b) return true;
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
    // Primitives of different value, or an object against a primitive/null.
    return a === null && b === null;
  }
  if (
    typeof (a as { toJSON?: unknown }).toJSON === "function" ||
    typeof (b as { toJSON?: unknown }).toJSON === "function"
  ) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  const leftIsArray = Array.isArray(a);
  if (leftIsArray !== Array.isArray(b)) return false;
  if (leftIsArray) {
    const x = a as unknown[];
    const y = b as unknown[];
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i += 1) {
      const xi = skippedInObject(x[i]) ? null : x[i];
      const yi = skippedInObject(y[i]) ? null : y[i];
      if (!sameJsonValue(xi, yi)) return false;
    }
    return true;
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const xKeys = Object.keys(x);
  const yKeys = Object.keys(y);
  let i = 0;
  let j = 0;
  for (;;) {
    while (i < xKeys.length && skippedInObject(x[xKeys[i]!])) i += 1;
    while (j < yKeys.length && skippedInObject(y[yKeys[j]!])) j += 1;
    if (i >= xKeys.length || j >= yKeys.length) return i >= xKeys.length && j >= yKeys.length;
    if (xKeys[i] !== yKeys[j]) return false;
    if (!sameJsonValue(x[xKeys[i]!], y[yKeys[j]!])) return false;
    i += 1;
    j += 1;
  }
}

function sameFields(
  a: object,
  b: object,
  ignored: ReadonlySet<string>,
): boolean {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  for (const key of Object.keys(left)) {
    if (!ignored.has(key) && !sameJson(left[key], right[key])) return false;
  }
  for (const key of Object.keys(right)) {
    if (!ignored.has(key) && !(key in left) && !sameJson(undefined, right[key])) return false;
  }
  return true;
}

/**
 * Compute a field-level diff between two snapshots of the same document.
 * Returns `structural: true` when the change cannot be expressed as node field
 * patches (so the caller must send a full snapshot); `why` then says what. `sameRevision` says that other
 * content under one revision is meant: a picture of an edit that has not happened yet.
 */
export function diffDocuments(prev: Document, next: Document, options: { sameRevision?: boolean } = {}): DocumentDiff {
  const baseRevision = prev.manifest.revision;
  const revision = next.manifest.revision;
  const full = (why: string): DocumentDiff => ({ baseRevision, revision, changes: [], structural: true, why });

  // The same revision is fine when nothing changed (a re-render of the same document); changed
  // content under the same revision is checked after the diff.
  if (revision < baseRevision) return full("revision decreased");
  if (prev.manifest.pages.length !== next.manifest.pages.length) return full("page set changed");
  if (!sameJson(prev.tokens, next.tokens)) return full("tokens changed");
  if (!sameJson(prev.components, next.components)) return full("components changed");
  // A set says which variant a width draws, so it changes the picture without changing a layer.
  if (!sameJson(prev.component_sets, next.component_sets)) return full("component sets changed");
  if (!sameJson(prev.library, next.library)) return full("library changed");
  if (!sameJson(prev.fonts, next.fonts)) return full("fonts changed");
  if (!sameJson(prev.script_fonts, next.script_fonts)) return full("fetched fonts changed");
  if (!sameFields(prev.manifest, next.manifest, IGNORED_MANIFEST_FIELDS)) return full("document metadata changed");

  const changes: NodeFieldChange[] = [];
  for (let p = 0; p < prev.manifest.pages.length; p += 1) {
    const prevPage = prev.manifest.pages[p]!;
    const nextPage = next.manifest.pages[p]!;
    // K07 stage 3: a snapshot keeps an untouched page as the same object; nothing in it changed.
    if (prevPage === nextPage) continue;
    if (prevPage.id.value !== nextPage.id.value) return full("page switched");
    if (!sameFields(prevPage, nextPage, IGNORED_PAGE_FIELDS)) return full("page structure changed");
    if (prevPage.nodes.length !== nextPage.nodes.length) return full("nodes added or removed");
    if (prevPage.nodes === nextPage.nodes) continue;

    for (let i = 0; i < prevPage.nodes.length; i += 1) {
      const prevNode = prevPage.nodes[i]!;
      const nextNode = nextPage.nodes[i]!;
      if (prevNode === nextNode) continue;
      if (prevNode.id.value !== nextNode.id.value) return full("node order changed");
      const before = prevNode as unknown as Record<string, unknown>;
      const after = nextNode as unknown as Record<string, unknown>;
      const fields: Record<string, unknown> = {};
      let changed = false;
      const beforeKeys = Object.keys(before);
      const afterKeys = Object.keys(after);
      let wire: Record<string, unknown> | null = null;
      // Keys of the old node, then the keys only the new node has (the order a `Set` of both gave).
      for (let k = 0; k < beforeKeys.length + afterKeys.length; k += 1) {
        const fromAfter = k >= beforeKeys.length;
        const key = fromAfter ? afterKeys[k - beforeKeys.length]! : beforeKeys[k]!;
        if (fromAfter && Object.prototype.propertyIsEnumerable.call(before, key)) continue;
        if (IGNORED_NODE_FIELDS.has(key) || sameJson(before[key], after[key])) continue;
        if (!PATCHABLE_SET.has(key)) return full(`non-patchable field "${key}" changed on ${prevNode.id.value}`);
        // The engine reads the wire shape (layout, paint and surface differ from the TypeScript
        // one). A field that was removed has to reach it as null, or it keeps the old value.
        wire ??= nodeToRustWire(nextNode);
        fields[key] = wire[key] === undefined ? null : wire[key];
        changed = true;
      }
      if (changed) changes.push({ id: prevNode.id.value, fields });
    }
  }
  if (revision === baseRevision && changes.length > 0 && !options.sameRevision) return full("content changed without a new revision");
  return { baseRevision, revision, changes, structural: false };
}

/** Why a sync re-opened the session instead of patching it. */
export type SyncReason =
  | "first"
  | "viewport"
  | "profile"
  | "region"
  | "context"
  | "structural"
  | "patch-rejected";

export interface SyncResult {
  scene: RendererFrameScene;
  mode: "full" | "patch";
  bytesSent: number;
  /** Set when `mode` is `full`: what forced the re-open. */
  reason?: SyncReason;
  /** Human-readable detail for `reason` (the structural change, or the engine's rejection). */
  detail?: string;
}

export interface RendererSyncOptions {
  profile?: "rectangles" | "shapes";
}

/** Per-call inputs that decide whether the retained session can still be patched. */
export interface SyncContext {
  /**
   * Window of the world to rasterize (D05). For another window of the same document the engine draws
   * its pixels from the open session; with an engine that cannot, the session is re-opened.
   */
  region?: RenderRegion;
  /**
   * Opaque key for everything outside the document that changes pixels (page, preview scale,
   * image asset registry...). A different key re-opens the session.
   */
  key?: string;
  /** The document shows an edit in progress (a drag); it has the revision of the document it was made from. */
  preview?: boolean;
}

function sameRegion(a: RenderRegion | undefined, b: RenderRegion | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    (a.scale ?? 1) === (b.scale ?? 1)
  );
}

/** The whole frame after one that names only the layers that moved. */
function withMoved(before: RendererFrameScene, { movedOnly: _, ...frame }: RendererFrameScene): RendererFrameScene {
  const moved = new Map(frame.nodes.map((node) => [node.id, node]));
  return { ...frame, nodes: before.nodes.map((node) => moved.get(node.id) ?? node), diagnostics: before.diagnostics };
}

/**
 * Tracks the last synchronized snapshot and uploads either a full document or
 * a revision + field diff. Falls back to a full sync on structural change,
 * viewport/profile/region/context change, or a rejected patch (e.g. revision
 * mismatch). The returned scene always has the revision of the document passed
 * in: a session that answers with another revision is never drawn.
 */
export class RendererSync {
  private last: {
    document: Document;
    width: number;
    height: number;
    profile: string;
    region: RenderRegion | undefined;
    key: string | undefined;
    preview: boolean;
    /** The frame that was returned last; its boxes hold for every region of the same document. */
    scene: RendererFrameScene;
  } | null = null;
  private readonly projectFrameWire: NonNullable<RustRenderer["projectFrameWire"]>;
  private readonly patchFrame: NonNullable<RustRenderer["patchFrame"]>;
  private readonly showRegion: RustRenderer["showRegion"];
  private readonly options?: RendererSyncOptions;

  constructor(renderer: RustRenderer, options?: RendererSyncOptions) {
    if (!renderer.projectFrameWire || !renderer.patchFrame) {
      throw new Error("RendererSync requires the interaction-path frame API (projectFrameWire/patchFrame)");
    }
    this.projectFrameWire = renderer.projectFrameWire;
    this.patchFrame = renderer.patchFrame;
    this.showRegion = renderer.showRegion;
    this.options = options;
  }

  /** Forget the retained snapshot: the next `sync` re-opens the session. */
  reset(): void {
    this.last = null;
  }

  private full(
    next: Document,
    width: number,
    height: number,
    context: SyncContext | undefined,
    reason: SyncReason,
    detail?: string,
  ): SyncResult {
    // The engine drops its session before it opens the new one, so after a failure there is
    // nothing to patch against.
    this.last = null;
    const wire = toJson(next);
    const frameOptions = {
      ...this.options,
      ...(context?.region ? { region: context.region } : {}),
      // Same view, same document: layers were added, removed or moved in the tree. The engine draws
      // those and keeps the rest.
      ...(reason === "structural" ? { reuse: true } : {}),
    };
    const scene = this.projectFrameWire(wire, width, height, frameOptions);
    if (scene.revision !== next.manifest.revision) {
      throw new Error(
        `renderer returned revision ${scene.revision} for document revision ${next.manifest.revision}`,
      );
    }
    this.last = {
      document: next,
      width,
      height,
      profile: this.options?.profile ?? "rectangles",
      region: context?.region ? { ...context.region } : undefined,
      key: context?.key,
      preview: context?.preview ?? false,
      scene,
    };
    return { scene, mode: "full", bytesSent: wire.length + 64, reason, ...(detail ? { detail } : {}) };
  }

  /** The open document seen through another region, or `null` when the session has to be re-opened. */
  private moved(next: Document, context: SyncContext | undefined): SyncResult | null {
    const last = this.last;
    const region = context?.region;
    if (!last || !region || !this.showRegion || last.key !== context.key || last.document !== next) return null;
    try {
      const shown = this.showRegion(region);
      const pixels = shown.width * shown.height;
      const scene: RendererFrameScene = {
        ...last.scene,
        ...shown,
        stats: { ...last.scene.stats, mode: "region", fullRedraw: true, dirtyRects: [], pixelsRedrawn: pixels },
      };
      this.last = { ...last, region: { ...region }, scene };
      return { scene, mode: "full", bytesSent: 0, reason: "region" };
    } catch {
      return null;
    }
  }

  sync(document: Document, width: number, height: number, context?: SyncContext): SyncResult {
    const next = documentInUse(document);
    const profile = this.options?.profile ?? "rectangles";
    const last = this.last;
    if (!last) return this.full(next, width, height, context, "first");
    if (last.width !== width || last.height !== height) {
      return this.full(next, width, height, context, "viewport");
    }
    if (last.profile !== profile) return this.full(next, width, height, context, "profile");
    if (!sameRegion(last.region, context?.region)) {
      return this.moved(next, context) ?? this.full(next, width, height, context, "region");
    }
    if (last.key !== context?.key) return this.full(next, width, height, context, "context");
    const preview = context?.preview ?? false;
    const diff = diffDocuments(last.document, next, { sameRevision: preview || last.preview });
    if (diff.structural) return this.full(next, width, height, context, "structural", diff.why);
    const request = {
      baseRevision: diff.baseRevision,
      revision: diff.revision,
      width,
      height,
      ...(profile === "shapes" ? { profile: "shapes" as const } : {}),
      ...(preview ? { live: true as const } : {}),
      changes: diff.changes,
    };
    const bytesSent = JSON.stringify(request).length;
    let scene: RendererFrameScene;
    try {
      scene = this.patchFrame(request);
      if (scene.revision !== next.manifest.revision) {
        throw new Error(
          `renderer returned revision ${scene.revision} for document revision ${next.manifest.revision}`,
        );
      }
    } catch (error) {
      return this.full(
        next,
        width,
        height,
        context,
        "patch-rejected",
        error instanceof Error ? error.message : String(error),
      );
    }
    if (scene.movedOnly) scene = withMoved(last.scene, scene);
    this.last = { ...last, document: next, preview, scene };
    return { scene, mode: "patch", bytesSent };
  }
}
