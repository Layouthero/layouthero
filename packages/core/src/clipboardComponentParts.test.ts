// What a component or a frame names besides its layers' look goes along with a copy: the locks on its values, the
// text style of a line grid, the styles and variables of variants inside it, and the replacement of a deprecated one.
import { describe, expect, it } from "vitest";
import type { FillLayer } from "./surface";
import { copyComponent, DocumentStore, PINNED_FONT_ID, planClipboardPaste, serializeClipboard, type Component, type Document, type Node, type Token } from "./index";

const fill = (id: string, color: Record<string, unknown>): FillLayer => ({ id, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", ...color } as FillLayer["paint"] });
const black = { r: 0, g: 0, b: 0, a: 255 };

function node(id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node {
  return {
    id: { value: id } as Node["id"], kind, name: id, parent_id: parent ? { value: parent } : null, children: [],
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...(kind === "text" ? { text: { characters: "Hi", font_size: 16, font_id: PINNED_FONT_ID } } : {}),
    ...extra,
  };
}

const token = (id: string, name: string, kind: string, value: unknown): Token => ({ id: { value: id }, name, kind: { kind }, value, alias: null }) as Token;
const type = (size: number) => ({ font_family: "Inter", font_size: size, line_height: 24, font_weight: 400 });
const simple = (id: string, name: string): Component => ({ id: { value: id }, name, root_node_id: { value: `${id}-root` }, nodes: [node(`${id}-root`, "frame", null)], overrides_whitelist: [] });

function documentOf(id: string, parts: Pick<Document, "tokens" | "components" | "styles">, nodes: Node[]): Document {
  return {
    manifest: {
      format_version: 1, document_id: { value: id }, project_id: { value: `${id}-project` }, title: id, created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: { value: "page" }, name: "Page", ordered_root_ids: nodes.map((item) => item.id), nodes }],
    },
    ...parts,
  };
}

/** One instance of a card on the page. */
const source = (card: Partial<Component>, others: Component[] = [], more: Node[] = []): Document =>
  documentOf("source", {
    tokens: [token("brand", "Brand", "color", "#aa0000"), token("body", "Body", "typography", type(14))],
    components: [{
      id: { value: "card" }, name: "Card", root_node_id: { value: "card-root" }, overrides_whitelist: ["box.paint", "box.surface.fills"],
      nodes: [node("card-root", "frame", null, { children: [{ value: "box" }] }), node("box", "rect", "card-root")], ...card,
    }, ...others],
    styles: [{ id: { value: "look" }, name: "Look", kind: "appearance", fills: [fill("look-fill", { color: black })] }],
  }, [node("inst", "instance", null, { component_ref: { value: "card" } }), ...more]);

/** Another project where the same ids stand for other things. */
const target = (): Document =>
  documentOf("target", {
    tokens: [token("brand", "Else", "color", "#00ff00"), token("body", "Else type", "typography", type(40))],
    components: [],
    styles: [{ id: { value: "look" }, name: "Else look", kind: "appearance", fills: [fill("else", { color: { ...black, r: 255 } })] }],
  }, []);

function paste(from: Document, ids = ["inst"], change: (payload: ReturnType<typeof serializeClipboard>) => void = () => {}): Document {
  const payload = serializeClipboard(new DocumentStore({ document: from }).getDocument(), "page", ids);
  change(payload);
  const into = target();
  let count = 0;
  const planned = planClipboardPaste({ document: into, pageId: "page", payload, idFactory: () => ({ value: `copy-${count++}` }), targetAssetHashes: [] });
  if (!planned.ok) throw new Error(`${planned.code}: ${planned.message}`);
  const store = new DocumentStore({ document: into });
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
  if (!applied.ok) throw new Error(applied.error.message);
  return store.getDocument();
}
const named = <T extends { name: string }>(items: readonly T[] | undefined, name: string): T => items!.find((item) => item.name === name)!;
const nameOf = (items: readonly { id: { value: string }; name: string }[] | undefined, id: string | undefined) => items?.find((item) => item.id.value === id)?.name;

describe("a component with locked values", () => {
  const locked = { locked_overrides: ["box.paint", "box.surface.fills"] };

  it("goes into another project with its locks on the same layers", () => {
    const card = named(paste(source(locked)).components, "Card");
    const box = named(card.nodes, "box").id.value;
    expect(box).not.toBe("box");
    expect(card.locked_overrides).toEqual([`${box}.paint`, `${box}.surface.fills`]);
  });

  it("can be the start of a new variant", () => {
    const document = source(locked);
    let count = 0;
    const copied = copyComponent(document, "card", { value: "second" }, "Card/Second", () => ({ value: `new-${count++}` }))!;
    const store = new DocumentStore({ document });
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "CreateComponent", component: copied.component }] }).ok).toBe(true);
    expect(copied.component.locked_overrides).toEqual([`${copied.layerIds.box}.paint`, `${copied.layerIds.box}.surface.fills`]);
  });
});

describe("a line grid that takes its step from a text style", () => {
  const baseline_grid = { offset: 0, step: 24, visible: true, typography_token_id: { value: "body" } };

  it("brings the text style along, of a frame and inside a component", () => {
    const from = source({ nodes: [node("card-root", "frame", null, { children: [{ value: "box" }], baseline_grid }), node("box", "rect", "card-root")] }, [], [node("sheet", "frame", null, { baseline_grid })]);
    const pasted = paste(from, ["inst", "sheet"]);
    const style = (item: Node) => nameOf(pasted.tokens, item.baseline_grid?.typography_token_id?.value);
    expect(style(named(pasted.manifest.pages[0]!.nodes, "sheet"))).toMatch(/^Body/);
    expect(style(named(named(pasted.components, "Card").nodes, "card-root"))).toMatch(/^Body/);
  });

  it("keeps its step when the copy, made by an older version, did not bring the text style", () => {
    const grid = { ...baseline_grid, typography_token_id: { value: "type-of-old" } };
    const from = source({}, [], [node("sheet", "frame", null, { baseline_grid: grid })]);
    from.tokens.push(token("type-of-old", "Old", "typography", type(18)));
    const pasted = paste(from, ["sheet"], (payload) => { payload.tokens = []; });
    expect(named(pasted.manifest.pages[0]!.nodes, "sheet").baseline_grid).toMatchObject({ step: 24, typography_token_id: null });
  });
});

describe("the variants inside a component", () => {
  it("bring the saved style and the variables of their values", () => {
    const variant_axes = [{ name: "State", values: ["Idle", "Hover"] }];
    const variants = [{ combination: { State: "Hover" }, properties: { "box.surface.fills": [fill("tint", { color: black, color_token: "brand" })] } }, { combination: { State: "Idle" }, properties: { "box.style": "look" } }];
    const pasted = paste(source({ variant_axes, variants }));
    const card = named(pasted.components, "Card");
    const box = named(card.nodes, "box").id.value;
    const fills = card.variants![0]!.properties[`${box}.surface.fills`] as unknown as { paint: { color_token: string } }[];
    expect(nameOf(pasted.tokens, fills[0]!.paint.color_token)).toMatch(/^Brand/);
    expect(nameOf(pasted.styles, card.variants![1]!.properties[`${box}.style`] as unknown as string)).toMatch(/^Look/);
  });
});

describe("a deprecated component", () => {
  const deprecation = (id: string) => ({ message: "Use the new one", date: "2026-12-31", replacement_id: { value: id } });

  it("goes into another project without a replacement that is not there, and keeps its message", () => {
    const card = named(paste(source({ deprecation: deprecation("better") }, [simple("better", "Better")])).components, "Card");
    expect(card.deprecation).toEqual({ message: "Use the new one", date: "2026-12-31", replacement_id: null });
  });

  it("names the pasted replacement when that comes along", () => {
    const pasted = paste(source({ deprecation: deprecation("better") }, [simple("better", "Better")], [node("other", "instance", null, { component_ref: { value: "better" } })]), ["inst", "other"]);
    expect(nameOf(pasted.components, named(pasted.components, "Card").deprecation?.replacement_id?.value)).toBe("Better");
  });
});
