// `components.width-variant.1` in the history: a changed axis is named before a version is brought back.
import { describe, expect, it } from "vitest";
import { fromJson, type Document } from "@layouthero/core";
import cases from "../../../../packages/core/src/__fixtures__/width-variant-cases.json";
import { compareRevisionDocuments } from "./history.ts";

function load(axis: boolean): Document {
  const raw = structuredClone(cases.drawn[0]!.document) as unknown as { component_sets: { width_axis?: string }[] };
  if (!axis) delete raw.component_sets[0]!.width_axis;
  return fromJson(JSON.stringify(raw));
}

describe("the history comparison and a set that follows the width", () => {
  it("names the axis that changed", () => {
    const comparison = compareRevisionDocuments({ revision: 2, document: load(true) }, { revision: 1, document: load(false) });
    expect(comparison.sameContent).toBe(false);
    expect(comparison.changed).toEqual(["zestaw Button (zmienia się z szerokością: Size → brak)"]);
  });

  it("names a set that is gone or comes back", () => {
    const without = { ...load(true) };
    delete without.component_sets;
    const comparison = compareRevisionDocuments({ revision: 2, document: load(true) }, { revision: 1, document: without });
    expect(comparison.onlyCurrent).toEqual(["zestaw Button"]);
  });
});
