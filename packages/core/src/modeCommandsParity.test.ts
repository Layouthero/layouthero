// V5-F05 (0.3.2): both cores answer the same mode commands the same way; see `mode_commands_parity.rs`.
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, toJson, type Operation } from "./index";

interface Step {
  operations: unknown[];
  refused?: string;
  after?: unknown;
}
const path = new URL("./__fixtures__/mode-commands-parity.json", import.meta.url);
const file = JSON.parse(readFileSync(path, "utf8")) as { document: Record<string, unknown>; steps: Step[] };

/** The fixture writes ids as texts, as a project file does; the ids of modes are texts everywhere. */
const ID_KEYS = new Set(["id", "before", "node_id", "token_id", "collection", "alias"]);
function withIds(value: unknown, key = ""): unknown {
  if (key === "modes" || key === "mode_values") return value;
  if (typeof value === "string") return ID_KEYS.has(key) || key === "ids" ? parseId(value) : value;
  if (Array.isArray(value)) return value.map((item) => withIds(item, key));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, withIds(item, name)]));
}

/** What the commands for modes may change. */
function seen(store: DocumentStore) {
  const written = JSON.parse(toJson(store.getDocument())) as { tokens: unknown; token_collections?: unknown; manifest: { pages: { modes?: unknown; nodes: { id: string; modes?: unknown }[] }[] } };
  const page = written.manifest.pages[0]!;
  return { tokens: written.tokens, collections: written.token_collections ?? null, page: page.modes ?? null, layers: Object.fromEntries(page.nodes.map((node) => [node.id, node.modes ?? null])) };
}

describe("the mode commands of the fixture", () => {
  it("answer as the fixture says", () => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    for (const [index, step] of file.steps.entries()) {
      const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: withIds(step.operations) as Operation[] });
      const at = `step ${index}: ${JSON.stringify(step.operations)}`;
      if (step.refused) {
        expect(applied.ok ? "applied" : applied.error.code, at).toBe(step.refused);
        continue;
      }
      expect(applied.ok ? "" : applied.error.message, at).toBe("");
      if (process.env.WRITE_PARITY) step.after = seen(store);
      expect(seen(store), at).toEqual(step.after);
    }
    if (process.env.WRITE_PARITY) writeFileSync(path, `${JSON.stringify(file, null, 1)}\n`);
  });
});
