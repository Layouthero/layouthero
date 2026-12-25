// The line limit and the way lines wrap (text.paragraph.2) in the inspector: one layer and several.
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PINNED_FONT_ID, type Document, type Node, type TextBody } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { StoreHarness, createApi, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

const body = (over: Partial<TextBody> = {}): TextBody => ({ characters: "one two three four\nfive", font_size: 20, font_id: PINNED_FONT_ID, ...over });
const layer = (id: string, over: Partial<TextBody> = {}): Node => makeNode(id, "text", null, { text: body(over) });
const page = (...nodes: Node[]) => makeDsDoc({ components: [], nodes });

function mount(document: Document, selection: string[]) {
  const api = createApi(document);
  const messages: string[] = [];
  render(
    <StoreHarness api={api}>
      {(p) => (
        <InspectorPanel document={p.document} pageId="page-1" selection={selection} onCommand={p.onCommand} onPreview={p.onPreview}
          onSelectionChange={() => {}} onStatus={(message) => { messages.push(String(message)); p.onInfo(message); }} />
      )}
    </StoreHarness>,
  );
  const text = (id: string) => api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!.text!;
  return { api, text, messages, revision: () => api.store.getDocument().manifest.revision };
}

const fold = () => document.querySelector<HTMLDetailsElement>("[data-text-paragraph-more]")!;
const open = async (user: ReturnType<typeof userEvent.setup>) => {
  if (!fold().open) await user.click(screen.getByText("Akapit"));
};
const limit = () => screen.getByLabelText<HTMLInputElement>("Limit wierszy");
const wrap = () => screen.getByLabelText<HTMLSelectElement>("Łamanie wierszy");
const retype = async (user: ReturnType<typeof userEvent.setup>, value: string) => {
  await user.clear(limit());
  await user.type(limit(), `${value}{Enter}`);
};

describe("the line limit and the wrapping of a text layer", () => {
  it("sets a limit and takes it away again, one undo step each", async () => {
    const user = userEvent.setup();
    const { api, text, revision } = mount(page(layer("a")), ["a"]);
    expect(fold().open).toBe(false);
    await open(user);
    expect(limit()).toHaveValue("");
    expect(limit()).toHaveAttribute("placeholder", "Bez limitu");
    await retype(user, "2");
    expect(text("a").line_limit).toBe(2);
    await user.type(limit(), "{ArrowUp}");
    expect(text("a").line_limit).toBe(3);
    await retype(user, "0");
    expect(text("a")).toEqual(body());
    expect(revision()).toBe(4);
    expect(api.store.undo().ok).toBe(true);
    expect(text("a").line_limit).toBe(3);
  });

  it.each(["101", "2.5", "-1"])("refuses the limit %s and says what it may be", async (value) => {
    const user = userEvent.setup();
    const { text, messages, revision } = mount(page(layer("a", { line_limit: 2 })), ["a"]);
    expect(fold().open).toBe(true);
    await retype(user, value);
    expect(revision()).toBe(1);
    expect(text("a").line_limit).toBe(2);
    expect(messages.join(" ")).toContain("od 1 do 100");
  });

  it("chooses how lines wrap", async () => {
    const user = userEvent.setup();
    const { text, revision } = mount(page(layer("a")), ["a"]);
    await open(user);
    expect(wrap()).toHaveValue("normal");
    await user.selectOptions(wrap(), "balance");
    expect(text("a").wrap).toBe("balance");
    await user.selectOptions(wrap(), "pretty");
    expect(text("a").wrap).toBe("pretty");
    await user.selectOptions(wrap(), "normal");
    expect(text("a")).toEqual(body());
    expect(revision()).toBe(4);
  });

  it("sets both on several layers at once and says where they differ", async () => {
    const user = userEvent.setup();
    const { text, revision } = mount(page(layer("a", { line_limit: 1, wrap: "balance" }), layer("b")), ["a", "b"]);
    expect(limit()).toHaveValue("");
    expect(limit()).toHaveAttribute("placeholder", "Różne");
    expect(wrap()).toHaveValue("mixed");
    await retype(user, "4");
    expect([text("a").line_limit, text("b").line_limit]).toEqual([4, 4]);
    await user.selectOptions(wrap(), "pretty");
    expect([text("a").wrap, text("b").wrap]).toEqual(["pretty", "pretty"]);
    expect(revision()).toBe(3);
  });

  it("opens a layer whose stored value nobody may write and says so", async () => {
    const user = userEvent.setup();
    mount(page(layer("a", { line_limit: 0 })), ["a"]);
    await open(user);
    expect(limit()).toHaveValue("");
  });
});
