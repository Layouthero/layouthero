// brief.stateExceptions[]: additive, optional, gated by "brief.state-exceptions".
import { describe, expect, it } from "vitest";
import {
  BRIEF_STATE_EXCEPTIONS_FEATURE,
  addStateException,
  briefUsesStateExceptions,
  createEmptyBrief,
  createStarterBrief,
  isBriefDocument,
  listUnsupportedFeatures,
  packArchive,
  removeStateException,
  unpackArchiveBytes,
  validateBriefGraph,
  type BriefDocument,
} from "./index";

const document = {
  manifest: {
    format_version: 1,
    document_id: { value: "doc-1" },
    project_id: { value: "proj-1" },
    title: "Projekt",
    revision: 3,
    pages: [],
  },
  tokens: [],
  components: [],
};

async function pack(brief: unknown) {
  const packed = await packArchive({ document, assets: {}, manifest: { assets: {} }, brief });
  expect(packed.errors).toEqual([]);
  return packed;
}

describe("brief state exceptions", () => {
  it("adds an exception with reason, author and the resulting brief revision", () => {
    const base = createStarterBrief("X");
    const next = addStateException(base, { stateId: "screen-1:empty", reason: " Pusto nie dotyczy ", author: "local-owner" });
    expect(next.version).toBe(base.version + 1);
    expect(next.stateExceptions).toEqual([
      { stateId: "screen-1:empty", reason: "Pusto nie dotyczy", author: "local-owner", revision: next.version },
    ]);
    expect(base.stateExceptions).toBeUndefined();
    expect(validateBriefGraph(next).ok).toBe(true);
  });

  it("replaces an existing exception, rejects empty reason/author and unknown states", () => {
    const one = addStateException(createStarterBrief("X"), { stateId: "screen-1:empty", reason: "a", author: "o" });
    const two = addStateException(one, { stateId: "screen-1:empty", reason: "b", author: "o" });
    expect(two.stateExceptions).toHaveLength(1);
    expect(two.stateExceptions![0]).toMatchObject({ reason: "b", revision: two.version });
    expect(() => addStateException(one, { stateId: "screen-1:empty", reason: "  ", author: "o" })).toThrow();
    expect(() => addStateException(one, { stateId: "screen-1:empty", reason: "a", author: "" })).toThrow();
    expect(() => addStateException(one, { stateId: "nope", reason: "a", author: "o" })).toThrow(/Unknown state/);
  });

  it("removing the last exception drops the field again (round-trips to the old shape)", () => {
    const base = createStarterBrief("X");
    const withOne = addStateException(base, { stateId: "screen-1:empty", reason: "a", author: "o" });
    const removed = removeStateException(withOne, "screen-1:empty");
    expect("stateExceptions" in removed).toBe(false);
    expect(() => removeStateException(removed, "screen-1:empty")).toThrow();
  });

  it("flags an exception that points at a missing state", () => {
    const brief: BriefDocument = { ...createStarterBrief("X"), stateExceptions: [{ stateId: "ghost", reason: "r", author: "o", revision: 1 }] };
    const result = validateBriefGraph(brief);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "ORPHAN_REFERENCE" && i.entityId === "ghost")).toBe(true);
  });

  it("old briefs (no field) are valid and stay byte-identical through JSON", () => {
    const old = createStarterBrief("X");
    expect(isBriefDocument(old)).toBe(true);
    const text = JSON.stringify(old);
    expect(text).not.toContain("stateExceptions");
    expect(JSON.stringify(JSON.parse(text))).toBe(text);
    expect(isBriefDocument({ ...old, stateExceptions: "x" })).toBe(false);
    expect(isBriefDocument({ ...old, stateExceptions: [{ stateId: 1 }] })).toBe(false);
  });

  it("other brief edits keep the exceptions", () => {
    const withOne = addStateException(createStarterBrief("X"), { stateId: "screen-1:empty", reason: "a", author: "o" });
    expect(briefUsesStateExceptions(withOne)).toBe(true);
    expect(briefUsesStateExceptions(createStarterBrief("X"))).toBe(false);
    expect(briefUsesStateExceptions(createEmptyBrief("X"))).toBe(false);
  });

  it("archive: feature declared only when exceptions exist; old archives unchanged; older builds refuse", async () => {
    const plain = await pack(createStarterBrief("X"));
    expect(plain.archive?.manifest.required_features).toContain("brief.1");
    expect(plain.archive?.manifest.required_features).not.toContain(BRIEF_STATE_EXCEPTIONS_FEATURE);

    const brief = addStateException(createStarterBrief("X"), { stateId: "screen-1:empty", reason: "a", author: "o" });
    const packed = await pack(brief);
    expect(packed.archive?.manifest.required_features).toEqual(expect.arrayContaining(["brief.1", BRIEF_STATE_EXCEPTIONS_FEATURE]));
    const unpacked = await unpackArchiveBytes(packed.bytes!);
    expect(unpacked.errors).toEqual([]);
    expect(unpacked.archive?.brief).toEqual(brief);

    // This build supports the feature; a build that does not know it would list it as unsupported.
    expect(listUnsupportedFeatures([BRIEF_STATE_EXCEPTIONS_FEATURE])).toEqual([]);
    expect(listUnsupportedFeatures([BRIEF_STATE_EXCEPTIONS_FEATURE, "brief.state-exceptions-v2"])).toEqual(["brief.state-exceptions-v2"]);
  });
});
