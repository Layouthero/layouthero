// Random documents and random operations shared by the K07 command-service tests.
import {
  FORMAT_VERSION,
  parseId,
  validateStrict,
  type Document,
  type Layout,
  type Node,
  type NodePatch,
  type Operation,
  type Paint,
} from "./index";

export function rng(seed: number): () => number {
  let a = (seed + 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Rand = () => number;
export const int = (r: Rand, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
export const pick = <T,>(r: Rand, items: readonly T[]): T => items[Math.floor(r() * items.length)]!;

export function baseNode(id: string, kind: Node["kind"], r: Rand): Node {
  return {
    id: parseId(id),
    kind,
    name: `node-${id}`,
    parent_id: null,
    children: [],
    visible: r() < 0.9,
    locked: r() < 0.08,
    geometry: { x: int(r, 0, 500), y: int(r, 0, 500), width: int(r, 1, 300), height: int(r, 1, 300), rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [4000, 4000],
    paint: r() < 0.5 ? { kind: "solid", r: int(r, 0, 255), g: int(r, 0, 255), b: int(r, 0, 255), a: 255 } : { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

export function randomLayout(r: Rand): Layout {
  const padding = { top: int(r, 0, 12), right: int(r, 0, 12), bottom: int(r, 0, 12), left: int(r, 0, 12) };
  const align = pick(r, ["start", "center", "end", "justify"] as const);
  switch (int(r, 0, 4)) {
    case 0:
      return { kind: "none" };
    case 1:
      return { kind: "row", gap: int(r, 0, 20), padding, align };
    case 2:
      return { kind: "column", gap: int(r, 0, 20), padding, align };
    case 3:
      return { kind: "wrap", gap: int(r, 0, 20), row_gap: int(r, 0, 20), padding, align };
    default:
      return { kind: "grid", columns: int(r, 1, 6), gap: int(r, 0, 20), row_gap: int(r, 0, 20), padding, align };
  }
}

export function randomDocument(seed: number, revision: number): { doc: Document; ids: string[] } {
  const r = rng(seed);
  const pageCount = int(r, 1, 2);
  const ids: string[] = [];
  const pages = [];
  let counter = 0;
  for (let p = 0; p < pageCount; p += 1) {
    const nodes: Node[] = [];
    const roots: string[] = [];
    const count = int(r, 3, 40);
    const frames: Node[] = [];
    for (let i = 0; i < count; i += 1) {
      const id = `s${seed}-n${counter++}`;
      const isFrame = r() < 0.3;
      const node = baseNode(id, isFrame ? "frame" : r() < 0.2 ? "text" : "rect", r);
      if (isFrame) node.layout = randomLayout(r);
      const parent = frames.length > 0 && r() < 0.7 ? pick(r, frames) : null;
      if (parent) {
        node.parent_id = parent.id;
        parent.children.push(node.id);
      } else {
        roots.push(id);
      }
      if (isFrame) frames.push(node);
      nodes.push(node);
      ids.push(id);
    }
    pages.push({
      id: parseId(`s${seed}-page${p}`),
      name: `Page ${p}`,
      nodes,
      ordered_root_ids: roots.map((v) => parseId(v)),
    });
  }
  const doc: Document = {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId(`s${seed}-doc`),
      project_id: parseId(`s${seed}-proj`),
      title: "K07 stage 2",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages,
      active_branch: null,
      revision,
    },
    tokens: [],
    components: [],
  };
  const valid = validateStrict(doc);
  if (!valid.ok) throw new Error(`generator produced an invalid document (seed ${seed}): ${valid.error.message}`);
  return { doc, ids };
}

const BAD_NUMBERS = [Number.NaN, Number.POSITIVE_INFINITY, -5, 1e12, -1e12];

export function randomPatch(r: Rand): NodePatch {
  const patch: NodePatch = {};
  const fields = int(r, 1, 3);
  for (let i = 0; i < fields; i += 1) {
    switch (int(r, 0, 12)) {
      case 0:
        patch.name = r() < 0.95 ? `renamed-${int(r, 0, 99999)}${r() < 0.1 ? " \u00e9\u{1f600}" : ""}` : (7 as unknown as string);
        break;
      case 1:
        patch.visible = r() < 0.5;
        break;
      case 2:
        patch.locked = r() < 0.5;
        break;
      case 3:
      case 4: {
        patch.geometry = { x: int(r, -100, 900), y: int(r, -100, 900), width: int(r, 1, 400), height: int(r, 1, 400), rotation: int(r, 0, 90) };
        if (r() < 0.12) patch.geometry.width = pick(r, BAD_NUMBERS);
        if (r() < 0.05) patch.geometry.x = pick(r, BAD_NUMBERS);
        break;
      }
      case 5:
        patch.layout = randomLayout(r);
        if (r() < 0.1 && patch.layout.kind === "grid") patch.layout.columns = pick(r, [0, 1.5, 9999, Number.NaN]);
        if (r() < 0.1 && patch.layout.kind !== "none") patch.layout.gap = pick(r, BAD_NUMBERS);
        break;
      case 6:
        patch.size_mode = [pick(r, ["fixed", "fill", "hug"] as const), pick(r, ["fixed", "fill", "hug"] as const)];
        if (r() < 0.05) patch.size_mode = ["fixed", "bogus"] as unknown as NodePatch["size_mode"] & object;
        break;
      case 7:
        patch.min = [int(r, 0, 50), int(r, 0, 50)];
        if (r() < 0.15) patch.min = [5000, 0];
        break;
      case 8:
        patch.max = [int(r, 100, 4000), int(r, 100, 4000)];
        if (r() < 0.15) patch.max = [-1, 100];
        break;
      case 9:
      case 10: {
        const paint: Paint =
          r() < 0.8
            ? { kind: "solid", r: int(r, 0, 255), g: int(r, 0, 255), b: int(r, 0, 255), a: int(r, 0, 255) }
            : { kind: "none" };
        if (paint.kind === "solid" && r() < 0.12) paint.r = pick(r, [256, -1, 1.5, Number.NaN]);
        patch.paint = paint;
        break;
      }
      case 11:
        // Outside the incremental whitelist: must take the full path and still agree.
        patch.semantic_role = r() < 0.5 ? "button" : null;
        break;
      default:
        patch.text = null;
        break;
    }
  }
  return patch;
}

export function randomOperation(r: Rand, ids: string[], doc: Document): Operation {
  const target = () => parseId(r() < 0.04 ? "does-not-exist" : pick(r, ids));
  switch (int(r, 0, 9)) {
    case 0:
      return { kind: "SetLayout", id: target(), layout: randomLayout(r) };
    case 1:
      return {
        kind: "SetStyle",
        id: target(),
        paint: r() < 0.7 ? { kind: "solid", r: int(r, 0, 255), g: 0, b: 0, a: 255 } : { kind: "none" },
      };
    case 2:
      if (r() < 0.3) return { kind: "DeleteNode", id: target() };
      return { kind: "UpdateNode", id: target(), patch: randomPatch(r) };
    case 3:
      if (r() < 0.3) {
        const parent = r() < 0.5 ? null : parseId(pick(r, ids));
        return { kind: "MoveNode", id: target(), parent_id: parent };
      }
      return { kind: "UpdateNode", id: target(), patch: randomPatch(r) };
    default:
      void doc;
      return { kind: "UpdateNode", id: target(), patch: randomPatch(r) };
  }
}

