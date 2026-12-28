/** AI13 / AI14 test fixture: a Forma-like page on the real engine, and a host for the panel. */
import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { DocumentStore, FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import type { CanvasBatch } from "../canvas/types.ts";
import { EditAuditPanel } from "./EditAuditPanel.tsx";
import { useEditAudit, type AuditWorker } from "./useEditAudit.ts";
import { layoutOnlyEngine } from "../canvas/layoutProjections.ts";
import { createAuditHost, type AuditRequest } from "./editAuditProtocol.ts";

export const wasmPath = path.resolve(process.cwd(), "../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
export const loadEngine = () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));

function node(id: string, kind: Node["kind"], parent: string | null, geometry: [number, number, number, number], extra: Partial<Node> = {}): Node {
  const [x, y, width, height] = geometry;
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {},
    semantic_role: null, ...extra,
  };
}

const text = (characters: string) => ({ characters, font_size: 16, font_id: "inter-regular-4.0" });

function formaDocument(): Document {
  const ink = { kind: "solid" as const, r: 20, g: 20, b: 20, a: 255 };
  const hero = node("hero", "frame", null, [0, 0, 390, 300], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  const header = node("header", "text", "hero", [16, 20, 300, 40], { paint: ink, text: text("Forma") });
  const description = node("description", "text", "hero", [16, 72, 300, 40], { paint: ink, text: text("A fixed description") });
  hero.children = [header.id, description.id];
  const other = node("other", "frame", null, [600, 0, 390, 200], { paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 } });
  const faint = node("faint", "text", "other", [16, 20, 300, 24], {
    paint: { kind: "solid", r: 200, g: 200, b: 200, a: 255 }, text: text("Faint"),
  });
  other.children = [faint.id];
  const page = (id: string, nodes: Node[]) => ({
    id: parseId(id), name: id, nodes, ordered_root_ids: nodes.filter((n) => !n.parent_id).map((n) => n.id),
  });
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-ai13"), project_id: parseId("proj-ai13"), title: "Forma",
      created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
      pages: [
        page("home", [hero, header, description, other, faint]),
        page("about", [node("about-frame", "frame", null, [0, 0, 100, 100])]),
      ],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as Document;
}

/** The real worker code on this thread: messages are copied and delivered in later tasks, in order. */
export function inProcessWorker(): AuditWorker & { received: AuditRequest[]; terminated: boolean } {
  let open = true;
  const handle = createAuditHost(
    (reply) => {
      const copy = structuredClone(reply);
      setTimeout(() => open && worker.onmessage?.({ data: copy }), 0);
    },
    async () => layoutOnlyEngine(await loadEngine()),
  );
  const worker: AuditWorker & { received: AuditRequest[]; terminated: boolean } = {
    received: [],
    terminated: false,
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message) {
      const copy = structuredClone(message);
      worker.received.push(copy);
      setTimeout(() => open && void handle(copy), 0);
    },
    terminate() {
      open = false;
      worker.terminated = true;
    },
  };
  return worker;
}

export function setup() {
  const store = new DocumentStore({ document: formaDocument() });
  const edit = (id: string, patch: object) => {
    const applied = applyCanvasCommand(store, {
      expected_revision: store.getDocument().manifest.revision,
      operations: [{ kind: "UpdateNode", id: { value: id }, patch }],
    });
    if (!applied.ok) throw new Error(applied.error.message);
    return store.getSnapshot() as Document;
  };
  const tall = () => edit("header", { geometry: { x: 16, y: 20, width: 300, height: 80, rotation: 0 } });
  return { store, edit, tall };
}

/** The panel wired like the editor: the document follows the store. */
export function hostFor(
  store: DocumentStore,
  onCommand: (batch: CanvasBatch) => ReturnType<typeof applyCanvasCommand>,
  createWorker: () => AuditWorker = inProcessWorker,
) {
  const host = { rerender: () => {} };
  const Host: React.FC = () => {
    const [, setTick] = React.useState(0);
    host.rerender = () => setTick((tick) => tick + 1);
    // The editor hands out the store's snapshot, which shares what an edit did not touch.
    const document = store.getSnapshot() as Document;
    const audit = useEditAudit({ document, assetHashes: undefined, enabled: true, createWorker });
    return (
      <EditAuditPanel
        store={audit}
        document={document}
        pageId="home"
        onSelect={() => {}}
        loadRenderer={loadEngine}
        onCommand={(batch) => {
          const done = onCommand(batch);
          host.rerender();
          return done;
        }}
      />
    );
  };
  return { host, Host };
}
