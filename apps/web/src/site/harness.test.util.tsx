// Test harness of the site dialogs: a real document store, applied as the editor applies, and an in-memory asset shelf.
import * as React from "react";
import { DocumentStore, createOwnerActor, snapshotView, type Component, type Document, type Operation } from "@layouthero/core";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import type { CanvasBatch } from "../canvas/types.ts";
import type { LoadedAsset, ProjectAssetDraft } from "../storage/types.ts";
import { documentOf, layer } from "../test/realDoc.ts";

export function walk(components: Component[] = []): Document {
  const document = documentOf("Walk", [
    [layer("frame", "Start", [0, 0, 390, 700])],
    [
      layer("frame", "Cover", [0, 0, 600, 300]),
      layer("frame", "Secret", [700, 0, 200, 200], { semantic_role: "private" }),
      layer("frame", "Inside secret", [0, 0, 100, 100], { inside: "Secret" }),
      layer("frame", "Card", [20, 20, 100, 100], { inside: "Cover" }),
      layer("rect", "Box", [700, 300, 10, 10]),
    ],
  ], components);
  [document.manifest.pages[0]!.name, document.manifest.pages[1]!.name] = ["Start", "About us"];
  return document;
}

export function shelf() {
  const assets = new Map<string, LoadedAsset>();
  let count = 0;
  return {
    assets,
    load: async () => ({ ok: true as const, value: { assets: [...assets.values()], rejected: [] } }),
    save: async (draft: ProjectAssetDraft) => {
      const sha256 = String((count += 1)).padStart(64, "a");
      const asset = { sha256, bytes: draft.bytes, mimeType: draft.mimeType ?? "image/png", byteSize: draft.bytes.length } as unknown as LoadedAsset;
      assets.set(sha256, asset);
      return { ok: true as const, value: asset };
    },
  };
}

export function harness(initial: Document) {
  const store = new DocumentStore({ document: initial, defaultActor: createOwnerActor("owner-1") });
  const batches: CanvasBatch[] = [];
  let show: (document: Document) => void = () => {};
  const refresh = () => show(snapshotView(store.getSnapshot()));
  const onApply = (batch: CanvasBatch) => {
    batches.push(batch);
    const result = applyCanvasCommand(store, batch);
    if (result.ok) refresh();
    return result;
  };
  /** A change from outside the window: an undo, an agent, the cloud. */
  const outside = (...operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
    refresh();
  };
  function Live({ children }: { children: (document: Document) => React.ReactNode }) {
    const [document, setDocument] = React.useState<Document>(() => snapshotView(store.getSnapshot()));
    show = setDocument;
    return <>{children(document)}</>;
  }
  return { store, batches, onApply, outside, refresh, Live, operations: () => batches.flatMap((batch) => batch.operations) };
}
