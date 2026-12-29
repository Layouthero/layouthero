import {
  CommandError,
  type ApplyResult,
  type CommandResult,
  type DocumentStore,
  type Operation,
  type PreviewResult,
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
/** A refusal over a locked layer that no operation names, one above or inside a chosen layer, gets its name. */
function namingLocked<T>(store: DocumentStore, operations: readonly Operation[], result: CommandResult<T>): CommandResult<T> {
  if (result.ok || result.error.code !== "LOCKED") return result;
  const details = (result.error.details ?? {}) as { id?: unknown };
  if (operations.some((operation) => "id" in operation && operation.id.value === details.id)) return result;
  const { manifest, components } = store.getSnapshot();
  const node = [...manifest.pages, ...components].flatMap((place) => place.nodes).find((entry) => entry.id.value === details.id);
  return node ? { ok: false, error: new CommandError("LOCKED", result.error.message, { ...details, locked_name: node.name }) } : result;
}

export function previewCanvasCommand(
  store: DocumentStore,
  batch: CanvasBatch,
): CommandResult<PreviewResult> {
  return localizeCommandResult(namingLocked(store, batch.operations, store.previewBatch({
    expected_revision: batch.expected_revision,
    operations: batch.operations,
    idempotency_key: batch.idempotency_key,
  })));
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
  return localizeCommandResult(namingLocked(store, batch.operations, batch.join_step === undefined ? store.applyBatch(applied) : store.applyToStep(applied, batch.join_step)));
}
