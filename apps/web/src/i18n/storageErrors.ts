import { missingFeatures } from "../storage/serialization.ts";
import { translateNow } from "./index.ts";
import type { MessageKey } from "./index.ts";

/**
 * Polish user message for a storage error code (UI layer only: the storage API, its error codes
 * and its developer messages are unchanged). The raw `message` stays available for a technical
 * disclosure; it is never the text a user has to read.
 */
const STORAGE_ERROR_KEYS: Record<string, MessageKey> = {
  VALIDATION: "projects.err.nieprawidloweDaneProjektu",
  NOT_FOUND: "app.error.notFound",
  REVISION_CONFLICT: "projects.err.projektZostalZmienionyWInnym",
  TAB_CONFLICT: "projects.err.innaKartaJuzEdytujeTen",
  UNSAVED_CHANGES: "storage.err.unsavedChanges",
  QUOTA_EXCEEDED: "projects.err.przekroczonoLimitMagazynuLokalnegoUsun",
  INDEXEDDB_UNAVAILABLE: "projects.err.bazaDanychLokalnejNieJest",
  DB_BLOCKED: "projects.err.bazaDanychJestZablokowanaPrzez",
  DB_NEWER: "storage.err.newerDatabase",
  CORRUPTED_DATA: "projects.err.daneProjektuSaUszkodzoneUzyj",
  TRANSACTION_ABORTED: "projects.err.operacjaZostalaPrzerwanaSprobujPonownie",
  IO_FAILURE: "projects.err.bladOdczytuZapisuBazyDanych",
  SECURITY_VIOLATION: "projects.err.odrzucanoTrescWykrytoNiedozwolonyToken",
  UNSUPPORTED_NEWER_FORMAT: "projects.err.plikUtworzonyWNowszejWersji",
};

export function storageErrorMessage(error: { code: string; details?: unknown }): string {
  const message = translateNow(STORAGE_ERROR_KEYS[error.code] ?? "projects.err.wystapilBladMagazynuLokalnego");
  const features = error.code === "UNSUPPORTED_NEWER_FORMAT" ? missingFeatures(error.details) : [];
  if (features.length === 0) return message;
  return `${message} ${translateNow("projects.err.missingFeatures", { features: features.join(", ") })}`;
}
