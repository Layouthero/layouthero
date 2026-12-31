// What a screen reader hears, and the language (export.reading.1): the fields in the inspector.
import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toJson, type Component, type Document, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { StoreHarness, createApi, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

/** The fixture keeps the fields it knows; the others come on top. */
const made = (id: string, kind: Node["kind"], extra: Partial<Node> = {}): Node => ({ ...makeNode(id, kind, null, extra), ...extra });
const picture = (id: string, extra: Partial<Node> = {}) => made(id, "image", { asset_ref: "a".repeat(64), ...extra });
const words = (id: string, characters: string) => made(id, "text", { text: { characters, font_id: "inter-regular-4.0", font_size: 16 } });

function mount(document: Document, selection: string[]) {
  const api = createApi(document);
  render(
    <StoreHarness api={api}>
      {(p) => <InspectorPanel document={p.document} pageId="page-1" selection={selection} onCommand={p.onCommand} onPreview={p.onPreview} onSelectionChange={() => {}} onStatus={p.onInfo} />}
    </StoreHarness>,
  );
  const node = (id: string) => api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
  return { api, node };
}
const page = (...nodes: Node[]) => makeDsDoc({ components: [], nodes });
const alt = () => screen.getByLabelText("Tekst alternatywny: co pokazuje obraz") as HTMLTextAreaElement;
const label = () => screen.getByLabelText("Nazwa czytana na głos") as HTMLInputElement;
const decorative = () => screen.getByLabelText("Dekoracyjna: czytnik ekranu ją pomija") as HTMLInputElement;
const select = (name: string) => screen.getByLabelText(name) as HTMLSelectElement;

describe("the screen reader part of the inspector", () => {
  it("stores the alt text when it is left, one undo step, and nothing for no change", async () => {
    const user = userEvent.setup();
    const { api, node } = mount(page(picture("p")), ["p"]);
    await user.type(alt(), "Góry o świcie{Enter}");
    expect(node("p").accessibility).toEqual({ alt: "Góry o świcie" });
    await user.click(alt());
    await user.tab();
    expect(api.store.getDocument().manifest.revision).toBe(2);
    api.store.undo();
    expect(toJson(api.store.getDocument())).not.toContain("accessibility");
  });

  // A press on the canvas takes the selection away without taking the focus from the field first.
  it("keeps what was typed when the selection moves while the field has the focus", async () => {
    const user = userEvent.setup();
    const api = createApi(page(picture("p"), picture("q")));
    const panel = (selection: string[]) => (
      <StoreHarness api={api}>
        {(p) => <InspectorPanel document={p.document} pageId="page-1" selection={selection} onCommand={p.onCommand} onPreview={p.onPreview} onSelectionChange={() => {}} onStatus={p.onInfo} />}
      </StoreHarness>
    );
    const view = render(panel(["p"]));
    await user.type(alt(), "A lake");
    view.rerender(panel(["q"]));
    const record = () => api.store.getDocument().manifest.pages[0]!.nodes[0]!.accessibility;
    expect(record()).toEqual({ alt: "A lake" });
    expect(alt().value).toBe("");
    // Once, not again when the field that stored it goes away.
    view.rerender(panel([]));
    expect(api.store.getDocument().manifest.revision).toBe(2);
  });

  it("leaves the keyboard in the field after Enter", async () => {
    const user = userEvent.setup();
    const { api, node } = mount(page(picture("p"), made("b", "frame", { element: { tag: "button" } })), ["p"]);
    await user.type(alt(), "A lake{Enter}");
    expect(node("p").accessibility).toEqual({ alt: "A lake" });
    expect(document.activeElement).toBe(alt());
    await user.tab();
    expect(api.store.getDocument().manifest.revision).toBe(2);
  });

  it("takes back what was typed with Escape", async () => {
    const user = userEvent.setup();
    const { node } = mount(page(picture("p", { accessibility: { alt: "A face" } })), ["p"]);
    await user.type(alt(), " and more{Escape}");
    expect(alt().value).toBe("A face");
    await user.tab();
    expect(node("p").accessibility).toEqual({ alt: "A face" });
  });

  it("marks a picture decorative and takes the mark away", async () => {
    const user = userEvent.setup();
    const { node } = mount(page(picture("p")), ["p"]);
    await user.click(decorative());
    expect(node("p").accessibility).toEqual({ decorative: true });
    expect(alt()).toBeDisabled();
    await user.click(decorative());
    expect(node("p")).not.toHaveProperty("accessibility");
  });

  it("asks a button its name and has no part for a paragraph", async () => {
    const user = userEvent.setup();
    const { node } = mount(page(made("b", "frame", { element: { tag: "button" } })), ["b"]);
    await user.click(screen.getByText("Dla czytników ekranu"));
    await user.type(label(), "Zamknij{Enter}");
    expect(node("b").accessibility).toEqual({ label: "Zamknij" });
  });

  it("has nothing to ask about a plain paragraph", () => {
    mount(page(words("t", "Menu")), ["t"]);
    expect(screen.queryByText("Dla czytników ekranu")).toBeNull();
  });

  it("says that a private layer keeps its text", () => {
    mount(page(picture("p", { semantic_role: "private" })), ["p"]);
    expect(screen.getByText(/Ta warstwa jest prywatna/)).toBeInTheDocument();
  });

  it("shows what the component says, and asks an instance with another drawing for its own name", async () => {
    const drawing = { icon: { set: "lucide", name: "search", version: "1", license: "ISC" }, surface: { curves: [], drawing_box: { width: 24, height: 24, line_width: 2 } } } as Partial<Node>;
    const root = made("glyph", "rect", { ...drawing, accessibility: { label: "Search" } });
    const component = { id: { value: "c" }, name: "Glyph", root_node_id: { value: "glyph" }, nodes: [root], overrides_whitelist: ["icon"], variant_axes: [], variants: [] } as unknown as Component;
    const instance = (overrides: Record<string, unknown>) => made("i", "instance", { component_ref: { value: "c" }, overrides });
    const same = makeDsDoc({ components: [component], nodes: [instance({})] });
    const { unmount } = render(<InspectorPanel document={same} pageId="page-1" selection={["i"]} onCommand={() => ({ ok: true }) as never} onSelectionChange={() => {}} />);
    await userEvent.setup().click(screen.getByText("Dla czytników ekranu"));
    expect(label().placeholder).toBe("Z komponentu: Search");
    unmount();
    const swapped = makeDsDoc({ components: [component], nodes: [instance({ icon: { icon: { set: "lucide", name: "bell", version: "1", license: "ISC" }, drawing_box: { width: 24, height: 24, line_width: 2 }, curves: [] } })] });
    render(<InspectorPanel document={swapped} pageId="page-1" selection={["i"]} onCommand={() => ({ ok: true }) as never} onSelectionChange={() => {}} />);
    expect(screen.getByText(/potrzebuje własnej nazwy/)).toBeInTheDocument();
    expect(label().placeholder).toBe("");
  });
});

describe("the language, while nothing is selected", () => {
  const polish = () => page(words("t", "Zamów kawę i ciastko na jutro, to jest dla nas"));

  it("shows the guess as a guess until one is chosen, for the project and for a page", async () => {
    const user = userEvent.setup();
    const { api } = mount(polish(), []);
    const project = select("Język projektu");
    expect(project.value).toBe("");
    expect(project.options[0]!.textContent).toBe("Odgadnięty: Polski (pl)");
    expect(select("Język tej strony").options[0]!.textContent).toBe("Odgadnięty: Polski (pl)");
    expect(toJson(api.store.getDocument())).not.toContain("language");
    await user.selectOptions(project, "de");
    expect(api.store.getDocument().manifest.language).toBe("de");
    await user.selectOptions(select("Język tej strony"), "en");
    expect(api.store.getDocument().manifest.pages[0]!.language).toBe("en");
    expect(select("Język tej strony").options[0]!.textContent).toBe("Jak w projekcie: Niemiecki (de)");
    await user.selectOptions(select("Język tej strony"), "");
    await user.selectOptions(select("Język projektu"), "");
    expect(toJson(api.store.getDocument())).not.toContain("language");
  });

  it("puts the keyboard on the list after a code entered with Enter, since its field goes", async () => {
    const user = userEvent.setup();
    mount(page(words("t", "Hello")), []);
    const chosen = () => window.document.querySelector<HTMLSelectElement>('[data-field="project-language"]')!;
    await user.selectOptions(chosen(), "other");
    await user.type(window.document.querySelector<HTMLInputElement>('[data-field="project-language-code"]')!, "gsw{Enter}");
    expect(chosen().value).toBe("gsw");
    await waitFor(() => expect(window.document.activeElement).toBe(chosen()));
  });

  it("takes another code, and says when it is none", async () => {
    const user = userEvent.setup();
    const { api } = mount(polish(), []);
    await user.selectOptions(select("Język projektu"), "other");
    await user.type(screen.getByLabelText("Kod języka"), "polski język{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Wpisz kod języka");
    expect(api.store.getDocument().manifest).not.toHaveProperty("language");
    await user.clear(screen.getByLabelText("Kod języka"));
    await user.type(screen.getByLabelText("Kod języka"), "de-CH{Enter}");
    expect(api.store.getDocument().manifest.language).toBe("de-CH");
    expect(select("Język projektu").value).toBe("de-CH");
  });
});
