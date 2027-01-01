import { describe, expect, it } from "vitest";
import { planClipboardPaste, serializeClipboard, type Document, type Node } from "./index";
import { parseId } from "./index";

const node = (id: string, link?: string): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {},
  semantic_role: null, ...(link ? { link: { to: link } } : {}),
});

const doc = (docId: string, projectId: string, nodes: Node[]): Document => ({
  manifest: {
    format_version: 1, document_id: parseId(docId), project_id: parseId(projectId), title: "t",
    created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z",
    pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});

describe("paste of large pages", () => {
  it("builds the known set once: 2,000 pasted layers into 10,000 take under twice the time without links", () => {
    const sourceIds = Array.from({ length: 2000 }, (_, i) => `src-${i}`);
    const target = doc("target-doc", "target-proj", Array.from({ length: 10000 }, (_, i) => node(`tgt-${i}`)));
    const time = (withLinks: boolean): number => {
      const source = doc("source-doc", "source-proj", sourceIds.map((id) => node(id, withLinks ? "node:gone" : undefined)));
      const payload = serializeClipboard(source, "page-1", sourceIds);
      const run = () => planClipboardPaste({ document: target, pageId: "page-1", payload, idFactory: (() => { let n = 0; return () => ({ value: `copy-${n++}` }); })() });
      run(); // warm up
      let best = Infinity;
      for (let i = 0; i < 3; i += 1) {
        const start = performance.now();
        const result = run();
        best = Math.min(best, performance.now() - start);
        expect(result.ok, result.ok ? "" : result.message).toBe(true);
      }
      return best;
    };
    const without = time(false);
    const linked = time(true);
    expect(linked).toBeLessThan(without * 2);
  });
});
