// `components.width-variant.1`: what carries a set that follows the width keeps it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  computeRequiredFeatures,
  createLibraryRelease,
  documentAtWidth,
  fromJson,
  parseId,
  planClipboardPaste,
  serializeClipboard,
  toJson,
  type Document,
  type Operation,
} from "./index";
import { setsInUse } from "./library";

const cases = JSON.parse(readFileSync(new URL("./__fixtures__/width-variant-cases.json", import.meta.url), "utf8")) as { drawn: { document: unknown }[] };
const load = (): Document => fromJson(JSON.stringify(cases.drawn[0]!.document));
const FEATURE = "components.width-variant.1";
const drawnAs = (document: Document) => documentAtWidth(document).manifest.pages[0]!.nodes.find((node) => node.id.value === "plain")!.component_ref!.value;

function apply(document: Document, ...operations: Operation[]): Document {
  const store = new DocumentStore({ document });
  for (const operation of operations) {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(result.error.message);
  }
  return store.getDocument();
}

describe("what carries a set that follows the width", () => {
  it("is pasted into another project with the axis", () => {
    const source = load();
    const payload = serializeClipboard(source, source.manifest.pages[0]!.id.value, ["plain"]);
    expect(payload.component_sets?.[0]?.width_axis).toBe("Size");
    const target: Document = {
      manifest: {
        format_version: 1, document_id: parseId("dst"), project_id: parseId("dst-proj"), title: "Dst",
        created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
        pages: [{ id: parseId("page-dst"), name: "Page", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 0,
      },
      tokens: [],
      components: [],
    };
    let next = 0;
    const planned = planClipboardPaste({ document: target, pageId: "page-dst", payload, idFactory: () => parseId(`new-${++next}`) });
    expect(planned.ok ? "" : JSON.stringify(planned)).toBe("");
    if (!planned.ok) return;
    const pasted = apply(target, ...planned.operations);
    expect(pasted.component_sets?.[0]?.width_axis).toBe("Size");
    expect(computeRequiredFeatures(pasted)).toContain(FEATURE);
    expect(fromJson(toJson(pasted)).component_sets?.[0]?.width_axis).toBe("Size");
  });

  it("is recorded in a release and drawn under its pin, whatever the set says now", () => {
    const document = load();
    const release = createLibraryRelease("1.0.0", document.components, null, document.component_sets);
    expect(release.component_sets?.[0]?.width_axis).toBe("Size");
    const pinned: Document = { ...document, library: { releases: [release], pin: "1.0.0" } };
    const cleared = apply(pinned, { kind: "UpdateComponentSet", id: parseId("buttons"), patch: { width_axis: null } });
    expect(setsInUse(cleared)[0]?.width_axis).toBe("Size");
    expect(drawnAs(cleared)).toBe("bp");
  });

  it("goes with its set", () => {
    const after = apply(load(), { kind: "DeleteComponentSet", id: parseId("buttons") });
    expect(computeRequiredFeatures(after)).not.toContain(FEATURE);
    expect(drawnAs(after)).toBe("bd");
  });

  it("goes with its axis", () => {
    const two = apply(load(), {
      kind: "UpdateComponentSet", id: parseId("buttons"),
      patch: {
        axes: [{ name: "Size", values: ["Desktop", "Phone"] }, { name: "Tone", values: ["a", "b"] }],
        members: [{ component_id: parseId("bd"), values: ["Desktop", "a"] }, { component_id: parseId("bp"), values: ["Phone", "b"] }],
      },
    });
    expect(two.component_sets![0]!.width_axis).toBe("Size");
    const after = apply(two, {
      kind: "UpdateComponentSet", id: parseId("buttons"),
      patch: { axes: [{ name: "Tone", values: ["a", "b"] }], members: [{ component_id: parseId("bd"), values: ["a"] }, { component_id: parseId("bp"), values: ["b"] }] },
      confirm: true,
    });
    expect(after.component_sets![0]!.width_axis).toBeUndefined();
    expect(computeRequiredFeatures(after)).not.toContain(FEATURE);
  });
});
