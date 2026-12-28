/**
 * AI13: audits each committed edit in a worker, never starting while a pointer gesture is in
 * progress. One run is in flight; only the newest revision waits behind it. Without a worker the
 * audit is unavailable; it never runs on the main thread. A worker that could not be loaded or
 * stopped is replaced at the next edit: a browser without a network can fail to load it once.
 */
import { cjkAsset, keptCjkFont, keptEmojiFont, keptFontFile, onFontKept } from "@layouthero/renderer";
import * as React from "react";
import { CJK_FONTS, EMOJI_FONT, type Document } from "@layouthero/core";
import type { QualityIssue } from "@layouthero/quality";
import { WASM_ASSET_PATH } from "../canvas/wasmArtifact.ts";
import { readAppVersion, versionedAssetUrl } from "../offline/version.ts";
import { auditMessages, type AuditReply, type AuditRequest } from "./editAuditProtocol.ts";

/** Quiet time after the last edit before the audit starts. */
export const EDIT_AUDIT_DELAY_MS = 250;

export interface EditAuditResultView {
  documentId: string;
  revision: number;
  issues: QualityIssue[];
  engine: boolean;
}

export interface EditAuditStore {
  subscribe: (listener: () => void) => () => void;
  get: () => EditAuditState;
}

export interface EditAuditState {
  result: EditAuditResultView | null;
  /** True from an edit until its audit is shown. */
  pending: boolean;
  /** The audit could not run: no worker, or it stopped. */
  failed: boolean;
}

/** The part of `Worker` used here. */
export interface AuditWorker {
  postMessage: (message: AuditRequest) => void;
  terminate: () => void;
  onmessage: ((event: { data: AuditReply }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessageerror: ((event: unknown) => void) | null;
}

export function createAuditWorker(): AuditWorker {
  return new Worker(new URL("./editAudit.worker.ts", import.meta.url), { type: "module" }) as unknown as AuditWorker;
}

interface Input {
  document: Document;
  assetHashes: readonly string[] | undefined;
}

class AuditClient implements EditAuditStore {
  private worker: AuditWorker | null = null;
  private sent: Document | null = null;
  /** The project fonts the worker has. */
  private readonly fonts = new Set<string>();
  private run = 0;
  private busy = false;
  private timer = 0;
  /** Its own timer: an edit during a long send must not cancel the rest of that send. */
  private sendTimer = 0;
  private pointerDown = false;
  private waiting: Input | null = null;
  private state: EditAuditState = { result: null, pending: false, failed: false };
  private readonly listeners = new Set<() => void>();
  create: () => AuditWorker = createAuditWorker;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly get = (): EditAuditState => this.state;

  setPointerDown(down: boolean): void {
    this.pointerDown = down;
  }

  edit(input: Input): void {
    this.waiting = input;
    this.show({ pending: true });
    this.schedule();
  }

  /** Stops the worker. A later edit starts a new one. */
  close(): void {
    window.clearTimeout(this.timer);
    window.clearTimeout(this.sendTimer);
    this.worker?.terminate();
    this.worker = null;
    this.sent = null;
    this.fonts.clear();
    this.waiting = null;
    this.busy = false;
    this.run += 1;
  }

  private show(change: Partial<EditAuditState>): void {
    const next = { ...this.state, ...change };
    if (next.result === this.state.result && next.pending === this.state.pending && next.failed === this.state.failed) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  private schedule(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.start(), EDIT_AUDIT_DELAY_MS);
  }

  private start(): void {
    if (this.busy || !this.waiting) return;
    if (this.pointerDown) {
      this.schedule();
      return;
    }
    const { document, assetHashes } = this.waiting;
    this.waiting = null;
    try {
      if (!this.worker) this.open();
      performance.mark("lh:edit-audit-diff-start");
      const fonts: AuditRequest[] = [];
      for (const { sha256 } of document.fonts ?? []) {
        const bytes = this.fonts.has(sha256) ? undefined : keptFontFile(sha256);
        if (!bytes) continue;
        this.fonts.add(sha256);
        fonts.push({ type: "font", sha256, bytes });
      }
      const emoji = document.script_fonts?.emoji && !this.fonts.has("emoji") ? keptEmojiFont() : undefined;
      if (emoji) {
        this.fonts.add("emoji");
        fonts.push({ type: "emoji-font", sha256: EMOJI_FONT.sha256, bytes: emoji });
      }
      for (const font of document.script_fonts?.cjk ? CJK_FONTS : []) {
        const bytes = this.fonts.has(cjkAsset(font)) ? undefined : keptCjkFont(font);
        if (!bytes) continue;
        this.fonts.add(cjkAsset(font));
        fonts.push({ type: "cjk-font", language: font.language, weight: font.weight, sha256: font.sha256, bytes });
      }
      // What was laid out without a font cannot be reused once the worker has it.
      const messages = [...fonts, ...auditMessages(fonts.length > 0 ? null : this.sent, document, (this.run += 1), assetHashes)];
      performance.measure("lh:edit-audit-diff", "lh:edit-audit-diff-start");
      this.sent = document;
      this.busy = true;
      this.send(messages, 0);
    } catch {
      this.fail();
    }
  }

  private open(): void {
    const worker = this.create();
    worker.onmessage = (event) => this.receive(event.data);
    worker.onerror = () => this.fail();
    worker.onmessageerror = () => this.fail();
    this.worker = worker;
    const url = versionedAssetUrl(WASM_ASSET_PATH, readAppVersion());
    worker.postMessage({ type: "init", wasmUrl: url });
  }

  /** One message per task, so that copying a large document does not block a frame. */
  private send(messages: AuditRequest[], index: number): void {
    if (!this.worker) return;
    try {
      performance.mark("lh:edit-audit-send-start");
      this.worker.postMessage(messages[index]!);
      performance.measure("lh:edit-audit-send", "lh:edit-audit-send-start");
    } catch {
      this.fail();
      return;
    }
    if (index + 1 < messages.length) this.sendTimer = window.setTimeout(() => this.send(messages, index + 1), 0);
  }

  private receive(reply: AuditReply): void {
    if (reply.run !== this.run) return;
    this.busy = false;
    const newer = this.waiting !== null;
    if (reply.type === "failed") {
      this.sent = null;
      this.show({ pending: newer, failed: !newer });
    } else {
      const { documentId, revision, issues, engine } = reply;
      this.show({ result: { documentId, revision, issues, engine }, pending: newer, failed: false });
    }
    if (newer) this.schedule();
  }

  private fail(): void {
    this.close();
    this.show({ result: null, pending: false, failed: true });
  }
}

/** Runs the audit for the editor. The returned store only re-renders whoever subscribes to it. */
export function useEditAudit(input: {
  document: Document | undefined;
  assetHashes: readonly string[] | undefined;
  /** False while the inputs are still loading. */
  enabled: boolean;
  createWorker?: () => AuditWorker;
}): EditAuditStore {
  const { document, assetHashes, enabled } = input;
  const [client] = React.useState(() => new AuditClient());
  client.create = input.createWorker ?? createAuditWorker;

  React.useEffect(() => {
    const down = () => client.setPointerDown(true);
    const up = () => client.setPointerDown(false);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      client.close();
    };
  }, [client]);

  // A font that arrives changes what the same document measures.
  const [fontsRead, setFontsRead] = React.useState(0);
  React.useEffect(() => onFontKept(() => setFontsRead((value) => value + 1)), []);

  React.useEffect(() => {
    if (document && enabled) client.edit({ document, assetHashes });
  }, [client, document, assetHashes, enabled, fontsRead]);

  return client;
}
