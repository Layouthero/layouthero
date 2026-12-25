// text.lists.1 in the inspector: lists of one layer and of several, their levels and their settings.
import { describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PINNED_FONT_ID, type Document, type Node, type TextBody, type TextListItem } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { StoreHarness, createApi, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

const body = (over: Partial<TextBody> = {}): TextBody => ({ characters: "one\ntwo\nthree", font_size: 20, font_id: PINNED_FONT_ID, ...over });
const layer = (id: string, over: Partial<TextBody> = {}): Node => makeNode(id, "text", null, { text: body(over) });
const page = (...nodes: Node[]) => makeDsDoc({ components: [], nodes });
const bullets: TextListItem[] = [0, 1, 2].map((paragraph) => ({ paragraph, kind: "bullet" }));
const numbers: TextListItem[] = [0, 1, 2].map((paragraph) => ({ paragraph, kind: "number" }));

function mount(document: Document, selection: string[]) {
  const api = createApi(document);
  render(
    <StoreHarness api={api}>
      {(p) => (
        <InspectorPanel document={p.document} pageId="page-1" selection={selection} onCommand={p.onCommand} onPreview={p.onPreview}
          onSelectionChange={() => {}} onStatus={p.onInfo} />
      )}
    </StoreHarness>,
  );
  const text = (id: string) => api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!.text!;
  return { api, text, revision: () => api.store.getDocument().manifest.revision };
}

const fold = () => document.querySelector<HTMLDetailsElement>("[data-text-paragraph-more]")!;
const open = async (user: ReturnType<typeof userEvent.setup>) => {
  if (!fold().open) await user.click(screen.getByText("Akapit"));
};
const kinds = () => within(screen.getByRole("radiogroup", { name: /^Lista($|:)/ }));
const kind = () => kinds().getAllByRole<HTMLInputElement>("radio").find((radio) => radio.checked)?.value ?? null;
const field = (name: string) => screen.queryByLabelText(name);
const retype = async (user: ReturnType<typeof userEvent.setup>, name: string, value: string) => {
  await user.clear(screen.getByLabelText(name));
  await user.type(screen.getByLabelText(name), `${value}{Enter}`);
};

describe("lists of a text layer", () => {
  it("makes every line an item and plain again, one step each, and shows only what a list can set", async () => {
    const user = userEvent.setup();
    const { api, text, revision } = mount(page(layer("a")), ["a"]);
    expect(fold().open).toBe(false);
    await open(user);
    expect(kind()).toBe("none");
    expect(field("Numeruj od")).toBeNull();
    expect(field("Znak punktora")).toBeNull();
    expect(screen.queryByRole("button", { name: "Zwiększ poziom listy" })).toBeNull();

    await user.click(kinds().getByRole("radio", { name: "Punktowana" }));
    expect(text("a").list_items).toEqual(bullets);
    expect(field("Znak punktora")).not.toBeNull();
    expect(field("Numeruj od")).toBeNull();
    await user.click(kinds().getByRole("radio", { name: "Numerowana" }));
    expect(text("a").list_items).toEqual(numbers);
    await user.click(kinds().getByRole("radio", { name: "Brak" }));
    expect(text("a")).toEqual(body());
    expect(revision()).toBe(4);
    expect(api.store.undo().ok).toBe(true);
    expect(text("a").list_items).toEqual(numbers);
  });

  it("sets the start, what stands around the number and the sign of a bullet", async () => {
    const user = userEvent.setup();
    const { text, revision } = mount(page(layer("a", { list_items: numbers })), ["a"]);
    expect(fold().open).toBe(true);
    expect(screen.getByLabelText("Numeruj od")).toHaveValue("1");
    expect(screen.getByLabelText("Po numerze")).toHaveValue(".");
    await retype(user, "Numeruj od", "4");
    await retype(user, "Przed numerem", "(");
    await retype(user, "Po numerze", ")");
    expect(text("a").list_items).toEqual(numbers.map((item) => ({ ...item, start: 4, prefix: "(", suffix: ")" })));
    expect(revision()).toBe(4);
    await user.clear(screen.getByLabelText("Po numerze"));
    await user.tab();
    expect(text("a").list_items![0]!.suffix).toBe("");
    await retype(user, "Numeruj od", "1");
    expect(text("a").list_items![0]!.start).toBeUndefined();
    cleanup();

    const second = mount(page(layer("b", { list_items: bullets })), ["b"]);
    await retype(user, "Znak punktora", "→");
    expect(second.text("b").list_items).toEqual(bullets.map((item) => ({ ...item, bullet: "→" })));
    await user.clear(screen.getByLabelText("Znak punktora"));
    await user.tab();
    expect(second.text("b").list_items).toEqual(bullets);
  });

  it("refuses a start and a sign outside the limits and changes nothing", async () => {
    const user = userEvent.setup();
    const { revision } = mount(page(layer("a", { list_items: numbers })), ["a"]);
    await retype(user, "Numeruj od", "2,5");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(revision()).toBe(1);
  });

  it("moves the items a level and back, the first one staying where it has to", async () => {
    const user = userEvent.setup();
    const { text } = mount(page(layer("a", { list_items: numbers.map((item) => ({ ...item, start: 3 })) })), ["a"]);
    const outdent = () => screen.getByRole("button", { name: "Zmniejsz poziom listy" });
    expect(outdent()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Zwiększ poziom listy" }));
    expect(text("a").list_items).toEqual([
      { paragraph: 0, kind: "number", start: 3 },
      { paragraph: 1, kind: "number", level: 1 },
      { paragraph: 2, kind: "number", level: 1 },
    ]);
    await user.click(outdent());
    expect(text("a").list_items!.map((item) => item.level ?? 0)).toEqual([0, 0, 0]);
    expect(text("a").list_items![0]!.start).toBe(3);
  });

  it("sets the space between items and hangs the bullets, and takes both away again", async () => {
    const user = userEvent.setup();
    const { text, revision } = mount(page(layer("a", { list_items: bullets })), ["a"]);
    await retype(user, "Odstęp między pozycjami", "6");
    await user.click(screen.getByRole("checkbox", { name: "Wysunięte punktory" }));
    expect(text("a")).toEqual(body({ list_items: bullets, list_spacing: 6, hanging_bullets: true }));
    await retype(user, "Odstęp między pozycjami", "0");
    await user.click(screen.getByRole("checkbox", { name: "Wysunięte punktory" }));
    expect(text("a")).toEqual(body({ list_items: bullets }));
    expect(revision()).toBe(5);
  });

  it("is set on several layers in one step, mixed ones shown as mixed", async () => {
    const user = userEvent.setup();
    const { text, revision } = mount(page(layer("a", { list_items: numbers }), layer("b")), ["a", "b"]);
    expect(fold().open).toBe(true);
    expect(kind()).toBeNull();
    expect(screen.getByRole("radiogroup", { name: "Lista: Różne" })).toBeInTheDocument();
    // What belongs to numbers reaches the layers that have them, and makes no list elsewhere.
    await retype(user, "Numeruj od", "7");
    expect(text("a").list_items![0]!.start).toBe(7);
    expect(text("b")).toEqual(body());
    await user.click(kinds().getByRole("radio", { name: "Punktowana" }));
    expect([text("a").list_items, text("b").list_items]).toEqual([bullets, bullets]);
    expect(revision()).toBe(3);
  });

  it("says what the settings change when the text has more than one list or plain lines", () => {
    const hint = () => screen.queryByText("Ustawienia numerów dotyczą wszystkich pozycji numerowanych, a znak punktora wszystkich punktowanych.");
    mount(page(layer("a", { list_items: numbers })), ["a"]);
    expect(hint()).toBeNull();
    cleanup();
    mount(page(layer("b", { list_items: [bullets[0]!, numbers[1]!] })), ["b"]);
    expect(hint()).toBeVisible();
    cleanup();
    mount(page(layer("c", { list_items: [numbers[0]!, numbers[2]!] })), ["c"]);
    expect(hint()).toBeVisible();
  });

  it("makes an item of an empty text and of the line after the last line feed", async () => {
    const user = userEvent.setup();
    const { text } = mount(page(layer("a", { characters: "" }), layer("b", { characters: "x\n" })), ["a", "b"]);
    await open(user);
    fireEvent.click(kinds().getByRole("radio", { name: "Punktowana" }));
    expect(text("a").list_items).toEqual([bullets[0]]);
    expect(text("b").list_items).toEqual([bullets[0], bullets[1]]);
  });
});
