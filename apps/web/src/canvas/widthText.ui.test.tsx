// layout.width-text.1 inspector: with a width range as the target, size, line height and letter spacing
// are written as values of that range and the base values stay as they are; the field typed into on the
// canvas has the sizes of the range its frame is in.
import { beforeAll, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { DocumentStore, parseId, type Document, type Node, type TextBody } from "@layouthero/core";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { setLocale } from "../i18n/index.ts";

function node(id: string, kind: "frame" | "text", parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 9, y: 11, width: 120, height: 40, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as unknown as Node;
}

const BASE: TextBody = { characters: "Hello there", font_size: 16, font_id: "inter-regular-4.0" };

function makeDoc(label: Partial<Node>): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z", active_branch: null, revision: 1,
      breakpoints: [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }],
      pages: [{ id: parseId("pg"), name: "S", ordered_root_ids: [parseId("card")], nodes: [node("card", "frame", null, ["label"]), node("label", "text", "card", [], { text: BASE, ...label })] }],
    },
    tokens: [{ id: parseId("ty-big"), name: "Big", kind: { kind: "typography" }, alias: null, value: { font_family: "Inter", font_size: 32, line_height: 40, letter_spacing: 1, font_weight: 400 } }],
    components: [],
  } as unknown as Document;
}

let store: DocumentStore;
function Harness() {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  return (
    <InspectorPanel
      document={doc}
      pageId="pg"
      selection={["label"]}
      onSelectionChange={() => undefined}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

async function setup(label: Partial<Node> = {}) {
  store = new DocumentStore({ document: makeDoc(label) });
  render(<Harness />);
  const user = userEvent.setup();
  await user.selectOptions(screen.getByRole("combobox", { name: "Editing" }), "phone");
  return user;
}

const label = (): Node => store.getDocument().manifest.pages[0]!.nodes[1]!;
const rangeText = () => label().width_overrides?.[0]?.set.text;

async function type(user: ReturnType<typeof userEvent.setup>, name: string, value: string): Promise<void> {
  const field = screen.getByLabelText(name);
  await user.clear(field);
  await user.type(field, `${value}{Enter}`);
}

describe("text sizes of a width range in the inspector", () => {
  beforeAll(() => setLocale("en"));

  it("writes size, line height and letter spacing to the range and leaves the base text", async () => {
    const user = await setup();
    await type(user, "Font size", "20");
    expect(label().text).toEqual(BASE);
    expect(rangeText()).toEqual({ font_size: 20 });
    await type(user, "Line height", "30");
    await type(user, "Letter spacing", "2");
    expect(label().text).toEqual(BASE);
    expect(rangeText()).toEqual({ font_size: 20, line_height: 30, letter_spacing: 2 });
    expect(screen.getByLabelText("Font size")).toHaveValue("20");
    await type(user, "Letter spacing", "0");
    expect(rangeText()).toEqual({ font_size: 20, line_height: 30 });
    await user.click(screen.getByRole("button", { name: "Reset Text size and spacing to the base value" }));
    expect(label().width_overrides).toBeUndefined();
    expect(screen.getByLabelText("Font size")).toHaveValue("16");
  });

  it("changes the characters of every width while the range keeps its size", async () => {
    const user = await setup({ width_overrides: [{ range_ids: [parseId("phone")], set: { text: { font_size: 12 } } }] });
    const content = screen.getByRole("textbox", { name: "Text content" });
    await user.clear(content);
    await user.type(content, "Bye");
    await user.tab();
    expect(label().text).toEqual({ ...BASE, characters: "Bye" });
    expect(rangeText()).toEqual({ font_size: 12 });
  });

  it("lets the range replace what a text style sets, and says so", async () => {
    const user = await setup({ token_bindings: { typography: parseId("ty-big") } });
    expect(screen.getByTestId("width-text-style")).toHaveTextContent("A text style or a token sets the text at other widths. A value set here replaces it in Phone.");
    expect(screen.getByLabelText("Font size")).toHaveValue("32");
    await type(user, "Font size", "20");
    expect(label().text).toEqual(BASE);
    expect(rangeText()).toEqual({ font_size: 20 });
    // 0 over the spacing of the style is a value of the range, not "no value".
    await type(user, "Letter spacing", "0");
    expect(rangeText()).toEqual({ font_size: 20, letter_spacing: 0 });
    // The raw size under the style is as good a value as any.
    await type(user, "Font size", "16");
    expect(rangeText()).toEqual({ font_size: 16, letter_spacing: 0 });
    expect(label().text).toEqual(BASE);
  });

  it("keeps the sizes of single letters and says that they stay", async () => {
    const runs = [{ start: 0, end: 5, font_size: 40 }];
    const user = await setup({ text: { ...BASE, runs } });
    expect(screen.getByTestId("width-text-runs")).toHaveTextContent("Some letters have a size of their own. They keep it at every width.");
    await type(user, "Font size", "20");
    expect(label().text).toEqual({ ...BASE, runs });
    expect(rangeText()).toEqual({ font_size: 20 });
  });
});

describe("reset to text style with a width range", () => {
  beforeAll(() => setLocale("en"));

  it("lists the values of the range by its name, in the base and in the range", async () => {
    const user = await setup({ token_bindings: { typography: parseId("ty-big") }, width_overrides: [{ range_ids: [parseId("phone")], set: { text: { font_size: 12 } } }] });
    await user.click(screen.getByRole("button", { name: "1 difference over the text style" }));
    expect(window.document.querySelector(".lh-text-reset-item")!.textContent!.replace(/\s+/g, " ")).toBe("Font sizeIn Phone — 12 px → 32 px");
    await user.click(screen.getByRole("button", { name: "Reset to text style" }));
    expect(label().width_overrides).toBeUndefined();
    expect(label().text).toEqual(BASE);
  });
});

describe("text of a width range typed on the canvas", () => {
  beforeAll(() => setLocale("en"));

  async function open(frameWidth: number) {
    const doc = makeDoc({ width_overrides: [{ range_ids: [parseId("phone")], set: { text: { font_size: 12, line_height: 18, letter_spacing: 1 } } }] });
    doc.manifest.pages[0]!.nodes[0]!.geometry.width = frameWidth;
    store = new DocumentStore({ document: doc });
    render(
      <CanvasViewport document={store.getDocument()} pageId="pg" tool="select" onToolChange={() => undefined} selection={["label"]} onSelectionChange={() => undefined}
        initialCamera={{ x: 0, y: 0, zoom: 1 }} loadRenderer={async () => { throw new Error("no renderer"); }}
        onCommand={(batch) => applyCanvasCommand(store, batch)} />,
    );
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    fireEvent.keyDown(screen.getByRole("application", { name: "Design canvas" }), { key: "Enter" });
    return screen.getByRole("textbox", { name: /label/ });
  }

  it("has the size, line height and letter spacing of the range its frame is in", async () => {
    const field = await open(390);
    expect([field.style.fontSize, field.style.lineHeight, field.style.letterSpacing]).toEqual(["12px", "18px", "1px"]);
  });

  it("has the base ones in a frame outside the range", async () => {
    const field = await open(900);
    expect(field.style.fontSize).toBe("16px");
  });
});
