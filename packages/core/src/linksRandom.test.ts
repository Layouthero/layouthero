import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, validateStrict, toJson, type Document, type Node, type Operation } from "./index";

/** mulberry32: the same sequence in the Rust proof. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const node = (id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});

function base(): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-random"), project_id: parseId("proj-random"), title: "Random",
      created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z",
      pages: [
        { id: parseId("page-1"), name: "Page 1", nodes: [
          node("root", "frame", null, { children: [parseId("heading"), parseId("body"), parseId("menu")] }),
          node("heading", "text", "root", { paint: { kind: "solid", r: 24, g: 27, b: 42, a: 255 }, text: { characters: "Welcome", font_id: "inter-regular-4.0", font_size: 28 } }),
          node("body", "text", "root", { paint: { kind: "solid", r: 24, g: 27, b: 42, a: 255 }, text: { characters: "Read the docs", font_id: "inter-regular-4.0", font_size: 16 } }),
          node("menu", "frame", "root", {}),
        ], ordered_root_ids: [parseId("root")] },
        { id: parseId("page-2"), name: "Page 2", nodes: [], ordered_root_ids: [] },
      ],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
}

const TARGETS: (string | null)[] = ["page:page-1", "page:page-2", "node:heading", "https://example.com", "page:ghost", null];

function operationsFor(seed: number): Operation[] {
  const rand = rng(seed);
  const ops: Operation[] = [];
  let created = 0;
  let componentId: string | null = null;
  for (let i = 0; i < 30; i += 1) {
    const pick = Math.floor(rand() * 11);
    const target = TARGETS[Math.floor(rand() * TARGETS.length)];
    if (pick === 0) {
      ops.push({ kind: "UpdateNode", id: parseId(["heading", "menu", "root"][Math.floor(rand() * 3)]!), patch: { link: target === null ? null : { to: target } } });
    } else if (pick === 1) {
      ops.push({ kind: "UpdateNode", id: parseId("heading"), patch: { name: `heading-${seed}-${i}` } });
    } else if (pick === 2) {
      ops.push({ kind: "FormatText", id: parseId("body"), start: 0, end: 4, format: target === null ? { link: null } : { link: target, ...(target.startsWith("https") ? { link_new_tab: true } : {}) } });
    } else if (pick === 3) {
      const id = `n-${seed}-${created++}`;
      ops.push({ kind: "CreateNode", node: node(id, "rect", "menu"), page_id: parseId("page-1") });
    } else if (pick === 4 && created > 0) {
      ops.push({ kind: "DeleteNode", id: parseId(`n-${seed}-${--created}`) });
    } else if (pick === 5) {
      ops.push({ kind: "MoveNode", id: parseId("menu"), parent_id: parseId("root") });
    } else if (pick === 6) {
      ops.push({ kind: "Undo" } as never);
    } else if (pick === 8) {
      const id = `g-${seed}-${created++}`;
      ops.push({ kind: "CreateNode", node: node(id, "group", "menu"), page_id: parseId("page-1") });
    } else if (pick === 9) {
      const id = `comp-${seed}`;
      componentId = id;
      const root = node(`${id}-root`, "rect", null, { link: { to: "page:page-1" } });
      ops.push({ kind: "CreateComponent", component: { id: parseId(id), name: id, root_node_id: parseId(`${id}-root`), nodes: [root], overrides_whitelist: ["link"] } });
    } else if (pick === 10 && componentId) {
      ops.push({ kind: "CreateInstance", id: parseId(`inst-${seed}-${i}`), component_id: parseId(componentId), parent_id: parseId("menu"), geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } });
    } else {
      ops.push({ kind: "Redo" } as never);
    }
  }
  return ops;
}

const stripped = (json: string): string => {
  const parsed = JSON.parse(json) as { manifest: Record<string, unknown> };
  delete parsed.manifest.revision;
  delete parsed.manifest.updated_at;
  return JSON.stringify(parsed);
};

describe("200 random documents with links", () => {
  it("validate after every command, and undo gives the same bytes apart from revision", () => {
    let digest = 0 >>> 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const store = new DocumentStore({ document: base() });
      for (const op of operationsFor(seed)) {
        if ((op as { kind: string }).kind === "Undo") {
          store.undo();
          expect(validateStrict(store.getDocument()).ok, `seed ${seed} undo`).toBe(true);
        } else if ((op as { kind: string }).kind === "Redo") {
          store.redo();
        } else {
          const before = stripped(toJson(store.getDocument()));
          const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [op] });
          if (result.ok) {
            expect(validateStrict(store.getDocument()).ok, `seed ${seed} ${op.kind}`).toBe(true);
            const undone = store.undo();
            expect(undone.ok, `seed ${seed} undo after ${op.kind}`).toBe(true);
            expect(stripped(toJson(store.getDocument())), `seed ${seed} undo bytes`).toBe(before);
            expect(store.redo().ok, `seed ${seed} redo`).toBe(true);
          }
        }
      }
      expect(validateStrict(store.getDocument()).ok, `seed ${seed} final`).toBe(true);
      const projection = store.getDocument().manifest.pages.flatMap((page) => page.nodes).map((node) => {
        const runs = (node.text?.runs ?? []).map((run) => `${run.start}-${run.end}:${run.link ?? ""}${run.link_new_tab ? "+nt" : ""}`).join(",");
        return `${node.id.value}:${node.link?.to ?? ""}|${runs}`;
      }).join(";");
      for (const code of projection) digest = (Math.imul(digest, 31) + code.charCodeAt(0)) >>> 0;
    }
    expect(digest).toBe(3735997878);
  }, 60_000);
});
