// Font family and weight in the inspector: one layer, several layers, a text style and a font that is not there.
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PINNED_FONT_ID, parseId, type Document, type Node, type Token } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { drawnText } from "./textParagraphCommand.ts";
import { StoreHarness, createApi, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

const layer = (id: string, font_id = PINNED_FONT_ID, over: Partial<Node> = {}): Node =>
  ({ ...makeNode(id, "text", null, { text: { characters: "Hello", font_size: 20, font_id, align: "right" } }), ...over }) as Node;
const page = (...nodes: Node[]) => makeDsDoc({ components: [], nodes });
const style = (font_family: string, font_weight: number) =>
  ({ id: parseId("body"), name: "Body", kind: { kind: "typography" }, alias: null, value: { font_family, font_size: 18, line_height: 27, font_weight } }) as unknown as Token;

function mount(document: Document, selection: string[]) {
  const api = createApi(document);
  render(
    <StoreHarness api={api}>
      {(p) => (
        <InspectorPanel document={p.document} pageId="page-1" selection={selection} onCommand={p.onCommand} onPreview={p.onPreview} onSelectionChange={() => {}} onStatus={p.onInfo} />
      )}
    </StoreHarness>,
  );
  return { api, text: (id: string) => api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!.text! };
}
const family = () => screen.getByLabelText<HTMLSelectElement>("Krój pisma");
const weight = () => screen.getByLabelText<HTMLSelectElement>("Grubość");
const names = (select: HTMLElement) => within(select).getAllByRole("option").map((option) => option.textContent);

describe("font of text layers", () => {
  it("offers the faces the engine draws and changes one thing in one undo step", async () => {
    const user = userEvent.setup();
    const { api, text } = mount(page(layer("a")), ["a"]);
    const before = text("a");
    expect(names(family())).toEqual(["Inter", "Noto Sans Hebrew", "Amiri"]);
    expect(names(weight())).toEqual(["Regular", "Medium", "SemiBold", "Bold"]);
    await user.selectOptions(weight(), "SemiBold");
    expect(text("a")).toEqual({ ...before, font_id: "inter-semibold-4.0" });
    expect(weight()).toHaveDisplayValue("SemiBold");
    expect(drawnText(api.store.getDocument(), api.store.getDocument().manifest.pages[0]!.nodes[0]!)).toMatchObject({ fontWeight: 600, fontId: "inter-semibold-4.0" });

    // A family with one weight keeps the rest of the text and locks the weight.
    await user.selectOptions(family(), "Amiri");
    expect(text("a")).toEqual({ ...before, font_id: "amiri-regular-1.001" });
    expect(weight()).toBeDisabled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.store.undo().ok).toBe(true);
    expect(api.store.undo().ok).toBe(true);
    expect(text("a")).toEqual(before);
  });

  it("sets one weight on several layers in one step, each in its own family", async () => {
    const user = userEvent.setup();
    const { api, text } = mount(page(layer("a"), layer("b", "inter-bold-4.0"), layer("c", "amiri-regular-1.001")), ["a", "b", "c"]);
    expect(family()).toHaveDisplayValue("Różne");
    expect(weight()).toHaveDisplayValue("Różne");
    await user.selectOptions(weight(), "Medium");
    expect(["a", "b", "c"].map((id) => text(id).font_id)).toEqual(["inter-medium-4.0", "inter-medium-4.0", "amiri-regular-1.001"]);
    expect(api.store.getDocument().manifest.revision).toBe(2);
  });

  it("shows the face of the text style and leaves the change to the style", () => {
    const styled = (token: Token) => ({ ...page(layer("a", PINNED_FONT_ID, { token_bindings: { typography: parseId("body") } })), tokens: [token] });
    mount(styled(style("Inter", 800)), ["a"]);
    expect(family()).toHaveDisplayValue("Inter");
    expect(weight()).toHaveDisplayValue("Bold");
    expect(family()).toBeDisabled();
    expect(weight()).toBeDisabled();
    expect(screen.getByLabelText("Rozmiar tekstu")).toHaveValue("18");
    expect(screen.getByLabelText("Rozmiar tekstu")).toHaveAttribute("aria-readonly", "true");
    expect(screen.getByText("Krój, grubość, rozmiar i wysokość wiersza ustawia styl tekstu.")).toBeVisible();
  });

  it("names a font that is not there and replaces it with one click", async () => {
    const user = userEvent.setup();
    const { text } = mount(page(layer("a", "georgia")), ["a"]);
    expect(family()).toHaveDisplayValue("georgia");
    expect(weight()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("LayoutHero nie ma czcionki georgia");
    await user.click(screen.getByRole("button", { name: "Użyj Inter" }));
    expect(text("a").font_id).toBe(PINNED_FONT_ID);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
