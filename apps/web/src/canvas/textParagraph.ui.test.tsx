// text.paragraph.1 in the inspector: alignment and own line height of one layer, several layers and an instance.
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PINNED_FONT_ID, parseId, projectFaceId, resolveInstance, type Document, type Node, type TextBody, type Token } from "@layouthero/core";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { InlineTextEditor } from "./InlineTextEditor.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { LibraryPanel } from "./LibraryPanel.tsx";
import { drawnText, updateNodesTextCommand } from "./textParagraphCommand.ts";
import { StoreHarness, createApi, instanceOf, makeDsDoc, makeNode, textCard } from "./dsUi.fixture.tsx";

const body = (over: Partial<TextBody> = {}): TextBody => ({ characters: "Hello", font_size: 20, font_id: PINNED_FONT_ID, ...over });
const layer = (id: string, over: Partial<TextBody> = {}, node: Partial<Node> = {}) => ({ ...makeNode(id, "text", null, { text: body(over) }), ...node });
const page = (...nodes: Node[]) => makeDsDoc({ components: [], nodes });

function mount(document: Document, selection: string[]) {
  const api = createApi(document);
  render(
    <StoreHarness api={api}>
      {(p) => (
        <InspectorPanel
          document={p.document}
          pageId="page-1"
          selection={selection}
          onCommand={p.onCommand}
          onPreview={p.onPreview}
          onSelectionChange={() => {}}
          onStatus={p.onInfo}
        />
      )}
    </StoreHarness>,
  );
  const node = (id: string) => api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
  return { api, node, text: (id: string) => node(id).text!, revision: () => api.store.getDocument().manifest.revision };
}
/** The chosen side, or null when the layers differ. */
const align = () =>
  within(screen.getByRole("radiogroup", { name: /^Wyrównanie($|:)/ })).getAllByRole<HTMLInputElement>("radio").find((radio) => radio.checked)?.value ?? null;
const choose = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(screen.getByRole("radio", { name }));
const height = () => screen.getByLabelText("Wysokość wiersza");
const reset = () => screen.queryByRole("button", { name: "Użyj wysokości wiersza z fontu" });

const spacing = () => screen.getByLabelText("Odstęp między literami");

describe("letter spacing of text layers", () => {
  it("is set with the keyboard, may be negative, and 0 takes the key away", async () => {
    const user = userEvent.setup();
    const { api, text, revision } = mount(page(layer("a")), ["a"]);
    const before = text("a");
    expect(spacing()).toHaveValue("0");
    spacing().focus();
    await user.keyboard("{Control>}a{/Control}-1,5{Enter}");
    expect(text("a")).toEqual({ ...before, letter_spacing: -1.5 });
    await user.keyboard("{ArrowUp}");
    expect(text("a").letter_spacing).toBe(-0.5);
    await user.keyboard("{Control>}a{/Control}0{Enter}");
    expect(text("a")).toEqual(before);
    expect(revision()).toBe(4);
    for (let i = 0; i < 3; i += 1) expect(api.store.undo().ok).toBe(true);
    expect(text("a")).toEqual(before);
  });

  it("shows mixed layers as mixed and steps each from its own value", () => {
    const { text, revision } = mount(page(layer("a", { letter_spacing: 2 }), layer("b")), ["a", "b"]);
    expect(spacing()).toHaveValue("");
    fireEvent.keyDown(spacing(), { key: "ArrowUp" });
    fireEvent.keyUp(spacing(), { key: "ArrowUp" });
    expect([text("a").letter_spacing, text("b").letter_spacing]).toEqual([3, 1]);
    expect(revision()).toBe(2);
  });

  it("is set by a text style that states one, and stays the layer's own with a style that states none", () => {
    const style = (value: Record<string, unknown>) =>
      ({
        id: parseId("body"), name: "Body", kind: { kind: "typography" }, alias: null,
        value: { font_family: "Inter", font_size: 18, line_height: 30, font_weight: 400, ...value },
      }) as unknown as Token;
    const styled = page(layer("a", { letter_spacing: 3 }, { token_bindings: { typography: parseId("body") } }));
    mount({ ...styled, tokens: [style({ letter_spacing: -1 })] }, ["a"]);
    expect(spacing()).toHaveValue("-1");
    expect(spacing()).toHaveAttribute("readonly");
    cleanup();
    const { text } = mount({ ...styled, tokens: [style({})] }, ["a"]);
    expect(spacing()).toHaveValue("3");
    expect(spacing()).not.toHaveAttribute("readonly");
    fireEvent.keyDown(spacing(), { key: "ArrowUp" });
    fireEvent.keyUp(spacing(), { key: "ArrowUp" });
    expect(text("a").letter_spacing).toBe(4);
    expect(drawnText({ ...styled, tokens: [style({})] }, styled.manifest.pages[0]!.nodes[0]!).letterSpacing).toBe(3);
  });
});

describe("alignment and line height of one text layer", () => {
  it("sets, clears and undoes both, one step each, from the keyboard", async () => {
    const user = userEvent.setup();
    const { api, text, revision } = mount(page(layer("a")), ["a"]);
    const before = text("a");
    expect(align()).toBe("auto");
    expect(height()).toHaveValue("");
    expect(height()).toHaveAttribute("placeholder", "Auto");

    screen.getByRole("radio", { name: "Do środka" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(text("a")).toEqual({ ...before, align: "right" });
    height().focus();
    await user.keyboard("32{Enter}");
    expect(text("a")).toEqual({ ...before, align: "right", line_height: 32 });
    await user.keyboard("{ArrowUp}");
    expect(text("a").line_height).toBe(33);
    expect(revision()).toBe(4);

    await user.click(reset()!);
    await choose(user, "Auto");
    expect(text("a")).toEqual(before);
    expect(reset()).toBeNull();
    for (let i = 0; i < 5; i += 1) expect(api.store.undo().ok).toBe(true);
    expect(text("a")).toEqual(before);
  });

  it("starts from the height of the font when an arrow key is used on Auto", () => {
    const { text } = mount(page(layer("a")), ["a"]);
    fireEvent.keyDown(height(), { key: "ArrowUp" });
    fireEvent.keyUp(height(), { key: "ArrowUp" });
    expect(text("a").line_height).toBe(25); // 20 px Inter is 24.2 px high
  });

  it("refuses a line height below the limit and changes nothing", async () => {
    const user = userEvent.setup();
    const { text, revision } = mount(page(layer("a")), ["a"]);
    await user.type(height(), "3{Enter}");
    expect(height()).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("4 px");
    expect(text("a").line_height).toBeUndefined();
    expect(revision()).toBe(1);
  });

  it("keeps both when the characters or the size change", async () => {
    const user = userEvent.setup();
    const { text } = mount(page(layer("a", { align: "right", line_height: 30 })), ["a"]);
    const size = screen.getByLabelText("Rozmiar tekstu");
    await user.clear(size);
    await user.type(size, "28{Enter}");
    expect(text("a")).toEqual(body({ font_size: 28, align: "right", line_height: 30 }));
  });

  it("shows the line height of the text style and does not edit it", () => {
    const token = {
      id: parseId("body"), name: "Body", kind: { kind: "typography" }, alias: null,
      value: { font_family: "Inter", font_size: 18, line_height: 27, font_weight: 400 },
    } as unknown as Token;
    const document = { ...page(layer("a", { line_height: 50 }, { token_bindings: { typography: parseId("body") } })), tokens: [token] };
    mount(document, ["a"]);
    expect(height()).toHaveValue("27");
    expect(height()).toHaveAttribute("aria-readonly", "true");
    expect(height()).toHaveAccessibleDescription("Krój, grubość, rozmiar i wysokość wiersza ustawia styl tekstu.");
    expect(reset()).toBeNull();
    expect(drawnText(document, document.manifest.pages[0]!.nodes[0]!)).toMatchObject({ fontSize: 18, lineHeight: 27 });
  });

  it("says that an old value has no effect and replaces it with a new one", async () => {
    const user = userEvent.setup();
    const { text } = mount(page(layer("a", { align: "start" } as never)), ["a"]);
    expect(align()).toBe("auto");
    expect(screen.getByText(/których LayoutHero nie może użyć/)).toBeVisible();
    await choose(user, "Do lewej");
    expect(text("a").align).toBe("left");
    expect(screen.queryByText(/których LayoutHero nie może użyć/)).toBeNull();
  });
});

describe("several text layers", () => {
  it("shows mixed values and sets one value on all of them in one step", async () => {
    const user = userEvent.setup();
    const { api, text, revision } = mount(page(layer("a", { align: "left", line_height: 20 }), layer("b", { align: "right" })), ["a", "b"]);
    expect(align()).toBeNull();
    expect(screen.getByRole("radiogroup", { name: "Wyrównanie: Różne" })).toBeVisible();
    expect(height()).toHaveAttribute("placeholder", "Różne");
    await choose(user, "Do środka");
    expect([text("a").align, text("b").align]).toEqual(["center", "center"]);
    expect(revision()).toBe(2);
    expect(screen.getByRole("status")).toHaveTextContent("Zmieniono Wyrównanie. Warstwy: 2.");

    // An arrow key moves every layer from its own height, one without a value from the font's.
    fireEvent.keyDown(height(), { key: "ArrowUp", shiftKey: true });
    fireEvent.keyUp(height(), { key: "ArrowUp" });
    expect([text("a").line_height, text("b").line_height]).toEqual([30, 34]);
    expect(revision()).toBe(3);
    await user.type(height(), "26{Enter}");
    expect([text("a").line_height, text("b").line_height]).toEqual([26, 26]);
    expect(api.store.undo().ok).toBe(true);
    expect([text("a").line_height, text("b").line_height]).toEqual([30, 34]);
  });

  it("stands for the texts alone when another kind of layer is selected too, and refuses a locked one", () => {
    const nodes = [layer("a"), makeNode("r", "rect"), layer("l", {}, { locked: true })];
    const { text, node } = mount(page(...nodes), ["a", "r"]);
    const rect = node("r");
    fireEvent.click(screen.getByRole("radio", { name: "Do środka" }));
    expect(text("a").align).toBe("center");
    expect(node("r")).toEqual(rect);
    const document = page(...nodes);
    for (const ids of [["a", "l"], ["a", "r"], []]) {
      expect(updateNodesTextCommand({ document, pageId: "page-1", ids, change: { align: "left" } }).ok).toBe(false);
    }
    expect(updateNodesTextCommand({ document, pageId: "page-1", ids: ["a"], change: { line_height: 3 } }).ok).toBe(false);
  });
});

describe("components", () => {
  it("lets instances set both after the component allows it, with reset and undo", async () => {
    const user = userEvent.setup();
    const card = textCard("card", "Card", "Hi", { overrides_whitelist: ["card-text.text.characters"] });
    const api = createApi(makeDsDoc({ components: [card], nodes: [instanceOf("i", "card")] }));
    const drawn = () => {
      const document = api.store.getDocument();
      const node = document.manifest.pages[0]!.nodes[0]!;
      return resolveInstance(document, node, "light").resolved_nodes.find((n) => n.node.kind === "text")!.node.text!;
    };
    const library = render(
      <StoreHarness api={api}>
        {(p) => <LibraryPanel document={p.document} pageId="page-1" selection={[]} onCommand={p.onCommand} onPreview={p.onPreview} onStatus={p.onInfo} />}
      </StoreHarness>,
    );
    await user.selectOptions(screen.getByTestId("library-section"), "components");
    if (!screen.queryByTestId("component-detail-panel")) await user.click(screen.getAllByText(/^Card/)[0]!);
    await user.click(screen.getByRole("button", { name: "Pozwól instancjom ustawiać wyrównanie, wysokość wiersza i odstęp między literami" }));
    expect(api.store.getDocument().components[0]!.overrides_whitelist).toEqual([
      "card-text.text.characters", "card-text.text.align", "card-text.text.line_height", "card-text.text.letter_spacing",
    ]);
    expect(screen.queryByRole("button", { name: /Pozwól instancjom/ })).toBeNull();
    library.unmount();

    render(
      <StoreHarness api={api}>
        {(p) => (
          <ComponentInstanceInspector
            document={p.document} pageId="page-1" node={p.document.manifest.pages[0]!.nodes[0]!} disabled={false}
            onCommand={p.onCommand} onPreview={p.onPreview} onError={p.onError} onInfo={p.onInfo}
          />
        )}
      </StoreHarness>,
    );
    await user.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^card-text/ }));
    await user.selectOptions(screen.getByLabelText(/Wyrównanie/i), "right");
    await user.type(screen.getByRole("spinbutton", { name: /Wysokość linii/i }), "22{Enter}");
    expect(drawn()).toMatchObject({ align: "right", line_height: 22, characters: "Hi" });
    await user.type(screen.getByRole("spinbutton", { name: /Odstęp między literami/i }), "-2{Enter}");
    expect(drawn()).toMatchObject({ letter_spacing: -2 });
    await user.selectOptions(screen.getByLabelText(/Wyrównanie/i), "");
    expect(drawn().align).toBeUndefined();
    expect(api.store.undo().ok).toBe(true);
    expect(drawn()).toMatchObject({ align: "right", line_height: 22 });
  });
});

describe("the editor on the canvas", () => {
  it("writes with the drawn size, line height and side", () => {
    const document = page(layer("a", { align: "center", line_height: 30 }));
    render(
      <InlineTextEditor
        nodeId="a" nodeName="A" pageId="page-1" initialText="Hello" {...drawnText(document, document.manifest.pages[0]!.nodes[0]!)}
        rect={{ x: 0, y: 0, width: 200, height: 90 }} camera={{ x: 0, y: 0, zoom: 2 }} onCommit={vi.fn()} onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Edytuj tekst: A")).toHaveStyle({ fontSize: "40px", lineHeight: "60px", textAlign: "center" });
    expect(screen.getByLabelText("Edytuj tekst: A").style.fontOpticalSizing).toBe("none");
    // Chrome on Linux rounds the width of every letter otherwise.
    expect(screen.getByLabelText("Edytuj tekst: A").style.textRendering.toLowerCase()).toBe("geometricprecision");
  });

  it("sets the lines of a project font as the font itself does, unless a height was chosen", () => {
    // The engine reads the line height from the font file; the height of the bundled Inter would move the baseline.
    const sha256 = "a".repeat(64);
    const fonts = [{ sha256, family: "Own (project)", name: "own.ttf", weight: 400, license: "not stated", source: { kind: "file" as const } }];
    const document = { ...page(layer("a", { font_id: `font:${sha256}@400` }), layer("b", { font_id: `font:${sha256}@400`, line_height: 30 })), fonts };
    const editor = (index: number) => (
      <InlineTextEditor
        nodeId={String(index)} nodeName={String(index)} pageId="page-1" initialText="Hello" {...drawnText(document, document.manifest.pages[0]!.nodes[index]!)}
        rect={{ x: 0, y: 0, width: 200, height: 90 }} camera={{ x: 0, y: 0, zoom: 2 }} onCommit={vi.fn()} onCancel={vi.fn()}
      />
    );
    const first = render(editor(0));
    expect(screen.getByLabelText("Edytuj tekst: 0")).toHaveStyle({ lineHeight: "normal" });
    first.unmount();
    render(editor(1));
    expect(screen.getByLabelText("Edytuj tekst: 1")).toHaveStyle({ lineHeight: "60px" });
  });

  it("writes with the letter spacing of the text style", () => {
    const token = {
      id: parseId("wide"), name: "Wide", kind: { kind: "typography" }, alias: null,
      value: { font_family: "Inter", font_size: 20, line_height: 30, font_weight: 400, letter_spacing: 1.5 },
    } as unknown as Token;
    const document = { ...page(layer("a", {}, { token_bindings: { typography: parseId("wide") } })), tokens: [token] };
    render(
      <InlineTextEditor
        nodeId="a" nodeName="A" pageId="page-1" initialText="Hello" {...drawnText(document, document.manifest.pages[0]!.nodes[0]!)}
        rect={{ x: 0, y: 0, width: 200, height: 90 }} camera={{ x: 0, y: 0, zoom: 2 }} onCommit={vi.fn()} onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Edytuj tekst: A")).toHaveStyle({ letterSpacing: "3px" });
  });
});

describe("paragraphs of text layers", () => {
  it("justifies from the row of alignments and ends it with a side, keeping where the last line goes", async () => {
    const user = userEvent.setup();
    const { api, text, revision } = mount(page(layer("a", { align: "center" })), ["a"]);
    await choose(user, "Wyjustowany");
    expect(text("a")).toEqual(body({ align: "center", justify: true }));
    await choose(user, "Do prawej");
    expect(text("a")).toEqual(body({ align: "right" }));
    expect(revision()).toBe(3);
    expect(api.store.undo().ok).toBe(true);
    expect(text("a")).toEqual(body({ align: "center", justify: true }));
  });

  it("places the text at the middle, the bottom and back at the top, which takes the key away", async () => {
    const user = userEvent.setup();
    const { text } = mount(page(layer("a")), ["a"]);
    await choose(user, "Do dołu");
    expect(text("a").vertical_align).toBe("bottom");
    await choose(user, "Do góry");
    expect(text("a")).toEqual(body());
  });

  it("keeps spacing, indent and trim folded until a layer has one, and writes each in one step", async () => {
    const user = userEvent.setup();
    const { api, text, revision } = mount(page(layer("a")), ["a"]);
    const fold = () => document.querySelector<HTMLDetailsElement>("[data-text-paragraph-more]")!;
    expect(fold().open).toBe(false);
    await user.click(screen.getByText("Akapit"));
    await user.type(screen.getByLabelText("Odstęp między akapitami"), "{Control>}a{/Control}12{Enter}");
    await user.type(screen.getByLabelText("Wcięcie pierwszego wiersza"), "{Control>}a{/Control}24{Enter}");
    await user.click(screen.getByRole("checkbox", { name: "Przytnij do wysokości wielkich liter" }));
    expect(text("a")).toEqual(body({ paragraph_spacing: 12, paragraph_indent: 24, trim: "cap" }));
    expect(revision()).toBe(4);
    await user.type(screen.getByLabelText("Odstęp między akapitami"), "{Control>}a{/Control}0{Enter}");
    expect(text("a").paragraph_spacing).toBeUndefined();
    expect(api.store.undo().ok).toBe(true);
    cleanup();
    mount(page(layer("b", { trim: "cap" })), ["b"]);
    expect(fold().open).toBe(true);
  });

  it("refuses a number outside the limits and changes nothing", async () => {
    const user = userEvent.setup();
    const { revision } = mount(page(layer("a")), ["a"]);
    await user.click(screen.getByText("Akapit"));
    await user.type(screen.getByLabelText("Odstęp między akapitami"), "{Control>}a{/Control}1001{Enter}");
    expect(revision()).toBe(1);
  });

  it("sets one value on several layers in one step and shows mixed ones as mixed", async () => {
    const user = userEvent.setup();
    const { text, revision } = mount(page(layer("a", { vertical_align: "middle", trim: "cap" }), layer("b")), ["a", "b"]);
    const box = () => screen.getByRole<HTMLInputElement>("checkbox", { name: "Przytnij do wysokości wielkich liter" });
    expect(box().indeterminate).toBe(true);
    expect(screen.getByText("Wyrównanie w pionie: Różne")).toBeInTheDocument();
    await choose(user, "Wyjustowany");
    expect([text("a").justify, text("b").justify]).toEqual([true, true]);
    expect(revision()).toBe(2);
    await user.click(box());
    expect([text("a").trim, text("b").trim]).toEqual(["cap", "cap"]);
  });

  it("turns forced breaks into line feeds when the last block field goes", async () => {
    const user = userEvent.setup();
    const { text } = mount(page(layer("a", { characters: "a\u2028b", paragraph_spacing: 4 })), ["a"]);
    await user.type(screen.getByLabelText("Odstęp między akapitami"), "{Control>}a{/Control}0{Enter}");
    expect(text("a").characters).toBe("a\nb");
  });
});

describe("the language of the letters (V5-E03, 0.3.10)", () => {
  const field = () => screen.queryByRole<HTMLSelectElement>("combobox", { name: "Język znaków" });
  const unfold = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByText("Akapit"));

  it("is not there for a text without such letters and without a setting", () => {
    mount(page(layer("a")), ["a"]);
    expect(field()).toBeNull();
  });

  it("is folded, sets the language of the layer and takes it away again", async () => {
    const user = userEvent.setup();
    const { text, revision } = mount(page(layer("a", { characters: "漢字" })), ["a"]);
    expect(field()?.closest("details")?.open).toBe(false);
    await unfold(user);
    expect(field()).toHaveValue("project");
    await user.selectOptions(field()!, "ko");
    expect(text("a").language).toBe("ko");
    await user.selectOptions(field()!, "project");
    expect("language" in text("a")).toBe(false);
    expect(revision()).toBe(3);
  });

  it("shows several layers that differ as mixed and sets all in one step", async () => {
    const user = userEvent.setup();
    const { text, revision } = mount(page(layer("a", { characters: "漢", language: "ja" }), layer("b", { characters: "abc" })), ["a", "b"]);
    expect(field()).toHaveValue("mixed");
    await user.selectOptions(field()!, "ko");
    expect([text("a").language, text("b").language]).toEqual(["ko", "ko"]);
    expect(revision()).toBe(2);
  });
});

describe("the weight menu of a variable file", () => {
  it("names a weight between its steps instead of showing the lightest", () => {
    const sha256 = "c".repeat(64);
    const document = page(layer("a", { font_id: projectFaceId(sha256, 537) }));
    mount({ ...document, fonts: [{ sha256, family: "Box Flex", name: "box-variable.ttf", weight: 400, weight_range: [100, 900], license: "test", source: { kind: "file" } }] }, ["a"]);
    expect(screen.getByLabelText("Grubość")).toHaveValue("537");
  });
});
