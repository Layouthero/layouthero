/**
 * D07: the persistent-session sync path, on the real lh_adapter.wasm.
 *
 * The canvas keeps one WASM session and sends field patches. These tests pin what makes that safe:
 * a patched frame equals a fresh full render, every kind of edit that cannot be patched re-opens
 * the session with a named reason, a rejected or wrong-revision patch never leaves an old frame,
 * and the engine's hit test answers for the current session.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DocumentStore, type Document, type Id, type Node } from "@layouthero/core";
import {
  RendererSync,
  diffDocuments,
  openRustRenderer,
  type RustRenderer,
} from "./index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const wasmPath = path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const id = (value: string): Id => ({ value });

function rect(
  idValue: string,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: [number, number, number] = [20, 80, 160],
  extra: Partial<Node> = {},
): Node {
  return {
    id: id(idValue),
    kind: "rect",
    name: idValue,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100_000, 100_000],
    paint: { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  };
}

function documentOf(nodes: Node[]): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: id("d07-doc"),
      project_id: id("d07-proj"),
      title: "d07",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: id("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function scene(): Document {
  return documentOf([
    rect("bg", 0, 0, 400, 300, [250, 250, 250]),
    rect("a", 20.4, 20.4, 60.3, 40.3, [200, 40, 40]),
    rect("b", 120, 40, 50, 50, [40, 160, 60], {
      surface: {
        shadows: [
          {
            id: "sh",
            visible: true,
            kind: "outer",
            blur: 6,
            spread: 1,
            offset_x: 3,
            offset_y: 5,
            color: { r: 0, g: 0, b: 0, a: 180 },
          },
        ],
      },
    }),
    rect("c", 220, 120, 80, 60, [40, 60, 200]),
  ]);
}

function geometryPatch(node: Node, patch: Partial<Node["geometry"]>) {
  return { geometry: { ...node.geometry, ...patch } };
}

function nodeOf(doc: Document, nodeId: string): Node {
  return doc.manifest.pages[0]!.nodes.find((n) => n.id.value === nodeId)!;
}

function edit(store: DocumentStore, nodeId: string, patch: Partial<Node>): Document {
  const result = store.applyBatch({
    expected_revision: store.getDocument().manifest.revision,
    operations: [{ kind: "UpdateNode", id: id(nodeId), patch }],
  });
  expect(result.ok, JSON.stringify(result)).toBe(true);
  return store.getDocument();
}

const W = 400;
const H = 300;

async function open(): Promise<RustRenderer> {
  return openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
}

/** The pixels a brand-new session draws for `doc`: the oracle every patched frame is held to. */
async function freshPixels(doc: Document, region?: { x: number; y: number; width: number; height: number }) {
  const renderer = await open();
  try {
    const frame = renderer.projectFrame!(doc, W, H, { profile: "shapes", ...(region ? { region } : {}) });
    return { rgba: frame.rgba.slice(), nodes: frame.nodes, hash: frame.layoutContentHash };
  } finally {
    renderer.dispose();
  }
}

function expectSamePixels(actual: Uint8Array, expected: Uint8Array): void {
  expect(actual.length).toBe(expected.length);
  let first = -1;
  for (let i = 0; i < actual.length; i += 1) {
    if (actual[i] !== expected[i]) {
      first = i >> 2;
      break;
    }
  }
  expect(first, `first differing pixel index ${first}`).toBe(-1);
}

withWasm("D07 RendererSync keeps one session and patches it", () => {
  it("PF04: adding, deleting and undoing a layer draws only its place, with the pixels of a fresh session", async () => {
    const renderer = await open();
    try {
      const store = new DocumentStore({ document: scene() });
      const sync = new RendererSync(renderer, { profile: "shapes" });
      const region = { x: 10, y: 5, width: 300, height: 220 };
      const show = async (context?: { region: typeof region }) => {
        const doc = store.getDocument();
        const result = sync.sync(doc, W, H, context);
        const rgba = result.scene.rgba.slice();
        expectSamePixels(rgba, (await freshPixels(doc, context?.region)).rgba);
        return result;
      };
      const apply = (operations: Parameters<DocumentStore["applyBatch"]>[0]["operations"]) => {
        const done = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
        expect(done.ok, JSON.stringify(done)).toBe(true);
      };
      // An id is used once, also after an undo.
      for (const [round, context] of [undefined, { region }].entries()) {
        await show(context);
        apply([{ kind: "CreateNode", node: rect(`first${round}`, 60.5, 50.5, 40, 30, [250, 200, 0]) }]);
        const added = await show(context);
        expect(added).toMatchObject({ mode: "full", reason: "structural" });
        expect(added.scene.stats.fullRedraw).toBe(false);
        expect(added.scene.stats.pixelsRedrawn).toBeLessThan(3_000);
        // Undo removes it, redo brings it back.
        expect(store.undo().ok).toBe(true);
        const removed = await show(context);
        expect(removed.scene.stats.fullRedraw).toBe(false);
        expect(removed.scene.stats.pixelsRedrawn).toBeLessThan(3_000);
        // Other content in the same step is drawn too: a recoloured layer elsewhere.
        const c = nodeOf(store.getDocument(), "c");
        apply([
          { kind: "CreateNode", node: rect(`second${round}`, 5, 5, 10, 10) },
          { kind: "UpdateNode", id: c.id, patch: { paint: { kind: "solid", r: 1, g: 200, b: 200, a: 255 } } },
        ]);
        await show(context);
        apply([{ kind: "DeleteNode", id: id(`second${round}`) }]);
        await show(context);
      }
    } finally {
      renderer.dispose();
    }
  });

  it("edits go through patchFrame: one open, then patches, each equal to a fresh render", async () => {
    const renderer = await open();
    try {
      const calls = { open: 0, patch: 0 };
      const counted: RustRenderer = {
        ...renderer,
        projectFrameWire: (...args) => {
          calls.open += 1;
          return renderer.projectFrameWire!(...args);
        },
        patchFrame: (request) => {
          calls.patch += 1;
          return renderer.patchFrame!(request);
        },
      };
      const sync = new RendererSync(counted, { profile: "shapes" });
      const store = new DocumentStore({ document: scene() });
      const first = sync.sync(store.getDocument(), W, H);
      expect(first.mode).toBe("full");
      expect(first.reason).toBe("first");

      const steps: Array<() => Document> = [
        // fractional box moved: antialiased edges must not leave stale pixels
        () => edit(store, "a", geometryPatch(nodeOf(store.getDocument(), "a"), { x: 90.7, y: 133.2 })),
        // node with a drop shadow moved: the shadow margin is part of the dirty rectangle
        () => edit(store, "b", geometryPatch(nodeOf(store.getDocument(), "b"), { x: 250, y: 200 })),
        // paint change
        () => edit(store, "c", { paint: { kind: "solid", r: 255, g: 200, b: 0, a: 255 } }),
        // removing a field: the diff must send null, not leave the old shadow behind
        () => edit(store, "b", { surface: null }),
        // resize
        () => edit(store, "c", geometryPatch(nodeOf(store.getDocument(), "c"), { width: 20.5, height: 99.5 })),
      ];
      for (const [index, step] of steps.entries()) {
        const doc = step();
        const result = sync.sync(doc, W, H);
        expect(result.mode, `step ${index}: ${result.reason} ${result.detail ?? ""}`).toBe("patch");
        const patched = result.scene.rgba.slice();
        const fresh = await freshPixels(doc);
        expectSamePixels(patched, fresh.rgba);
        expect(result.scene.layoutContentHash).toBe(fresh.hash);
        expect(result.scene.revision).toBe(doc.manifest.revision);
      }
      expect(calls).toEqual({ open: 1, patch: steps.length });
    } finally {
      renderer.dispose();
    }
  }, 180_000);

  it("undo and redo go through patchFrame as well and land on the same pixels", async () => {
    const renderer = await open();
    try {
      const sync = new RendererSync(renderer, { profile: "shapes" });
      const store = new DocumentStore({ document: scene() });
      sync.sync(store.getDocument(), W, H);
      const original = (await freshPixels(store.getDocument())).rgba;

      const moved = edit(store, "a", geometryPatch(nodeOf(store.getDocument(), "a"), { x: 200, y: 200 }));
      expect(sync.sync(moved, W, H).mode).toBe("patch");

      const undone = store.undo();
      expect(undone.ok).toBe(true);
      const afterUndo = sync.sync(store.getDocument(), W, H);
      expect(afterUndo.mode, `${afterUndo.reason} ${afterUndo.detail ?? ""}`).toBe("patch");
      expectSamePixels(afterUndo.scene.rgba.slice(), original);
      expect(afterUndo.scene.revision).toBe(store.getDocument().manifest.revision);

      const redone = store.redo();
      expect(redone.ok).toBe(true);
      const afterRedo = sync.sync(store.getDocument(), W, H);
      expect(afterRedo.mode, `${afterRedo.reason} ${afterRedo.detail ?? ""}`).toBe("patch");
      expectSamePixels(afterRedo.scene.rgba.slice(), (await freshPixels(store.getDocument())).rgba);
    } finally {
      renderer.dispose();
    }
  }, 180_000);

  it("a second sync of the same document patches nothing and redraws no pixel", async () => {
    const renderer = await open();
    try {
      const sync = new RendererSync(renderer, { profile: "shapes" });
      const doc = scene();
      sync.sync(doc, W, H);
      const again = sync.sync(doc, W, H);
      expect(again.mode).toBe("patch");
      expect(again.scene.stats.pixelsRedrawn).toBe(0);
      expect(again.scene.stats.fullRedraw).toBe(false);
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("a region session is patched too, and equals a fresh region session", async () => {
    const renderer = await open();
    try {
      const region = { x: 100, y: 20, width: 220, height: 200 };
      const sync = new RendererSync(renderer, { profile: "shapes" });
      const store = new DocumentStore({ document: scene() });
      expect(sync.sync(store.getDocument(), W, H, { region }).mode).toBe("full");
      const doc = edit(store, "c", geometryPatch(nodeOf(store.getDocument(), "c"), { x: 140, y: 60 }));
      const result = sync.sync(doc, W, H, { region });
      expect(result.mode, `${result.reason} ${result.detail ?? ""}`).toBe("patch");
      expectSamePixels(result.scene.rgba.slice(), (await freshPixels(doc, region)).rgba);
      expect(result.scene.width).toBe(region.width);
      // World-space scene boxes: the moved node is at its world position, not window-relative.
      const c = result.scene.nodes.find((n) => n.id === "c")!;
      expect([c.x, c.y]).toEqual([140, 60]);
    } finally {
      renderer.dispose();
    }
  }, 180_000);
});

withWasm("D07 RendererSync re-opens, with a reason, when a patch is not enough", () => {
  it("names the reason for each re-open and never patches across it", async () => {
    const renderer = await open();
    try {
      const sync = new RendererSync(renderer, { profile: "shapes" });
      const store = new DocumentStore({ document: scene() });
      const reasons: Array<string | undefined> = [];
      const run = (doc: Document, w = W, h = H, ctx?: Parameters<RendererSync["sync"]>[3]) => {
        const result = sync.sync(doc, w, h, ctx);
        reasons.push(result.reason);
        return result;
      };
      run(store.getDocument());
      // viewport size
      expect(run(store.getDocument(), W + 10, H).reason).toBe("viewport");
      // region appears, then moves
      expect(run(store.getDocument(), W + 10, H, { region: { x: 0, y: 0, width: 100, height: 100 } }).reason).toBe(
        "region",
      );
      expect(run(store.getDocument(), W + 10, H, { region: { x: 64, y: 0, width: 100, height: 100 } }).reason).toBe(
        "region",
      );
      // external key (page, preview scale, image assets) changes
      expect(
        run(store.getDocument(), W + 10, H, { region: { x: 64, y: 0, width: 100, height: 100 }, key: "k1" }).reason,
      ).toBe("context");
      // a node is added: structural
      const added = store.applyBatch({
        expected_revision: store.getDocument().manifest.revision,
        operations: [{ kind: "CreateNode", node: rect("d", 5, 5, 10, 10) }],
      });
      expect(added.ok, JSON.stringify(added)).toBe(true);
      const ctx = { region: { x: 64, y: 0, width: 100, height: 100 }, key: "k1" };
      const result = run(store.getDocument(), W + 10, H, ctx);
      expect(result.reason).toBe("structural");
      expect(result.detail).toMatch(/nodes added or removed|order|page structure/);
      const oracle = await open();
      try {
        const fresh = oracle.projectFrame!(store.getDocument(), W + 10, H, { profile: "shapes", region: ctx.region });
        expectSamePixels(result.scene.rgba.slice(), fresh.rgba.slice());
      } finally {
        oracle.dispose();
      }
      expect(reasons).toEqual(["first", "viewport", "region", "region", "context", "structural"]);
    } finally {
      renderer.dispose();
    }
  }, 180_000);

  it("an engine that rejects the patch is answered with a full re-open and the right frame", async () => {
    const renderer = await open();
    try {
      let rejected = 0;
      const flaky: RustRenderer = {
        ...renderer,
        patchFrame: () => {
          rejected += 1;
          throw new Error("REVISION_MISMATCH: session at revision 7 but patch base is 1");
        },
      };
      const sync = new RendererSync(flaky, { profile: "shapes" });
      const store = new DocumentStore({ document: scene() });
      sync.sync(store.getDocument(), W, H);
      const doc = edit(store, "a", geometryPatch(nodeOf(store.getDocument(), "a"), { x: 300, y: 10 }));
      const result = sync.sync(doc, W, H);
      expect(rejected).toBe(1);
      expect(result.mode).toBe("full");
      expect(result.reason).toBe("patch-rejected");
      expect(result.detail).toContain("REVISION_MISMATCH");
      expectSamePixels(result.scene.rgba.slice(), (await freshPixels(doc)).rgba);
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("a frame with the wrong revision is never returned", async () => {
    const renderer = await open();
    try {
      const stale: RustRenderer = {
        ...renderer,
        patchFrame: (request) => {
          const frame = renderer.patchFrame!(request);
          return { ...frame, revision: frame.revision - 1 };
        },
      };
      const sync = new RendererSync(stale, { profile: "shapes" });
      const store = new DocumentStore({ document: scene() });
      sync.sync(store.getDocument(), W, H);
      const doc = edit(store, "a", geometryPatch(nodeOf(store.getDocument(), "a"), { x: 10 }));
      const result = sync.sync(doc, W, H);
      expect(result.mode).toBe("full");
      expect(result.reason).toBe("patch-rejected");
      expect(result.scene.revision).toBe(doc.manifest.revision);
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("when the re-open itself fails the error is thrown and the next sync starts clean", async () => {
    const renderer = await open();
    try {
      let failOpen = false;
      const wrapped: RustRenderer = {
        ...renderer,
        projectFrameWire: (...args) => {
          if (failOpen) throw new Error("renderer is out of memory");
          return renderer.projectFrameWire!(...args);
        },
        patchFrame: () => {
          throw new Error("UNSUPPORTED_PATCH_FIELD: forced");
        },
      };
      const sync = new RendererSync(wrapped, { profile: "shapes" });
      const store = new DocumentStore({ document: scene() });
      sync.sync(store.getDocument(), W, H);
      const doc = edit(store, "a", geometryPatch(nodeOf(store.getDocument(), "a"), { x: 11 }));
      failOpen = true;
      expect(() => sync.sync(doc, W, H)).toThrow("renderer is out of memory");
      failOpen = false;
      const recovered = sync.sync(doc, W, H);
      expect(recovered.mode).toBe("full");
      expect(recovered.reason).toBe("first");
      expectSamePixels(recovered.scene.rgba.slice(), (await freshPixels(doc)).rgba);
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});

withWasm("D07 hit testing follows the current session", () => {
  it("the engine's hit test answers for the patched layout, not the opened one", async () => {
    const renderer = await open();
    try {
      const sync = new RendererSync(renderer, { profile: "shapes" });
      const store = new DocumentStore({ document: scene() });
      sync.sync(store.getDocument(), W, H);
      expect(renderer.hitTest(250, 150)).toBe("c");
      const doc = edit(store, "c", geometryPatch(nodeOf(store.getDocument(), "c"), { x: 20, y: 200 }));
      const result = sync.sync(doc, W, H);
      expect(result.mode).toBe("patch");
      // Old position now shows the background, the new one the moved node.
      expect(renderer.hitTest(250, 150)).toBe("bg");
      expect(renderer.hitTest(40, 220)).toBe("c");
      // The TS scene boxes agree with the engine.
      const c = result.scene.nodes.find((n) => n.id === "c")!;
      expect([c.x, c.y]).toEqual([20, 200]);
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});

describe("D07 diffDocuments", () => {
  const base = (): Document => ({ ...scene(), manifest: { ...scene().manifest, revision: 1 } });
  const next = (mutate: (doc: Document) => void, revision = 2): Document => {
    const doc = structuredClone(base());
    doc.manifest.revision = revision;
    mutate(doc);
    return doc;
  };

  it("sends a removed field as null", () => {
    const diff = diffDocuments(
      base(),
      next((d) => {
        delete (d.manifest.pages[0]!.nodes[2] as Partial<Node>).surface;
      }),
    );
    expect(diff.structural).toBe(false);
    expect(diff.changes).toEqual([{ id: "b", fields: { surface: null } }]);
  });

  it("treats any non-patchable node field as structural, including fields it does not know", () => {
    const named = diffDocuments(base(), next((d) => (d.manifest.pages[0]!.nodes[1]!.asset_ref = "abc")));
    expect(named.structural).toBe(true);
    expect(named.why).toContain("asset_ref");
    const unknown = diffDocuments(
      base(),
      next((d) => ((d.manifest.pages[0]!.nodes[1] as unknown as Record<string, unknown>).future_field = 1)),
    );
    expect(unknown.structural).toBe(true);
    expect(unknown.why).toContain("future_field");
  });

  it("a placement edit (layout.out-of-flow.1) is a full sync: anchors move siblings' parent box, not one node", () => {
    const pinned = diffDocuments(
      base(),
      next((d) => {
        d.manifest.pages[0]!.nodes[1]!.placement = { x: { kind: "end", offset: 12 }, y: { kind: "start", offset: 12 } };
      }),
    );
    expect(pinned.structural).toBe(true);
    expect(pinned.why).toContain("placement");
  });

  it("ignores editor-only metadata that never reaches pixels", () => {
    const diff = diffDocuments(
      base(),
      next((d) => {
        d.manifest.pages[0]!.nodes[1]!.layout_grids = [];
        d.manifest.pages[0]!.name = "Renamed";
        d.manifest.title = "Renamed";
      }),
    );
    expect(diff).toMatchObject({ structural: false, changes: [] });
  });

  it("a lower revision, or changed content under the same revision, is structural", () => {
    expect(diffDocuments(base(), next(() => undefined, 0)).structural).toBe(true);
    const same = diffDocuments(
      base(),
      next((d) => (d.manifest.pages[0]!.nodes[1]!.visible = false), 1),
    );
    expect(same.structural).toBe(true);
    expect(same.why).toContain("without a new revision");
    expect(diffDocuments(base(), next(() => undefined, 1))).toMatchObject({ structural: false, changes: [] });
  });

  it("tokens, components, the page set and node order force a full sync", () => {
    expect(diffDocuments(base(), next((d) => d.tokens.push({ id: id("t"), name: "t", kind: { kind: "color" }, value: 1, alias: null }))).structural).toBe(true);
    expect(diffDocuments(base(), next((d) => d.manifest.pages[0]!.nodes.reverse())).structural).toBe(true);
    expect(diffDocuments(base(), next((d) => d.manifest.pages.push({ ...d.manifest.pages[0]!, id: id("p2") }))).structural).toBe(true);
  });
});

withWasm("P1-B-05 the frames of a drag", () => {
  it("shift the moved layers, equal a new projection, and the edit at the end is laid out in full", async () => {
    const renderer = await open();
    const oracle = await open();
    try {
      const sync = new RendererSync(renderer, { profile: "shapes" });
      const start = documentOf([
        rect("back", 0, 0, 300, 200, [240, 240, 250]),
        rect("card", 20, 20, 120, 90, [255, 255, 255], { kind: "frame", children: [id("dot")] }),
        rect("dot", 80, 50, 60, 60, [200, 40, 40], { parent_id: id("card") }),
        rect("loose", 200, 120, 40, 30),
      ]);
      start.manifest.pages[0]!.ordered_root_ids = ["back", "card", "loose"].map(id);
      const at = (x: number, y: number, revision = 1): Document => {
        const [page] = start.manifest.pages;
        const nodes = page!.nodes.map((node) => (node.name === "card" ? { ...node, geometry: { ...node.geometry, x, y } } : node));
        return { ...start, manifest: { ...start.manifest, revision, pages: [{ ...page!, nodes }] } };
      };
      sync.sync(start, W, H);
      for (const [x, y] of [[40, 25], [90, 60], [-50, 60]] as const) {
        const { scene, mode } = sync.sync(at(x, y), W, H, { preview: true });
        expect([mode, scene.stats.mode, scene.movedOnly]).toEqual(["patch", "move", undefined]);
        const fresh = oracle.projectFrame!(at(x, y), W, H, { profile: "shapes" });
        expect(scene.nodes).toEqual(fresh.nodes);
        expectSamePixels(scene.rgba.slice(), fresh.rgba.slice());
      }
      // The document takes the last picture: nothing differs but the revision, and the layout is that of the document.
      const done = sync.sync(at(-50, 60, 2), W, H);
      const fresh = oracle.projectFrame!(at(-50, 60, 2), W, H, { profile: "shapes" });
      expect([done.mode, done.scene.stats.mode, done.scene.revision]).toEqual(["patch", "patch", 2]);
      expect(done.scene.layoutContentHash).toBe(fresh.layoutContentHash);
      expect(done.scene.nodes).toEqual(fresh.nodes);
      expectSamePixels(done.scene.rgba.slice(), fresh.rgba.slice());

      // Given up instead: the first picture comes back.
      sync.sync(at(10, 10, 2), W, H, { preview: true });
      const back = sync.sync(at(-50, 60, 2), W, H);
      expect(back.scene.nodes).toEqual(fresh.nodes);
      expectSamePixels(back.scene.rgba.slice(), fresh.rgba.slice());
    } finally {
      renderer.dispose();
      oracle.dispose();
    }
  }, 180_000);
});
