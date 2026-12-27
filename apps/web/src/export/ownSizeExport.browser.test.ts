/**
 * @vitest-environment node
 *
 * C020: an instance with its own size is exported (HTML, React, Tailwind) as the engine draws it, at 390 and 1440,
 * and "detach with everything inside" leaves the picture as it was. Rectangles only, so every pixel counts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { DocumentStore, fromJson, parseId, toJson, type Component, type Document, type Node } from "@layouthero/core";
import { boxDocument, boxNode } from "./layoutBoxes.test.util.ts";
import { openParityBench, wasmPath, type ParityBench } from "./pixelParity.test.util.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

let bench: ParityBench | null = null;
beforeAll(async () => {
  if (fs.existsSync(wasmPath) || process.env.CI) bench = await openParityBench();
}, 120_000);
afterAll(async () => {
  await bench?.close();
});

const rect = (width: number, height: number, x = 0, y = 0, rotation = 0) => ({ x, y, width, height, rotation });
const paint = (r: number, g: number, b: number) => ({ kind: "solid" as const, r, g, b, a: 255 });
const none = { kind: "none" as const };
const pad = (n: number) => ({ top: n, right: n, bottom: n, left: n });
const column = { kind: "column" as const, gap: 6, padding: pad(8), align: "start" as const };

function instance(id: string, parent: string, component: string, over: Record<string, unknown> = {}): Node {
  return boxNode(id, parent, [], { kind: "instance", component_ref: parseId(component), paint: none, ...over } as Partial<Node>);
}

function component(id: string, nodes: Node[]): Component {
  return { id: parseId(id), name: id, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [] };
}

const components = [
  component("card", [boxNode("c-root", null, ["c-bar"], { paint: paint(0, 140, 0), geometry: rect(200, 40) }), boxNode("c-bar", "c-root", [], { paint: paint(200, 200, 0), geometry: rect(30, 12, 6, 6) })]),
  // As wide as what is in it: 8 + 80 + 8.
  component("hugs", [
    boxNode("g-root", null, ["g-bar"], { paint: paint(0, 0, 180), geometry: rect(96, 40), layout: column, size_mode: ["hug", "fixed"] }),
    boxNode("g-bar", "g-root", [], { paint: paint(220, 120, 0), geometry: rect(80, 12) }),
  ]),
  component("limited", [boxNode("l-root", null, [], { paint: paint(150, 0, 150), geometry: rect(200, 30), min: [120, 0], max: [260, 4000] })]),
  // A nested instance with a width of its own.
  component("holds", [
    boxNode("w-root", null, ["w-card"], { paint: paint(90, 90, 90), geometry: rect(220, 56), layout: column }),
    instance("w-card", "w-root", "card", { geometry: rect(130, 40), own_size: [true, false] }),
  ]),
  // Takes the free width on phones.
  component("phones", [boxNode("p-root", null, [], { paint: paint(0, 120, 120), geometry: rect(200, 30), width_overrides: [{ range_ids: [parseId("narrow")], set: { size_mode: ["fill", "fixed"] } }] })]),
];

/**
 * A column of instances, `width` wide. `follower` adds one that fills the phone width because its component says so
 * for that range: the canvas only, the exports do not write the size mode of a width range.
 */
function page(width: number, follower = false): Document {
  const ids = ["follows", "typed", "filled", "content", "wide-hug", "clamped", "nested", "turned", "tall", ...(follower ? ["on-phone"] : []), "on-phone-typed"];
  const base = boxDocument([
    boxNode("page", null, ids, { paint: paint(250, 250, 250), geometry: rect(width, 640), layout: column }),
    instance("follows", "page", "card", { geometry: rect(200, 40) }),
    instance("typed", "page", "card", { geometry: rect(260, 40), own_size: [true, false] }),
    instance("filled", "page", "card", { geometry: rect(200, 40), size_mode: ["fill", "fixed"] }),
    // By content, though the component is fixed.
    instance("content", "page", "hugs", { geometry: rect(300, 40) }),
    // Fixed, though the component takes its content.
    instance("wide-hug", "page", "hugs", { geometry: rect(240, 40), size_mode: ["fixed", "fixed"], own_size: [true, false] }),
    instance("clamped", "page", "limited", { geometry: rect(40, 30), own_size: [true, false] }),
    instance("nested", "page", "holds", { geometry: rect(220, 56) }),
    instance("turned", "page", "card", { geometry: rect(150, 40, 0, 0, 180), own_size: [true, false] }),
    instance("tall", "page", "card", { geometry: rect(200, 70), own_size: [false, true] }),
    ...(follower ? [instance("on-phone", "page", "phones", { geometry: rect(200, 30) })] : []),
    instance("on-phone-typed", "page", "phones", { geometry: rect(260, 30), own_size: [true, false] }),
  ]);
  const manifest = { ...base.manifest, breakpoints: [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 600 }] };
  return fromJson(toJson({ ...base, manifest, components }));
}

function differing(a: Uint8Array, b: Uint8Array): number {
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i]! - b[i]!) > 2 || Math.abs(a[i + 1]! - b[i + 1]!) > 2 || Math.abs(a[i + 2]! - b[i + 2]!) > 2) count += 1;
  }
  return count;
}

function detachedEverything(document: Document): Document {
  const store = new DocumentStore({ document });
  const operations = document.manifest.pages[0]!.nodes.filter((node) => node.kind === "instance").map((node) => ({ kind: "DetachInstance" as const, instance_id: node.id, deep: true }));
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
  return store.getDocument() as Document;
}

withWasm("own size: exports and detach vs the engine", () => {
  it("is laid out by the engine with the sizes the instances say", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const boxes = new Map(renderer.projectShapes(page(390, true), 390, 640).nodes.map((node) => [node.id, [node.width, node.height]]));
      const seen = Object.fromEntries(["follows", "typed", "filled", "content", "wide-hug", "clamped", "nested", "tall", "on-phone", "on-phone-typed"].map((id) => [id, boxes.get(id)]));
      expect(seen).toEqual({
        follows: [200, 40], typed: [260, 40], filled: [374, 40], content: [96, 40], "wide-hug": [240, 40],
        // The component's least width still holds for a width of its own.
        clamped: [120, 30], nested: [220, 56], tall: [200, 70],
        // On phones the component takes the free width; a width of its own stays.
        "on-phone": [374, 30], "on-phone-typed": [260, 30],
      });
    } finally {
      renderer.dispose();
    }
  });

  it.each([390, 1440])("draws the same at %i", async (width) => {
    const document = page(width);
    const painted = await bench!.paint(document, width, 640);
    // Turned by half a turn an edge is drawn on the same pixels, so nothing is allowed to differ.
    expect({ html: differing(painted.engine, painted.html), react: differing(painted.engine, painted.react), tailwind: differing(painted.engine, painted.tailwind) }).toEqual({ html: 0, react: 0, tailwind: 0 });
    const detached = detachedEverything(document);
    // The instance inside the component has a width of its own too; equal pictures below then mean the engine drew it.
    expect(detached.manifest.pages[0]!.nodes.find((node) => node.name === "w-card")?.geometry.width).toBe(130);
    const loose = await bench!.paint(detached, width, 640);
    expect(differing(painted.engine, loose.engine), "detached vs instances").toBe(0);
  }, 120_000);
});
