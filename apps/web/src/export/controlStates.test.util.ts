// Documents with control states that the export tests and the browser test share.
import { DocumentStore, FORMAT_VERSION, PINNED_FONT_ID, createOwnerActor, parseId, type Component, type ComponentSet, type Document, type Node, type Operation } from "@layouthero/core";

export type State = "hover" | "focus" | "pressed" | "disabled";

export const node = (id: string, parent: string | null, children: string[], more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null, children: children.map((child) => parseId(child)),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 160, height: 60, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...more,
});

/** A screen of one set whose members `make` writes, with what else the page holds. */
export function screen(members: Component[], values: string[], states: Partial<Record<State, string>>, more: Partial<Document["manifest"]> = {}): Document {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z",
      pages: [{
        id: parseId("pg"), name: "P", ordered_root_ids: [parseId("screen")],
        nodes: [
          node("screen", null, ["one"], { size_mode: ["fill", "hug"], layout: { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" }, geometry: { x: 0, y: 0, width: 400, height: 80, rotation: 0 } }),
          node("one", "screen", [], { kind: "instance", component_ref: members[0]!.id }),
        ],
      }],
      active_branch: null, revision: 1, ...more,
    },
    tokens: [], components: members,
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner") });
  const result = store.applyBatch({
    expected_revision: store.getRevision(),
    operations: [{ kind: "CreateComponentSet", set: { id: parseId("buttons"), name: "Button", axes: [{ name: "State", values, states }], members: values.map((value) => ({ component_id: parseId(value.toLowerCase()), values: [value] })) } }],
  });
  if (!result.ok) throw new Error(result.error.message);
  return store.getDocument() as Document;
}

export const stroke = (r: number) => ({ id: "s", visible: true, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: { r, g: 0, b: 0, a: 255 } });
export const around = (all: number) => ({ top: all, right: all, bottom: all, left: all });

/** The case of the design: padding 16, and 8 in the range; hover changes the fill, focus fill and stroke. */
export function widthCase(): Document {
  const make = (value: string, fill: number, line?: number): Component => {
    const id = value.toLowerCase();
    const layout = (all: number) => ({ kind: "row" as const, gap: 0, padding: around(all), align: "start" as const });
    return {
      id: parseId(id), name: value, root_node_id: parseId(`${id}-root`), overrides_whitelist: [],
      nodes: [
        node(`${id}-root`, null, [`${id}-label`], {
          name: "Root", semantic_role: "button", layout: layout(16), size_mode: ["hug", "hug"], paint: { kind: "solid", r: fill, g: 0, b: 0, a: 255 },
          width_overrides: [{ range_ids: [parseId("phone")], set: { layout: layout(8) } }],
          ...(line ? { surface: { strokes: [stroke(line)] } } : {}),
        } as Partial<Node>),
        node(`${id}-label`, `${id}-root`, [], { kind: "text", name: "Label", text: { characters: "Buy", font_size: 14, font_id: PINNED_FONT_ID } }),
      ],
    };
  };
  return screen([make("Default", 10), make("Hover", 20), make("Focus", 30, 200)], ["Default", "Hover", "Focus"], { hover: "Hover", focus: "Focus" }, {
    breakpoints: [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }],
  });
}

export const STATES = ["hover", "focus", "pressed", "disabled"] as const;

export const VALUE: Record<State, string> = { hover: "Hover", focus: "Focus", pressed: "Down", disabled: "Off" };
export const VALUES = ["Default", ...STATES.map((state) => VALUE[state])];

/** Each value has its fill, its width, its words and a layer no other value has. */
function member(value: string, at: number, role: "button" | "link"): Component {
  const id = value.toLowerCase();
  return {
    id: parseId(id), name: value, root_node_id: parseId(`${id}-root`),
    nodes: [
      node(`${id}-root`, null, [`${id}-label`, `${id}-extra`], { name: "Root", semantic_role: role, paint: { kind: "solid", r: 40 * at, g: 0, b: 0, a: 255 }, geometry: { x: 0, y: 0, width: 160 + at, height: 60, rotation: 0 } }),
      node(`${id}-label`, `${id}-root`, [], { kind: "text", name: "Label", text: { characters: `Words ${value}`, font_size: 14 + (at % 2), font_id: PINNED_FONT_ID }, geometry: { x: 4, y: 4, width: 100, height: 20, rotation: 0 } }),
      node(`${id}-extra`, `${id}-root`, [], { name: `Only ${value}`, paint: { kind: "solid", r: 0, g: 40 * at, b: 0, a: 255 }, geometry: { x: 4, y: 30, width: 10 + at, height: 10, rotation: 0 } }),
    ],
    overrides_whitelist: [],
  };
}

export const setOf = (looks: readonly State[]): ComponentSet => ({
  id: parseId("buttons"), name: "Button",
  axes: [{ name: "State", values: VALUES, states: Object.fromEntries(looks.map((state) => [state, VALUE[state]])) }],
  members: VALUES.map((value) => ({ component_id: parseId(value.toLowerCase()), values: [value] })),
});

export function page(looks: readonly State[], standing: string, role: "button" | "link"): Document {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
    },
    tokens: [], components: VALUES.map((value, at) => member(value, at + 1, role)),
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner") });
  const operations: Operation[] = [
    { kind: "CreateComponentSet", set: setOf(looks) },
    { kind: "CreateInstance", id: parseId("one"), component_id: parseId(standing.toLowerCase()), page_id: parseId("pg") },
  ];
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
  return store.getDocument() as Document;
}
