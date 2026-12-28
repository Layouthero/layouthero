import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, type Document } from "./index";

const A = "a".repeat(64);
const B = "b".repeat(64);

function store(): DocumentStore {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-25T00:00:00Z",
      updated_at: "2026-12-25T00:00:00Z",
      pages: [],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
  return new DocumentStore({ document });
}

const apply = (s: DocumentStore, operations: unknown[]) => s.applyBatch({ expected_revision: s.getRevision(), operations: operations as never });

describe("SetAnimatedPictures", () => {
  it("adds and removes, sorted, undoable, and adding one that is there changes nothing", () => {
    const s = store();
    expect(apply(s, [{ kind: "SetAnimatedPictures", add: [B, A] }]).ok).toBe(true);
    expect(s.getDocument().animated_pictures).toEqual([A, B]);
    expect(apply(s, [{ kind: "SetAnimatedPictures", add: [A] }]).ok).toBe(true);
    expect(s.getDocument().animated_pictures).toEqual([A, B]);
    expect(apply(s, [{ kind: "SetAnimatedPictures", remove: [A] }]).ok).toBe(true);
    expect(s.getDocument().animated_pictures).toEqual([B]);
    s.undo();
    expect(s.getDocument().animated_pictures).toEqual([A, B]);
    s.undo();
    expect(s.getDocument().animated_pictures).toEqual([A, B]);
    s.undo();
    expect(s.getDocument().animated_pictures).toBeUndefined();
  });

  it("refuses a string that is no SHA-256 and a list over the limit", () => {
    const s = store();
    expect(apply(s, [{ kind: "SetAnimatedPictures", add: ["nope"] }]).ok).toBe(false);
    expect(apply(s, [{ kind: "SetAnimatedPictures", add: Array.from({ length: 1001 }, (_, i) => String(i).padStart(64, "0")) }]).ok).toBe(false);
    expect(s.getDocument().animated_pictures).toBeUndefined();
  });
});
