import type {
  ApplyResult,
  CommandResult,
  DocumentStore,
  PreviewResult,
} from "@layouthero/core";
import { localizeCommandResult } from "../i18n/commandErrors.ts";
import type { CanvasBatch } from "./types.ts";

/**
 * Later project-session owner (M1-07, not this module) connects the canvas like this:
 *
 *   const store = new DocumentStore({ document: openedDocument });
 *   <Design
 *     document={store.getDocument()}
 *     pageId={pageId}
 *     onPreview={(batch) => previewCanvasCommand(store, batch)}
 *     onCommand={(batch) => {
 *       const result = applyCanvasCommand(store, batch);
 *       if (result.ok) replaceDocument(store.getDocument());
 *       return result;
 *     }}
 *   />
 *
 * `replaceDocument` publishes `store.getDocument()` back into React.
 * This module does not call IndexedDB. A successful command is not a save.
 */
export function previewCanvasCommand(
  store: DocumentStore,
  batch: CanvasBatch,
): CommandResult<PreviewResult> {
  return localizeCommandResult(store.previewBatch({
    expected_revision: batch.expected_revision,
    operations: batch.operations,
    idempotency_key: batch.idempotency_key,
  }));
}

export function applyCanvasCommand(
  store: DocumentStore,
  batch: CanvasBatch,
): CommandResult<ApplyResult> {
  const applied = {
    expected_revision: batch.expected_revision,
    operations: batch.operations,
    idempotency_key: batch.idempotency_key,
  };
  return localizeCommandResult(batch.join_step === undefined ? store.applyBatch(applied) : store.applyToStep(applied, batch.join_step));
}
