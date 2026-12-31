// What the tests of the step that keeps sizes at every width share: the editor's way of sending a command on, and the
// boxes of a screen at a width.
import type { Document, DocumentStore } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { projectWith, withRangeSizes } from "./rangeKeep.ts";
import { widthViewDocument } from "./widthViews.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export const doc = (store: DocumentStore) => store.getDocument() as Document;
export const projector = projectWith;

type Made = { ok: true; batch: CanvasBatch } | { ok: false; message: string };

/** One command on the screen as it stands, sent on as the editor does it. */
export function send(renderer: RustRenderer, store: DocumentStore, command: (document: Document, scene: readonly SceneBox[]) => Made): void {
  const project = projector(renderer);
  const document = doc(store);
  const scene = project(document);
  const made = command(document, scene);
  if (!made.ok) throw new Error(made.message);
  const sent = store.applyBatch(withRangeSizes(document, F.editorBatch(document, made.batch, scene), project, scene));
  if (!sent.ok) throw new Error(`${sent.error.code} ${sent.error.message}`);
}

/** The boxes of `ids` with the screen `screen` this wide, counted from the screen. */
export function seen(renderer: RustRenderer, document: Document, width: number, ids: readonly string[], screen = "screen") {
  const boxes = projector(renderer)(widthViewDocument(document, "pg", screen, width)!);
  return Object.fromEntries(ids.map((id) => {
    const box = boxes.find((item) => item.id === id);
    return [id, box ? [box.x, box.y, box.width, box.height].map((value) => Math.round(value * 10) / 10) : null];
  }));
}
