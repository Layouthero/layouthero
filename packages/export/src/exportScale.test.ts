import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportReact } from "./index";

/** One column of `count` texts, the deepest shape a text looks up: itself and the frame above. */
function texts(count: number): Document {
  const layer = (id: string, over: Partial<Node>): Node =>
    ({
      id: parseId(id), kind: "text", name: id, parent_id: parseId("root"), children: [], visible: true, locked: false,
      geometry: { x: 0, y: 0, width: 100, height: 20, rotation: 0 }, layout: { kind: "none" },
      size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000], paint: { kind: "none" },
      asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
    }) as Node;
  const kids = Array.from({ length: count }, (_, index) => layer(`t${index}`, { text: { characters: "Hello", font_size: 16, font_id: "inter-regular-4.0" } } as Partial<Node>));
  const root = layer("root", {
    kind: "frame", parent_id: null, children: kids.map((kid) => kid.id), size_mode: ["fixed", "hug"],
    layout: { kind: "column", gap: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
  });
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [root, ...kids], ordered_root_ids: [root.id] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

/** The faster of two runs, so that one pause of the machine does not decide. */
function time(run: () => void): number {
  return Math.min(...[0, 1].map(() => {
    const start = performance.now();
    run();
    return performance.now() - start;
  }));
}

describe("export time grows with the number of texts, not with its square", () => {
  it.each([
    ["HTML", (document: Document) => exportHtml(document, { format: "html" })],
    ["React", (document: Document) => exportReact(document, { format: "react" })],
  ] as const)("%s", (name, write) => {
    const [small, large] = [texts(1_250), texts(5_000)];
    time(() => write(small));
    const [first, second] = [time(() => write(small)), time(() => write(large))];
    console.log(`${name}: 1,250 texts ${first.toFixed(0)} ms, 5,000 texts ${second.toFixed(0)} ms, factor ${(second / first).toFixed(1)}`);
    // Four times the texts: about 4 when linear, about 16 when every text reads every layer.
    expect(second / first).toBeLessThan(8);
  }, 600_000);
});

describe("what the page asks of all layers is read once", () => {
  it("whether anything is a percent of a main frame, for a page of many frames", () => {
    const count = 200;
    const document = texts(count);
    const page = document.manifest.pages[0]!;
    // Every layer a main frame of its own, and one that only says how often it was asked.
    const frames = page.nodes.slice(1).map((node) => ({ ...node, kind: "rect", text: undefined, parent_id: null }) as Node);
    let reads = 0;
    Object.defineProperty(frames.at(-1)!, "size_rel", { enumerable: false, get: () => ((reads += 1), undefined) });
    page.nodes = frames;
    page.ordered_root_ids = frames.map((frame) => frame.id);
    exportHtml(document, { format: "html" });
    // Its own style asks a few times; a walk per frame would ask `count` times.
    expect(reads).toBeLessThan(20);
  });
});
