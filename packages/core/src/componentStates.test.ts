// V5-F06 (0.3.8): control states on one axis of a component set. Mirrors the Rust tests in
// `component_sets.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore, createLibraryRelease, libraryContentHash, packArchive, parseDocumentJson, parseId,
  planClipboardPaste, serializeClipboard, unpackArchiveBytes, toJson, type Document, type Operation,
} from "./index";
import { setsInUse } from "./library";

const fixtureText = readFileSync(new URL("./__fixtures__/v41-component-sets/sets.json", import.meta.url), "utf8");
const base = (): Record<string, unknown> => JSON.parse(fixtureText) as Record<string, unknown>;

/** The fixture set with the first axis given the states of a control. */
const withStates = (): Record<string, unknown> => {
  const doc = base();
  const set = (doc.component_sets as Array<Record<string, unknown>>)[0]!;
  const axes = set.axes as Array<Record<string, unknown>>;
  axes[0] = { name: "Tone", values: ["Primary", "Ghost", "Hover", "Focus"], states: { hover: "Hover", focus: "Focus" } };
  return doc;
};

const parse = (doc: Record<string, unknown>) => parseDocumentJson(JSON.stringify(doc));

describe("states on an axis of a set", () => {
  it("reads and writes states after switch_on, in the order hover, focus, pressed, disabled", () => {
    const parsed = parse(withStates());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw parsed.error;
    const axis = parsed.value.component_sets![0]!.axes[0]!;
    expect(axis.states).toEqual({ hover: "Hover", focus: "Focus" });
    // The order of the fields as the neighbours have it: name, values, switch_on, states.
    expect(Object.keys(axis)).toEqual(["name", "values", "states"]);
    expect(Object.keys(axis.states!)).toEqual(["hover", "focus"]);
    const written = toJson(parsed.value);
    const reparsed = parseDocumentJson(written);
    expect(reparsed.ok).toBe(true);
    if (reparsed.ok) expect(reparsed.value.component_sets).toEqual(parsed.value.component_sets);
  });

  it("keeps the bytes of a document without states, and declares the feature only when states are there", () => {
    const parsed = parseDocumentJson(fixtureText);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw parsed.error;
    expect(toJson(parsed.value)).toBe(fixtureText);
    expect(JSON.parse(toJson(parsed.value)).manifest.required_features).not.toContain("components.states.1");

    const withParsed = parse(withStates());
    expect(withParsed.ok).toBe(true);
    if (!withParsed.ok) throw withParsed.error;
    const declared = JSON.parse(toJson(withParsed.value)).manifest.required_features as string[];
    expect(declared).toContain("components.states.1");
    expect(declared).toContain("components.sets.1");
  });

  it("loses the feature again when the last axis with states goes", () => {
    const parsed = parse(withStates());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateComponentSet",
          id: parseId("buttons"),
          patch: {
            axes: [
              { name: "Tone", values: ["Primary", "Ghost", "Hover", "Focus"], states: {} },
              { name: "Size", values: ["Small", "Large"] },
            ],
          },
        } as Operation,
      ],
    });
    expect(applied.ok).toBe(true);
    expect(store.getDocument().component_sets![0]!.axes[0]!.states).toBeUndefined();
    expect(JSON.parse(toJson(store.getDocument())).manifest.required_features).not.toContain("components.states.1");
  });

  it("carries states on a clipboard paste between projects", () => {
    const source = parseDocumentJson(readFileSync(new URL("./__fixtures__/v41-component-sets/states.json", import.meta.url), "utf8"));
    expect(source.ok).toBe(true);
    if (!source.ok) throw source.error;
    const payload = serializeClipboard(source.value, "page-1", ["first"]);
    expect(payload.component_sets?.[0]?.axes[0]?.states).toEqual({ hover: "Hover", focus: "Focus" });
    const target: Document = {
      manifest: {
        format_version: 1, document_id: parseId("dst"), project_id: parseId("dst-proj"), title: "Dst",
        created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
        pages: [{ id: parseId("page-dst"), name: "Page", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 0,
      },
      tokens: [],
      components: [],
    };
    let next = 0;
    const planned = planClipboardPaste({
      document: target, pageId: "page-dst", payload,
      idFactory: () => ({ value: `set-${++next}` }),
      componentChoices: { ps: "keep-both", pl: "keep-both", gs: "keep-both", gl: "keep-both" },
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const store = new DocumentStore({ document: target });
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
    expect(applied.ok ? "" : applied.error.message).toBe("");
    expect(store.getDocument().component_sets?.[0]?.axes[0]?.states).toEqual({ hover: "Hover", focus: "Focus" });
  });

  it("records states in a release, keeps them under a pin, and only changes the hash when states are there", () => {
    const parsed = parseDocumentJson(fixtureText);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw parsed.error;
    const document = parsed.value;
    const set = document.component_sets![0]!;
    const withStates = structuredClone(set);
    withStates.axes[0]!.states = { hover: "Hover", focus: "Focus" };
    const release = createLibraryRelease("1.0.0", document.components, null, [withStates]);
    expect(release.component_sets?.[0]?.axes[0]?.states).toEqual({ hover: "Hover", focus: "Focus" });
    const pinned: Document = { ...document, library: { releases: [release], pin: "1.0.0" } };
    expect(setsInUse(pinned)[0]?.axes[0]?.states).toEqual({ hover: "Hover", focus: "Focus" });
    expect(libraryContentHash(document.components, [withStates])).not.toBe(libraryContentHash(document.components, [set]));
    // A set whose states were taken away hashes as it did before there were any.
    const store = new DocumentStore({ document: structuredClone(document) });
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{
        kind: "UpdateComponentSet", id: parseId("buttons"),
        patch: { axes: [{ name: "Tone", values: ["Primary", "Ghost"], states: {} }, { name: "Size", values: ["Small", "Large"] }] },
      } as Operation],
    });
    expect(applied.ok).toBe(true);
    expect(store.getDocument().component_sets![0]!.axes[0]!.states).toBeUndefined();
    expect(libraryContentHash(document.components, store.getDocument().component_sets!)).toBe(libraryContentHash(document.components, [set]));
  });

  it("keeps states through an archive round trip", async () => {
    const parsed = parseDocumentJson(readFileSync(new URL("./__fixtures__/v41-component-sets/states.json", import.meta.url), "utf8"));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw parsed.error;
    const packed = await packArchive({ document: parsed.value, assets: {}, manifest: { assets: {} } });
    expect(packed.ok).toBe(true);
    const unpacked = await unpackArchiveBytes(packed.bytes!);
    expect(unpacked.ok).toBe(true);
    expect((unpacked.archive?.document as Document | undefined)?.component_sets?.[0]?.axes[0]?.states).toEqual({ hover: "Hover", focus: "Focus" });
    expect(unpacked.archive?.manifest.required_features).toContain("components.states.1");
  });

  it.each([
    ["two axes with states", (doc: Record<string, unknown>) => {
      const set = (doc.component_sets as Array<Record<string, unknown>>)[0]!;
      const axes = set.axes as Array<Record<string, unknown>>;
      axes[1] = { name: "Size", values: ["Small", "Large", "Hover"], states: { hover: "Hover" } };
    }, "only one axis may have states"],
    ["an unknown key", (doc: Record<string, unknown>) => {
      const set = (doc.component_sets as Array<Record<string, unknown>>)[0]!;
      (set.axes as Array<Record<string, unknown>>)[0]!.states = { active: "Hover" };
    }, "unknown state 'active'"],
    ["a value the axis does not have", (doc: Record<string, unknown>) => {
      const set = (doc.component_sets as Array<Record<string, unknown>>)[0]!;
      (set.axes as Array<Record<string, unknown>>)[0]!.states = { hover: "Shiny" };
    }, "which the axis does not have"],
    ["one value for two states", (doc: Record<string, unknown>) => {
      const set = (doc.component_sets as Array<Record<string, unknown>>)[0]!;
      (set.axes as Array<Record<string, unknown>>)[0]!.states = { hover: "Hover", focus: "Hover" };
    }, "uses the value 'Hover' for two states"],
    ["an empty object", (doc: Record<string, unknown>) => {
      const set = (doc.component_sets as Array<Record<string, unknown>>)[0]!;
      (set.axes as Array<Record<string, unknown>>)[0]!.states = {};
    }, "states with no look"],
    ["the rest value used as a state", (doc: Record<string, unknown>) => {
      const set = (doc.component_sets as Array<Record<string, unknown>>)[0]!;
      (set.axes as Array<Record<string, unknown>>)[0]!.states = { hover: "Primary" };
    }, "rest value"],
  ])("refuses %s, naming the set and the axis by name", (_name, mutate, words) => {
    const doc = withStates();
    mutate(doc);
    const parsed = parse(doc);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) throw new Error("unreachable");
    expect(parsed.error.code).toBe("INVALID_FORMAT");
    expect((parsed.error.details as { context?: string } | undefined)?.context).toContain("component_sets");
    expect(parsed.error.message).toContain("Button");
    expect(parsed.error.message).toContain("'Tone'");
    expect(parsed.error.message).toContain(words);
    expect(parsed.error.message).not.toContain("'buttons'");
  });
});
