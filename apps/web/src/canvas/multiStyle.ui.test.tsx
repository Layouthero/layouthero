// What several chosen layers have in common in the inspector: text, fill and stroke, also when only some of them have it.
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentStore, PINNED_FONT_ID, type Node, type StrokeLayer, type Token } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { strokeOf, strokeOperations } from "./strokeCommand.ts";
import { StoreHarness, createApi, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

const stroke = (thickness: number, r: number, id = "s1"): StrokeLayer => ({ id, visible: true, thickness, align: "inner", cap: "butt", join: "miter", dash: [], color: { r, g: 0, b: 0, a: 128 } });
const text = (id: string, font_size: number) => makeNode(id, "text", null, { text: { characters: "Hi", font_size, font_id: PINNED_FONT_ID } });
const box = (id: string, strokes: StrokeLayer[] = []): Node => ({ ...makeNode(id, "rect"), ...(strokes.length > 0 ? { surface: { strokes } } : {}) });
const page = (...nodes: Node[]) => makeDsDoc({ components: [], nodes });
const withTokens = (document: ReturnType<typeof page>, tokens: Token[]) => (tokens.length > 0 ? { ...document, tokens: [...document.tokens, ...tokens] } : document);

function mount(nodes: Node[], tokens: Token[] = []) {
  const api = createApi(withTokens(page(...nodes), tokens));
  render(
    <StoreHarness api={api}>
      {(p) => (
        <InspectorPanel document={p.document} pageId="page-1" selection={nodes.map((node) => node.id.value)} onCommand={p.onCommand} onPreview={p.onPreview} onSelectionChange={() => {}} onStatus={p.onInfo} />
      )}
    </StoreHarness>,
  );
  const node = (id: string) => api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
  return { api, node, revision: () => api.store.getDocument().manifest.revision };
}
const part = (id: string) => document.querySelector<HTMLElement>(`[data-section="${id}"]`);

describe("the style of several layers", () => {
  it("has the stroke of all of them: mixed values, one colour and one width in one step each, then none", async () => {
    const user = userEvent.setup();
    const { api, node, revision } = mount([box("a", [stroke(1, 10)]), box("b", [stroke(4, 20)]), box("c")]);
    const width = screen.getByLabelText("Grubość obrysu");
    expect(width).toHaveAttribute("placeholder", "Różne");
    expect(within(part("strokes")!).getByText("2 z 3")).toBeInTheDocument();
    await user.type(width, "3{Enter}");
    expect([node("a"), node("b"), node("c")].map((n) => strokeOf(n)?.thickness)).toEqual([3, 3, undefined]);
    expect(revision()).toBe(2);

    await user.click(screen.getByRole("button", { name: "Dodaj obrys do warstw bez obrysu" }));
    expect(strokeOf(node("c"))?.thickness).toBe(1);
    const code = screen.getByRole("textbox", { name: "Kolor obrysu" });
    expect(code).toHaveAttribute("placeholder", "Różne");
    // Two colours are not the same as no colour, and a code reads from the left in every language.
    const swatch = screen.getByRole("button", { name: /Kolor obrysu/ });
    expect(swatch).toHaveAttribute("data-empty", "mixed");
    expect(code).not.toHaveAttribute("dir");
    await user.type(code, "#0A141E{Enter}");
    expect(swatch).not.toHaveAttribute("data-empty");
    expect(code).toHaveAttribute("dir", "ltr");
    // Each layer keeps the opacity and the place of its own stroke.
    expect(strokeOf(node("a"))).toMatchObject({ align: "inner", color: { r: 10, g: 20, b: 30, a: 128 } });
    expect(strokeOf(node("c"))).toMatchObject({ align: "center", color: { r: 10, g: 20, b: 30, a: 255 } });
    expect(revision()).toBe(4);

    await user.click(screen.getByRole("button", { name: "Usuń obrys z zaznaczonych warstw" }));
    expect([node("a"), node("b"), node("c")].map(strokeOf)).toEqual([null, null, null]);
    expect(api.store.undo().ok).toBe(true);
    expect(strokeOf(node("a"))?.thickness).toBe(3);
  });

  it("says how many layers changed, also where a colour takes the place of a token", async () => {
    const user = userEvent.setup();
    const bound = (id: string): Node => ({ ...box(id), token_bindings: { fill: { value: "brand" } } }) as Node;
    const { node } = mount([bound("a"), bound("b"), box("c")], [{ id: { value: "brand" }, name: "Brand", kind: { kind: "color" }, value: { r: 1, g: 2, b: 3, a: 255 }, alias: null } as Token]);
    await user.clear(screen.getByRole("textbox", { name: "Wypełnienie" }));
    await user.type(screen.getByRole("textbox", { name: "Wypełnienie" }), "#0A141E{Enter}");
    expect(["a", "b", "c"].map((id) => [node(id).paint, node(id).token_bindings?.fill ?? null])).toEqual(["a", "b", "c"].map(() => [{ kind: "solid", r: 10, g: 20, b: 30, a: 255 }, null]));
    expect(screen.getByText("Zmieniono Wypełnienie. Warstwy: 3.")).toBeInTheDocument();
  });

  it("outlines the letters of a text, which keeps none of the entries an old file held there", () => {
    const words = { ...text("t", 20), surface: { strokes: [stroke(9, 9)] } };
    const store = new DocumentStore({ document: page(words, text("u", 20)) });
    const stored = store.getDocument();
    const all = stored.manifest.pages[0]!.nodes;
    expect(all.map(strokeOf)).toEqual([null, null]);
    const [first] = strokeOperations(stored, all, { kind: "add" });
    expect(first).toMatchObject({ patch: { surface: { on_content: true, strokes: [{ thickness: 1 }] } } });
  });

  it("has the text and the fill of the layers that have them, and says how many these are", async () => {
    const user = userEvent.setup();
    const { api, node, revision } = mount([text("t", 20), text("u", 30), box("r"), makeNode("g", "group")]);
    expect(within(part("text")!).getByText("2 z 4")).toBeInTheDocument();
    expect(within(part("fills")!).getByText("3 z 4")).toBeInTheDocument();
    const size = screen.getByLabelText("Rozmiar tekstu");
    expect(size).toHaveAttribute("placeholder", "Różne");
    await user.type(size, "24{Enter}");
    expect([node("t").text!.font_size, node("u").text!.font_size]).toEqual([24, 24]);
    expect(revision()).toBe(2);
    expect(api.store.undo().ok).toBe(true);
    expect([node("t").text!.font_size, node("u").text!.font_size]).toEqual([20, 30]);
  });

  it("leaves a layer with more strokes, and one that cannot have any, as it is", () => {
    const nodes = [box("a", [stroke(1, 1, "s1"), stroke(2, 2, "s2")]), makeNode("g", "group"), box("b", [stroke(2, 5)])];
    const store = new DocumentStore({ document: page(...nodes) });
    const stored = store.getDocument();
    const all = stored.manifest.pages[0]!.nodes;
    expect(all.map((node) => strokeOf(node)?.thickness ?? null)).toEqual([null, null, 2]);
    expect(strokeOperations(stored, all, { kind: "thicknessBy", delta: -5 })).toHaveLength(1);
    expect(strokeOperations(stored, all, { kind: "thickness", thickness: 2 })).toEqual([]);
    expect(strokeOperations(stored, all, { kind: "add" })).toEqual([]);
  });
});
