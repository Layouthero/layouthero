import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  componentSetsIssue,
  computeRequiredFeatures,
  fromJson,
  memberForWidth,
  parseId,
  toJson,
  validate,
  widthValue,
  type ComponentSet,
  type Document,
  type Operation,
} from "./index";

// The shared cases of `components.width-variant.1`; the Rust core reads the same file.
const cases = JSON.parse(readFileSync(new URL("./__fixtures__/width-variant-cases.json", import.meta.url), "utf8")) as {
  match: { name: string; values: string[]; range: string; value: string | null }[];
  validation: { name: string; width_axis: string; error: string | null }[];
  member: { name: string; component: string; range: string; expected: string | null }[];
};
const load = (): Document => fromJson(readFileSync(new URL("./__fixtures__/v41-component-sets/states.json", import.meta.url), "utf8"));
const setOf = (document: Document): ComponentSet => document.component_sets![0]!;
const update = (store: DocumentStore, patch: Extract<Operation, { kind: "UpdateComponentSet" }>["patch"], confirm?: true) =>
  store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: [{ kind: "UpdateComponentSet", id: parseId("buttons"), patch, ...(confirm ? { confirm } : {}) }] });

describe("width-variant-cases.json", () => {
  it.each(cases.match)("matches $name", ({ values, range, value }) => {
    expect(widthValue(values, range)).toBe(value);
  });

  it.each(cases.validation)("allows as width axis: $name", ({ width_axis, error }) => {
    const document = load();
    const issue = componentSetsIssue([{ ...setOf(document), width_axis }], document.components);
    if (error === null) expect(issue).toBeNull();
    else expect(issue).toContain(error);
  });

  it.each(cases.member)("chooses $name", ({ component, range, expected }) => {
    expect(memberForWidth({ ...setOf(load()), width_axis: "Size" }, component, range)).toBe(expected);
  });

  it("chooses nothing for a set that does not follow the width", () => {
    expect(memberForWidth(setOf(load()), "ps", "Large")).toBeNull();
  });
});

describe("the width axis of a set", () => {
  it("is set by one command, names the feature, is kept in the file and taken away by null", () => {
    const store = new DocumentStore({ document: load() });
    expect(computeRequiredFeatures(store.getDocument())).not.toContain("components.width-variant.1");
    expect(update(store, { width_axis: "Size" }).ok).toBe(true);
    const document = store.getDocument();
    expect(validate(document).ok).toBe(true);
    expect(computeRequiredFeatures(document)).toContain("components.width-variant.1");
    expect(setOf(fromJson(toJson(document))).width_axis).toBe("Size");
    expect(update(store, { width_axis: null }).ok).toBe(true);
    expect(setOf(store.getDocument())).not.toHaveProperty("width_axis");
    expect(store.undo().ok).toBe(true);
    expect(setOf(store.getDocument()).width_axis).toBe("Size");
  });

  it("follows a new name of its axis and goes with the axis", () => {
    const store = new DocumentStore({ document: load() });
    expect(update(store, { width_axis: "Size" }).ok).toBe(true);
    const [tone, size] = setOf(store.getDocument()).axes;
    expect(update(store, { axes: [tone!, { ...size!, name: "Room" }], members: setOf(store.getDocument()).members }).ok).toBe(true);
    expect(setOf(store.getDocument()).width_axis).toBe("Room");
    const members = setOf(store.getDocument()).members.filter((member) => member.values[1] === "Small").map((member) => ({ ...member, values: [member.values[0]!] }));
    // The variants that go take values kept for them: agreed with `confirm`, as for any axis.
    const result = update(store, { axes: [tone!], members }, true);
    expect(result.ok ? "" : result.error.message).toBe("");
    expect(setOf(store.getDocument())).not.toHaveProperty("width_axis");
  });
});
