// V5-F05 (0.3.1): both cores answer the same batches the same way; see `token_library_parity.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, validate, type Operation } from "./index";

interface Step {
  operations: unknown[];
  refused?: string;
  added?: string[];
  modified?: string[];
  removed?: string[];
  tokens?: string[];
  collections?: string[];
}
const file = JSON.parse(readFileSync(new URL("./__fixtures__/token-library-parity.json", import.meta.url), "utf8")) as { document: Record<string, unknown>; steps: Step[]; refused_documents: { why: string; token_collections: unknown[] }[] };

/** The fixture writes ids as texts, as a project file does. */
const ID_KEYS = new Set(["id", "before", "node_id", "token_id", "collection"]);
function withIds(value: unknown, key = ""): unknown {
  if (typeof value === "string") return ID_KEYS.has(key) || key === "ids" ? parseId(value) : value;
  if (Array.isArray(value)) return value.map((item) => withIds(item, key));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, withIds(item, name)]));
}

const CODES: Record<string, string> = { TOKEN_NOT_FOUND: "NOT_FOUND", NODE_NOT_FOUND: "NOT_FOUND" };
const names = (ids: { value: string }[]) => ids.map((id) => id.value).sort();

describe("the command cases of the token library", () => {
  it("answer as the fixture says", () => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    for (const [index, step] of file.steps.entries()) {
      const batch = { expected_revision: store.getRevision(), operations: withIds(step.operations) as Operation[] };
      const preview = store.previewBatch(batch);
      const applied = store.applyBatch(batch);
      const at = `step ${index}: ${JSON.stringify(step.operations)}`;
      if (step.refused) {
        expect(applied.ok ? "applied" : (CODES[applied.error.code] ?? applied.error.code), at).toBe(step.refused);
        continue;
      }
      expect(applied.ok ? "" : applied.error.message, at).toBe("");
      if (!preview.ok) throw new Error(preview.error.message);
      const diff = preview.value.diff;
      expect({ added: names(diff.added_ids), modified: names(diff.modified_ids), removed: names(diff.removed_ids) }, at).toEqual({ added: step.added, modified: step.modified, removed: step.removed });
      const document = store.getDocument();
      if (step.tokens) expect(document.tokens.map((token) => token.id.value), at).toEqual(step.tokens);
      if (step.collections) expect((document.token_collections ?? []).map((item) => item.id.value), at).toEqual(step.collections);
    }
  });

  it("refuses a file in which a collection has an id that is taken", () => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    for (const refused of file.refused_documents) {
      const read = parseDocumentJson(JSON.stringify({ ...file.document, token_collections: refused.token_collections }));
      expect(read.ok ? "read" : read.error.code, refused.why).toBe("DUPLICATE_ID");
      const held = validate({ ...parsed.value, token_collections: withIds(refused.token_collections) as never });
      expect(held.ok ? "valid" : held.error.code, refused.why).toBe("DUPLICATE_ID");
    }
  });
});
