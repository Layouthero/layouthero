// V5-F05 (0.3.2): a style or a mode that a published release uses is not deleted, in both cores; see
// `release_uses_parity.rs`. Releases are hashed, so they are never patched.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, toJson, type Operation } from "./index";

const file = JSON.parse(readFileSync(new URL("./__fixtures__/release-uses-parity.json", import.meta.url), "utf8")) as {
  release: string;
  document: unknown;
  refused: { code: string; operations: unknown[] }[];
  allowed: unknown[];
};

const store = () => {
  const read = parseDocumentJson(JSON.stringify(file.document));
  if (!read.ok) throw read.error;
  return new DocumentStore({ document: read.value });
};
const apply = (on: DocumentStore, listed: unknown[]) =>
  on.applyBatch({ expected_revision: on.getRevision(), operations: (listed as { id: string }[]).map((raw) => ({ ...raw, id: parseId(raw.id) }) as unknown as Operation) });

describe("what a published release uses", () => {
  it.each(file.refused.map((entry) => [JSON.stringify(entry.operations), entry] as const))("is not deleted by %s", (_, entry) => {
    const on = store();
    const before = toJson(on.getDocument());
    const applied = apply(on, entry.operations);
    expect(applied.ok ? "applied" : applied.error.code).toBe(entry.code);
    if (applied.ok) return;
    expect(applied.error.message).toContain(file.release);
    expect(applied.error.details).toMatchObject({ release: file.release });
    expect(toJson(on.getDocument())).toBe(before);
  });

  it("leaves the rest free to delete", () => {
    expect(apply(store(), file.allowed).ok).toBe(true);
  });
});
