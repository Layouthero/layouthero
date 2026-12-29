// V5-F11: a document with the color RED in every place a color can stand, and in places that are left alone.
import {
  DocumentStore,
  componentLayersFrom,
  parseDocumentJson,
  parseId,
  type Document,
  type Node,
  type Operation,
} from "./index";

export const RED = { r: 200, g: 30, b: 40, a: 255 };
export const BLUE = { r: 10, g: 60, b: 220, a: 255 };
export const NEAR_RED = { r: 204, g: 30, b: 40, a: 255 };
const GREY = { r: 128, g: 128, b: 128, a: 255 };

const id = parseId;
const solid = (color: typeof RED) => ({ kind: "solid" as const, ...color });

export function layer(name: string, extra: Omit<Partial<Node>, "id"> & Record<string, unknown> = {}): Node {
  return {
    id: id(name), kind: "rect", name, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  } as Node;
}

export function apply(document: Document, ...operations: Operation[]): Document {
  const store = new DocumentStore({ document });
  for (const operation of operations) {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(`${operation.kind}: ${result.error.message}`);
  }
  return store.getDocument();
}

function empty(): Document {
  const parsed = parseDocumentJson(JSON.stringify({
    manifest: {
      format_version: 1, document_id: "doc", project_id: "project", title: "Colors", revision: 1,
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null,
      pages: [{ id: "page-1", name: "Main", nodes: [], ordered_root_ids: [] }],
    },
    tokens: [],
    components: [],
  }));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

const create = (node: Node, page = "page-1"): Operation => ({ kind: "CreateNode", page_id: id(page), node });
const stop = (name: string, offset: number, color: typeof RED) => ({ id: name, offset, color });
const gradient = (first: typeof RED, last: typeof RED) => ({ kind: "gradient" as const, gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: [stop("s1", 0, first), stop("s2", 1, last)] } });
const fill = (name: string, paint: unknown, visible = true) => ({ id: name, visible, opacity: 1, blend: "normal", paint });
const stroke = (name: string, color: typeof RED, paint?: unknown) => ({ id: name, visible: true, thickness: 2, align: "center", cap: "butt", join: "miter", dash: [], color, ...(paint ? { paint } : {}) });
const shadow = (name: string, color: typeof RED) => ({ id: name, visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 2, color });
const words = (characters: string, runs?: unknown) => ({ characters, font_size: 16, font_id: "inter-regular-4.0", ...(runs ? { runs } : {}) });
const coloured = (start: number, end: number, color: typeof RED) => ({ start, end, color });

/**
 * Where RED stands, by the name of the layer:
 * `plain` paint; `deep` two fills (one switched off) and one gradient stop, its paint hidden under the fills;
 * `edged` a stroke, a stroke gradient stop and a shadow, the color of its painted stroke not drawn;
 * `headline` its text color and one run; `hidden` paint, hidden layer;
 * `bound` follows the variable "Brand"; `safe` in the locked `frame`; `secret` private; the canvas of page 2;
 * the component "Badge" (made from `badge`), its variant and one instance's own values;
 * the component "Seal" made from the locked layer `seal`.
 */
export function colorDocument(): Document {
  let document = apply(
    empty(),
    { kind: "CreatePage", id: id("page-2"), name: "Second" },
    { kind: "SetPageCanvas", id: id("page-2"), color: RED },
    { kind: "CreateToken", token: { id: id("t-brand"), name: "Brand", kind: { kind: "color" }, value: RED, alias: null, modes: { dark: BLUE } } },
    { kind: "CreateToken", token: { id: id("t-night"), name: "Night", kind: { kind: "color" }, value: GREY, alias: null, modes: { dark: RED } } },
    { kind: "CreateToken", token: { id: id("t-alias"), name: "Alias", kind: { kind: "color" }, value: null, alias: id("t-brand") } },
    create(layer("plain", { paint: solid(RED) })),
    create(layer("deep", { paint: solid(RED), surface: { fills: [fill("f1", { kind: "solid", color: RED }), fill("f2", gradient(RED, GREY)), fill("f3", { kind: "solid", color: RED }, false)] } } as never)),
    create(layer("edged", { surface: { strokes: [stroke("k1", RED), stroke("k2", RED, gradient(GREY, RED))], shadows: [shadow("w1", RED)] } } as never)),
    create(layer("headline", { kind: "text", paint: solid(RED), text: words("Big news", [coloured(0, 3, RED), coloured(4, 8, NEAR_RED)]) as never })),
    create(layer("hidden", { paint: solid(RED), visible: false })),
    create(layer("bound", { paint: solid(RED) })),
    { kind: "BindToken", node_id: id("bound"), property: "fill", token_id: id("t-brand") },
    create(layer("frame", { kind: "frame", geometry: { x: 0, y: 100, width: 300, height: 200, rotation: 0 } })),
    create(layer("safe", { parent_id: id("frame"), paint: solid(RED) })),
    create(layer("secret", { paint: solid(RED), semantic_role: "private" })),
    create(layer("badge", { kind: "frame", paint: solid(RED), geometry: { x: 400, y: 0, width: 80, height: 30, rotation: 0 } })),
    create(layer("badge-text", { kind: "text", parent_id: id("badge"), paint: solid(GREY), text: words("New") as never })),
    create(layer("seal", { kind: "frame", paint: solid(RED) })),
  );
  const page = document.manifest.pages[0]!;
  const component = (name: string, root: string, extra: Record<string, unknown> = {}): Operation => {
    const nodes = componentLayersFrom(name, page, page.nodes.find((node) => node.id.value === root)!);
    return { kind: "CreateComponent", component: { id: id(name), name, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: ["paint", `${nodes[0]!.id.value}.paint`, ...nodes.slice(1).map((node) => `${node.id.value}.text`)], ...extra } };
  };
  const badgeText = "tpl-Badge-badge-text";
  document = apply(
    document,
    component("Badge", "badge", { variant_axes: [{ name: "tone", values: ["calm", "loud"] }], variants: [{ combination: { tone: "calm" }, properties: {} }, { combination: { tone: "loud" }, properties: { paint: solid(RED) } }] }),
    component("Seal", "seal"),
    { kind: "CreateInstance", id: id("inst"), component_id: id("Badge"), page_id: id("page-1"), overrides: { paint: solid(RED), [`${badgeText}.text`]: words("Mine", [coloured(0, 4, RED)]) } },
    { kind: "UpdateNode", id: id("frame"), patch: { locked: true } },
    { kind: "UpdateNode", id: id("seal"), patch: { locked: true } },
  );
  return document;
}

/** A component "Chip" with a label, and a component "Card" with a Chip in it that has paints of its own: RED. */
export function nestedDocument(): Document {
  let document = apply(empty(),
    create(layer("chip", { kind: "frame", paint: solid(GREY) })),
    create(layer("chip-label", { parent_id: id("chip"), paint: solid(GREY) })),
  );
  const made = (name: string, root: string, whitelist: string[]): Operation => {
    const page = document.manifest.pages[0]!;
    const nodes = componentLayersFrom(name, page, page.nodes.find((node) => node.id.value === root)!);
    return { kind: "CreateComponent", component: { id: id(name), name, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: whitelist } };
  };
  document = apply(document, made("Chip", "chip", ["paint", "tpl-Chip-chip-label.paint"]));
  document = apply(document,
    create(layer("card", { kind: "frame", geometry: { x: 200, y: 0, width: 200, height: 100, rotation: 0 } })),
    { kind: "CreateInstance", id: id("chip-in-card"), component_id: id("Chip"), page_id: id("page-1"), parent_id: id("card"), overrides: { paint: solid(RED), "tpl-Chip-chip-label.paint": solid(RED) } },
  );
  return apply(document, made("Card", "card", ["paint"]));
}
