import { describe, expect, it } from "vitest";
import { storageErrorMessage } from "./storageErrors.ts";
import { pl } from "./pl.ts";
import type { StorageErrorCode } from "../storage/types.ts";

const CODES: StorageErrorCode[] = [
  "VALIDATION", "NOT_FOUND", "REVISION_CONFLICT", "TAB_CONFLICT", "UNSAVED_CHANGES", "QUOTA_EXCEEDED",
  "TRANSACTION_ABORTED", "CORRUPTED_DATA", "INDEXEDDB_UNAVAILABLE", "DB_BLOCKED", "SECURITY_VIOLATION",
  "UNSUPPORTED_NEWER_FORMAT", "IO_FAILURE",
];

describe("storageErrorMessage", () => {
  it("maps every storage error code to a Polish message and never echoes the developer text", () => {
    const seen = new Set<string>();
    for (const code of CODES) {
      const text = storageErrorMessage({ code, message: "Stored brief of x is invalid (developer English)" } as never);
      expect(text, code).not.toMatch(/Stored brief|developer English/);
      expect(text, code).toMatch(/[ąćęłńóśźż]|[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+ /);
      expect(Object.values(pl)).toContain(text);
      seen.add(text);
    }
    // Distinct causes keep distinct texts (only a few codes may share one).
    expect(seen.size).toBeGreaterThanOrEqual(10);
  });
  it("falls back to a generic Polish message for an unknown code", () => {
    expect(storageErrorMessage({ code: "FUTURE_CODE" })).toBe(pl["projects.err.wystapilBladMagazynuLokalnego"]);
  });
});
