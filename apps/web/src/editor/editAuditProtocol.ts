/**
 * AI13: what the editor and the audit worker say to each other. The editor sends only what changed
 * since the previous run (a changed layer is a different object), in small pieces so that no single
 * copy holds up a frame; the worker keeps the document and runs {@link EditAudit} on it.
 */
import { canonicalJson, toJson, type Document, type Node, type Page } from "@layouthero/core";
import type { LayoutEngine, QualityIssue } from "@layouthero/quality";
import { keepCjkFont, keepEmojiFont, keepFontFile, type RustRenderer } from "@layouthero/renderer";
import { EditAudit } from "./editAudit.ts";

/** Layers per message. */
export const AUDIT_CHUNK = 500;

export interface PagePatch {
  meta: Omit<Page, "nodes">;
  /** Layer ids in page order; absent when the order is the same as before. */
  order?: string[];
}

export interface RunMessage {
  type: "run";
  run: number;
  /** True when nothing the worker holds may be reused. */
  reset: boolean;
  /** The document without pages, tokens and components. */
  head: Omit<Document, "tokens" | "components" | "manifest"> & { manifest: Omit<Document["manifest"], "pages"> };
  tokens?: Document["tokens"];
  components?: Document["components"];
  pages: PagePatch[];
  assetHashes: readonly string[] | undefined;
}

export type AuditRequest =
  | { type: "init"; wasmUrl: string }
  | { type: "nodes"; pageId: string; nodes: Node[] }
  /** The bytes of a project font, once per worker: its renderer has no other way to them. */
  | { type: "font"; sha256: string; bytes: Uint8Array }
  /** The emoji font of the build, once per worker, for documents that draw with it. */
  | { type: "emoji-font"; sha256: string; bytes: Uint8Array }
  /** A Japanese or Korean file of the build, once per worker. */
  | { type: "cjk-font"; language: string; weight: number; sha256: string; bytes: Uint8Array }
  | RunMessage;

export type AuditReply =
  | {
      type: "result";
      run: number;
      documentId: string;
      revision: number;
      issues: QualityIssue[];
      /** False when the engine could not load, so authored geometry was judged. */
      engine: boolean;
      full: boolean;
      projectedRoots: number;
    }
  | { type: "failed"; run: number; message: string };

/** The messages that take the worker from `previous` (null: it holds nothing) to `next`. */
export function auditMessages(
  previous: Document | null,
  next: Document,
  run: number,
  assetHashes: readonly string[] | undefined,
): AuditRequest[] {
  const same = previous && previous.manifest.document_id.value === next.manifest.document_id.value ? previous : null;
  const messages: AuditRequest[] = [];
  const oldPages = new Map((same?.manifest.pages ?? []).map((page) => [page.id.value, page]));
  const pages = next.manifest.pages.map((page): PagePatch => {
    const { nodes, ...meta } = page;
    const old = oldPages.get(page.id.value)?.nodes;
    if (old === nodes) return { meta };
    const sameOrder =
      old !== undefined && old.length === nodes.length && nodes.every((node, i) => node.id.value === old[i]!.id.value);
    let changed: Node[];
    if (sameOrder) changed = nodes.filter((node, i) => node !== old[i]);
    else {
      const byId = new Map((old ?? []).map((node) => [node.id.value, node]));
      changed = nodes.filter((node) => byId.get(node.id.value) !== node);
    }
    for (let i = 0; i < changed.length; i += AUDIT_CHUNK) {
      messages.push({ type: "nodes", pageId: page.id.value, nodes: changed.slice(i, i + AUDIT_CHUNK) });
    }
    return sameOrder ? { meta } : { meta, order: nodes.map((node) => node.id.value) };
  });
  const { tokens, components, manifest, ...rest } = next;
  const { pages: _pages, ...manifestHead } = manifest;
  messages.push({
    type: "run",
    run,
    reset: !same,
    head: { ...rest, manifest: manifestHead },
    ...(same?.tokens === tokens ? {} : { tokens }),
    ...(same?.components === components ? {} : { components }),
    pages,
    assetHashes,
  });
  return messages;
}

/** Layout only: the audit reads boxes, so no pixels are drawn. */
export function layoutOnlyEngine(renderer: RustRenderer): LayoutEngine {
  return {
    projectShapes: (document, width, height) =>
      renderer.projectFrameWire!(toJson(document), width, height, { profile: "shapes", raster: false }),
  };
}

/** The worker's side. `loadEngine` resolves to null when there is no engine. */
export function createAuditHost(
  post: (reply: AuditReply) => void,
  loadEngine: (wasmUrl: string) => Promise<LayoutEngine | null>,
): (message: AuditRequest) => Promise<void> {
  let engine: Promise<LayoutEngine | null> = Promise.resolve(null);
  let audit: EditAudit | null = null;
  let document: Document | null = null;
  const staged = new Map<string, Node[]>();

  const apply = (message: RunMessage): Document => {
    const previous = message.reset ? null : document;
    const oldPages = new Map((previous?.manifest.pages ?? []).map((page) => [page.id.value, page]));
    const pages = message.pages.map((patch): Page => {
      const old = oldPages.get(patch.meta.id.value);
      const received = staged.get(patch.meta.id.value);
      if (old && !received && !patch.order) return { ...patch.meta, nodes: old.nodes };
      const byId = new Map((old?.nodes ?? []).map((node) => [node.id.value, node]));
      for (const node of received ?? []) {
        const known = byId.get(node.id.value);
        // Some commands rebuild layers they did not change; keep the object so their layout is reused.
        if (!known || canonicalJson(known) !== canonicalJson(node)) byId.set(node.id.value, node);
      }
      const order = patch.order ?? old!.nodes.map((node) => node.id.value);
      return { ...patch.meta, nodes: order.map((id) => byId.get(id)!) };
    });
    staged.clear();
    return {
      ...message.head,
      manifest: { ...message.head.manifest, pages },
      tokens: message.tokens ?? previous!.tokens,
      components: message.components ?? previous!.components,
    };
  };

  return async (message) => {
    if (message.type === "init") {
      engine = loadEngine(message.wasmUrl).catch(() => null);
      return;
    }
    if (message.type === "font") {
      keepFontFile(message.sha256, message.bytes);
      return;
    }
    if (message.type === "emoji-font") {
      keepEmojiFont(message.sha256, message.bytes);
      return;
    }
    if (message.type === "cjk-font") {
      keepCjkFont(message, message.bytes);
      return;
    }
    if (message.type === "nodes") {
      const list = staged.get(message.pageId) ?? [];
      for (const node of message.nodes) list.push(node);
      staged.set(message.pageId, list);
      return;
    }
    // Applied before the first await, so a later message cannot slip into this run.
    try {
      document = apply(message);
      const current = document;
      const loaded = await engine;
      if (message.reset || !audit) audit = new EditAudit(loaded);
      const result = audit.run(current, message.assetHashes);
      post({
        type: "result",
        run: message.run,
        documentId: result.documentId,
        revision: result.revision,
        issues: result.issues,
        engine: loaded !== null,
        full: result.full,
        projectedRoots: result.projectedRoots.length,
      });
    } catch (error) {
      document = null;
      audit = null;
      staged.clear();
      post({ type: "failed", run: message.run, message: error instanceof Error ? error.message : String(error) });
    }
  };
}
