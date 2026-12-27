import { describe, expect, it } from "vitest";
import { parseId, validateDocumentSlots, type Document, type Node } from "./index";

const node = (id: string, kind: Node["kind"], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  ...extra,
});

describe("checking the content of slots", () => {
  it("reads the layers of the document once, however many instances have content", () => {
    const items = Array.from({ length: 200 }, (_, index) => node(`item-${index}`, "rect"));
    const lists = [0, 1, 2, 3].map((at) => node(`list-${at}`, "instance", { component_ref: parseId("card"), children: items.slice(at * 50, at * 50 + 50).map((item) => item.id) }));
    let reads = 0;
    const page = { id: parseId("page-1"), name: "Page", ordered_root_ids: [], get nodes() { reads += 1; return [...lists, ...items]; } };
    const document = {
      manifest: { pages: [page] },
      tokens: [],
      components: [
        { id: parseId("card"), name: "Card", root_node_id: parseId("card-root"), overrides_whitelist: [], nodes: [node("card-root", "frame")], slots: [{ name: "content", node_id: parseId("card-root"), allowed_kinds: ["rect"] }] },
      ],
    } as unknown as Document;
    expect(validateDocumentSlots(document)).toEqual({ ok: true });
    // Once to walk the instances and once for the index.
    expect(reads).toBeLessThan(5);
  });
});
