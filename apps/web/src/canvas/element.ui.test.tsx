// What a layer is in the exported code (export.elements.1): the Element part of the inspector, the mark in the
// list of layers and the outline of the page.
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toJson, type Component, type Document, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { LayerTree } from "./LayerTree.tsx";
import { PageOutline } from "./PageOutline.tsx";
import { StoreHarness, createApi, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

/** The fixture keeps the fields it knows; the record comes on top. */
const made = (id: string, kind: Node["kind"], parent: string | null = null, extra: Partial<Node> = {}): Node => ({
  ...makeNode(id, kind, parent, extra),
  ...(extra.element ? { element: extra.element } : {}),
});
const text = (id: string, words: string, parent: string | null = null, extra: Partial<Node> = {}): Node =>
  made(id, "text", parent, { text: { characters: words, font_id: "inter-regular-4.0", font_size: 16 }, ...extra });
const frame = (id: string, children: string[], extra: Partial<Node> = {}, parent: string | null = null): Node =>
  made(id, "frame", parent, { children: children.map((value) => ({ value })), ...extra });
const page = (...nodes: Node[]) => makeDsDoc({ components: [], nodes });

function mount(document: Document, selection: string[]) {
  const api = createApi(document);
  const chosen: string[][] = [];
  render(
    <StoreHarness api={api}>
      {(p) => (
        <>
          <InspectorPanel document={p.document} pageId="page-1" selection={selection} onCommand={p.onCommand} onPreview={p.onPreview} onSelectionChange={() => {}} onStatus={p.onInfo} />
          <LayerTree document={p.document} pageId="page-1" selection={selection} onSelectionChange={() => {}} onCommand={p.onCommand} />
          <PageOutline document={p.document} pageId="page-1" selection={selection} onSelect={(ids) => chosen.push(ids)} onCommand={p.onCommand} />
        </>
      )}
    </StoreHarness>,
  );
  const node = (id: string) => api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
  return { api, node, chosen };
}
const tagField = () => screen.getByLabelText("Znacznik HTML") as HTMLSelectElement;
const roleField = () => screen.getByLabelText("Rola") as HTMLSelectElement;
const options = (select: HTMLSelectElement) => [...select.options].map((option) => option.textContent);
const row = (name: RegExp) => screen.getByRole("treeitem", { name });
const openOutline = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByText("Konspekt strony"));
  return screen.getByTestId("page-outline");
};

describe("the Element part of the inspector", () => {
  it("shows what the export chooses first, sets a heading level and takes it away, one undo step each", async () => {
    const user = userEvent.setup();
    const { api, node } = mount(page(text("t", "Menu")), ["t"]);
    expect(tagField().value).toBe("");
    expect(options(tagField()).slice(0, 3)).toEqual(["Automatycznie: Akapit", "Akapit (p)", "Nagłówek 1 (h1)"]);
    expect(options(tagField())).not.toContain("Nawigacja (nav)");
    await user.selectOptions(tagField(), "h2");
    expect(node("t").element).toEqual({ tag: "h2" });
    await user.selectOptions(tagField(), "");
    expect(node("t")).not.toHaveProperty("element");
    expect(api.store.getDocument().manifest.revision).toBe(3);
    api.store.undo();
    api.store.undo();
    expect(toJson(api.store.getDocument())).not.toContain("element");
  });

  it("offers a frame its own tags and the roles, and a shape only the roles", async () => {
    const user = userEvent.setup();
    const { node } = mount(page(frame("f", [])), ["f"]);
    expect(options(tagField())).toContain("Nawigacja (nav)");
    expect(options(tagField())).not.toContain("Nagłówek 1 (h1)");
    await user.selectOptions(tagField(), "nav");
    await user.selectOptions(roleField(), "search");
    expect(node("f").element).toEqual({ tag: "nav", role: "search" });
    await user.selectOptions(roleField(), "");
    expect(node("f").element).toEqual({ tag: "nav" });
  });

  it("has no tag field for a shape", () => {
    mount(page(makeNode("r", "rect", null)), ["r"]);
    expect(screen.queryByLabelText("Znacznik HTML")).toBeNull();
    expect(roleField()).toBeInTheDocument();
  });

  it("asks whether a button sends its form, and drops the answer with the button", async () => {
    const user = userEvent.setup();
    const { node } = mount(page(text("t", "Send")), ["t"]);
    expect(screen.queryByLabelText("Wysyła formularz")).toBeNull();
    await user.selectOptions(tagField(), "button");
    await user.click(screen.getByLabelText("Wysyła formularz"));
    expect(node("t").element).toEqual({ tag: "button", submit: true });
    await user.selectOptions(tagField(), "p");
    expect(node("t").element).toEqual({ tag: "p" });
  });

  it("lets a button that is one by its role send its form", async () => {
    const user = userEvent.setup();
    const { node } = mount(page({ ...text("t", "Send"), semantic_role: "button" }), ["t"]);
    await user.click(screen.getByLabelText("Wysyła formularz"));
    expect(node("t").element).toEqual({ tag: "button", submit: true });
    await user.click(screen.getByLabelText("Wysyła formularz"));
    expect(node("t").element).toEqual({ tag: "button" });
  });

  /** An instance of a component whose root has this record. */
  const instanceOf = (kind: Node["kind"], element: Node["element"], own: Partial<Node> = {}) => {
    const root = made("tpl", kind, null, { element: element!, ...(kind === "text" ? { text: { characters: "Send", font_id: "inter-regular-4.0", font_size: 16 } } : {}) });
    const component = { id: { value: "part" }, name: "Part", root_node_id: root.id, nodes: [root], overrides_whitelist: [] } as unknown as Component;
    return makeDsDoc({ components: [component], nodes: [made("one", "instance", null, { component_ref: { value: "part" }, ...own })] });
  };

  it("shows on an instance what its component gives: that it sends its form, and its role", () => {
    mount(instanceOf("frame", { tag: "button", submit: true, role: "tab" }), ["one"]);
    expect(screen.getByLabelText("Wysyła formularz")).toBeChecked();
    // The instance cannot take it back: that is changed in the component.
    expect(screen.getByLabelText("Wysyła formularz")).toBeDisabled();
    expect(roleField().value).toBe("");
    expect(options(roleField())[0]).toBe("Automatycznie: Karta");
  });

  it("gives a role to an instance that holds a tag its component no longer takes", async () => {
    const user = userEvent.setup();
    const { node } = mount(instanceOf("frame", undefined, { element: { tag: "h2" } }), ["one"]);
    await user.selectOptions(roleField(), "group");
    expect(node("one").element).toEqual({ role: "group" });
  });

  it("says when the export writes the layer as something else", () => {
    mount(page(frame("outer", ["inner"], { element: { tag: "button" } }), frame("inner", [], { element: { tag: "a" } }, "outer")), ["inner"]);
    expect(screen.getByText("W tym miejscu eksport zapisze to jako: Blok.")).toBeInTheDocument();
  });

  it("cannot change a locked layer", () => {
    mount(page(text("t", "Menu", null, { locked: true })), ["t"]);
    expect(tagField()).toBeDisabled();
    expect(roleField()).toBeDisabled();
  });
});

describe("the mark in the list of layers", () => {
  it("shows the heading level and the tag, also the component's on an instance, and nothing for a plain layer", () => {
    const root = made("tpl", "frame", null, { element: { tag: "article" } });
    const component = { id: { value: "card" }, name: "Card", root_node_id: root.id, nodes: [root], overrides_whitelist: [] } as unknown as Component;
    mount(
      makeDsDoc({
        components: [component],
        nodes: [
          text("Title", "Hi", null, { element: { tag: "h1" } }),
          frame("Menu", [], { element: { tag: "nav" } }),
          text("Plain", "Hi"),
          makeNode("Card one", "instance", null, { component_ref: { value: "card" } }),
        ],
      }),
      [],
    );
    expect(within(row(/^Title/)).getByText("H1")).toBeInTheDocument();
    expect(row(/^Title/)).toHaveAccessibleName(/H1/);
    expect(within(row(/^Menu/)).getByText("nav")).toBeInTheDocument();
    expect(within(row(/^Card one/)).getByText("article")).toBeInTheDocument();
    expect(row(/^Plain/).querySelector(".lh-element-mark")).toBeNull();
  });
});

describe("the outline of the page", () => {
  const nodes = () => [
    frame("content", ["title", "sub"], { element: { tag: "main" } }),
    text("title", "Structure", "content", { element: { tag: "h1" } }),
    text("sub", "Details", "content", { element: { tag: "h3" } }),
  ];

  it("lists landmarks and headings in order, selects a layer and changes a level", async () => {
    const user = userEvent.setup();
    const { node, chosen } = mount(page(...nodes()), []);
    const outline = await openOutline(user);
    expect(within(outline).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Główna treść: content",
      "Nagłówek 1: Structure",
      "Nagłówek 3: Details",
    ]);
    await user.click(within(outline).getByRole("button", { name: "Nagłówek 3: Details" }));
    expect(chosen).toEqual([["sub"]]);
    await user.selectOptions(within(outline).getByLabelText("Poziom nagłówka „Details”"), "2");
    expect(node("sub").element).toEqual({ tag: "h2" });
    expect(within(outline).getByRole("button", { name: "Nagłówek 2: Details" })).toBeInTheDocument();
  });

  it("offers no level that the document would refuse: a locked heading, and a box that is one by its role", async () => {
    const user = userEvent.setup();
    mount(page(text("t", "Menu", null, { locked: true, element: { tag: "h1" } }), { ...frame("box", []), semantic_role: "heading" }), []);
    const outline = await openOutline(user);
    expect(within(outline).getByLabelText("Poziom nagłówka „Menu”")).toBeDisabled();
    expect(within(outline).getByRole("button", { name: "Nagłówek 2: box" })).toBeInTheDocument();
    expect(within(outline).queryByLabelText("Poziom nagłówka „box”")).toBeNull();
  });

  it("says how to start when the page has none", async () => {
    const user = userEvent.setup();
    mount(page(text("t", "Menu")), []);
    expect(within(await openOutline(user)).getByText(/Nie ma jeszcze nagłówków/)).toBeInTheDocument();
  });

  it("is reached and used with the keyboard", async () => {
    const user = userEvent.setup();
    const { chosen } = mount(page(...nodes()), []);
    const outline = await openOutline(user);
    within(outline).getByText("Konspekt strony").focus();
    await user.tab();
    expect(document.activeElement).toHaveAttribute("data-outline-layer", "content");
    await user.keyboard("{Enter}");
    await user.tab();
    await user.tab();
    expect(document.activeElement).toHaveAttribute("data-outline-level", "title");
    expect(chosen).toEqual([["content"]]);
  });
});
