// V5-E03: `document.script_fonts.emoji` (`text.emoji.1`) and the operation that sets it.
import { describe, expect, it } from "vitest";

import {
  computeRequiredFeatures,
  DocumentStore,
  FORMAT_VERSION,
  fromJson,
  parseId,
  semanticSnapshotJson,
  toJson,
  validateStrict,
  type Document,
} from "./index";

const plain = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION,
    document_id: parseId("doc-1"),
    project_id: parseId("proj-1"),
    title: "Test",
    created_at: "2026-12-17T00:00:00Z",
    updated_at: "2026-12-17T00:00:00Z",
    pages: [{ id: parseId("page-1"), name: "Home", nodes: [], ordered_root_ids: [] }],
    active_branch: null,
    revision: 1,
  },
  tokens: [],
  components: [],
});

function store() {
  return new DocumentStore({ document: plain() });
}

const set = (target: DocumentStore, emoji: boolean) =>
  target.applyBatch({ expected_revision: target.getRevision(), operations: [{ kind: "SetFallbackFonts", emoji }] });

describe("color emoji of a document", () => {
  it("is off without the key, and the file does not change", () => {
    const document = plain();
    expect(toJson(document)).not.toContain("script_fonts");
    expect(computeRequiredFeatures(document)).not.toContain("text.emoji.1");
  });

  it("is set in one undo step, names the feature and reads back", () => {
    const target = store();
    const before = toJson(target.getDocument());
    const applied = set(target, true);
    expect(applied.ok).toBe(true);
    expect(target.getDocument().script_fonts).toEqual({ emoji: true });
    expect(computeRequiredFeatures(target.getDocument())).toContain("text.emoji.1");
    const written = toJson(target.getDocument());
    expect(toJson(fromJson(written))).toBe(written);
    expect(semanticSnapshotJson(target.getDocument())).toContain('"script_fonts":{"emoji":true}');
    expect(validateStrict(target.getDocument()).ok).toBe(true);
    expect(target.undo().ok).toBe(true);
    const stamps = /"(revision|updated_at)":("[^"]*"|\d+)/g;
    expect(toJson(target.getDocument()).replace(stamps, "")).toBe(before.replace(stamps, ""));
    expect(target.redo().ok).toBe(true);
    expect(target.getDocument().script_fonts).toEqual({ emoji: true });
  });

  it("is taken away again, key and all", () => {
    const target = store();
    set(target, true);
    expect(set(target, false).ok).toBe(true);
    expect(target.getDocument().script_fonts).toBeUndefined();
    expect(toJson(target.getDocument())).not.toContain("script_fonts");
  });

  it("refuses anything but the one switch, with everything beside it", () => {
    const target = store();
    const refused = target.applyBatch({
      expected_revision: target.getRevision(),
      operations: [{ kind: "SetFallbackFonts", emoji: true }, { kind: "SetFallbackFonts", emoji: "yes" as never }],
    });
    expect(refused.ok).toBe(false);
    expect(target.getDocument().script_fonts).toBeUndefined();
    for (const bad of [null, [], {}, { emoji: false }, { emoji: 1 }, { emoji: true, cjk: "zh-Hans" }]) {
      expect(validateStrict({ ...plain(), script_fonts: bad } as never).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});
