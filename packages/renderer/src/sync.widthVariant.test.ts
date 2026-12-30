// `components.width-variant.1`: which variants a set has decides what the engine draws, so a change of a set alone
// has to reach the engine.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, fromJson, parseId } from "@layouthero/core";
import { diffDocuments } from "./sync.ts";

const cases = JSON.parse(readFileSync(new URL("../../core/src/__fixtures__/width-variant-cases.json", import.meta.url), "utf8")) as { drawn: { document: unknown }[] };

describe("a change of the width axis of a set", () => {
  it("is sent to the engine as a whole document", () => {
    const store = new DocumentStore({ document: fromJson(JSON.stringify(cases.drawn[0]!.document)) });
    const before = store.getDocument();
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateComponentSet", id: parseId("buttons"), patch: { width_axis: null } }] });
    expect(applied.ok).toBe(true);
    const without = store.getDocument();
    expect(diffDocuments(before, without).structural).toBe(true);
    // And back, as an undo does.
    expect(store.undo().ok).toBe(true);
    expect(diffDocuments(without, store.getDocument(), { sameRevision: true }).structural).toBe(true);
  });
});
