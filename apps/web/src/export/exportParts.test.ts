import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { assetPart, documentShell, nodeParts, NODES_PER_PART, pdfPart, postParts, withNodes, type ExportPart } from "./exportParts.ts";

function rect(id: string): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [100, 100], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  };
}

function doc(count: number): Document {
  const nodes = Array.from({ length: count }, (_, i) => rect(`n${i}`));
  const page = (id: string, list: Node[]) => ({ id: parseId(id), name: id, nodes: list, ordered_root_ids: list.map((n) => n.id) });
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "Parts",
      created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
      pages: [page("other", [rect("elsewhere")]), page("page-1", nodes)], active_branch: null, revision: 3,
    },
    tokens: [], components: [],
  };
}

describe("PF23 export job in parts", () => {
  it("the worker gets the exported page back whole and in order, and no other page", async () => {
    const document = doc(NODES_PER_PART * 2 + 7);
    const shell = documentShell(document, "page-1");
    expect(shell.manifest.pages.map((page) => page.nodes.length)).toEqual([0]);
    const got: Node[] = [];
    const sizes: number[] = [];
    const done = await postParts(
      nodeParts(document, "page-1"),
      (part) => { sizes.push(part.nodes!.length); got.push(...part.nodes!); },
      () => true,
    );
    expect(done).toBe(true);
    expect(sizes).toEqual([NODES_PER_PART, NODES_PER_PART, 7]);
    const joined = withNodes(shell, got);
    expect(joined).toEqual({ ...document, manifest: { ...document.manifest, pages: [document.manifest.pages[1]] } });
    // The caller's document is not touched.
    expect(document).toEqual(doc(NODES_PER_PART * 2 + 7));
  });

  it("a page that does not exist gives no parts, so the worker reports it as the main thread does", () => {
    const document = doc(1);
    expect(documentShell(document, "gone").manifest.pages).toEqual([]);
    expect(nodeParts(document, "gone")).toEqual([]);
  });

  it("files are handed over as one copy and the caller keeps its own bytes", () => {
    const bytes = new Uint8Array([1, 2, 3, 4]).subarray(1, 3);
    for (const make of [assetPart({ sha256: "a", mimeType: "image/png", bytes }), pdfPart({ png: bytes, widthPx: 1, heightPx: 1 })]) {
      const { part, transfer } = make();
      const copy = (part.asset?.bytes ?? part.pdfPage?.png)!;
      expect([...copy]).toEqual([2, 3]);
      expect(transfer).toEqual([copy.buffer]);
      expect(copy.buffer).not.toBe(bytes.buffer);
    }
    expect([...bytes]).toEqual([2, 3]);
  });

  it("gives the page its turn while posting, and posts nothing after a cancel", async () => {
    let clock = 0;
    let alive = true;
    let turns = 0;
    const posted: number[] = [];
    const parts = [0, 1, 2, 3, 4].map((n) => () => ({ part: { nodes: [rect(`n${n}`)] } satisfies ExportPart, transfer: [] }));
    const run = postParts(parts, () => { posted.push(posted.length); clock += 5; }, () => alive, () => clock);
    // Two parts of 5 ms fill the first slice; the rest waits for the page.
    expect(posted).toHaveLength(2);
    setTimeout(() => { turns += 1; alive = false; }, 0);
    expect(await run).toBe(false);
    expect(turns).toBe(1);
    expect(posted.length).toBeLessThan(5);
  });
});
