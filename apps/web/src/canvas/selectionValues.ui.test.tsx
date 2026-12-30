import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { CommandError, DocumentStore, fromJson, parseId, type ReplaceRefusalReason } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { setLocale, translate } from "../i18n/index.ts";
import { valueLabel, type SelectionValuesSectionProps } from "./SelectionValuesSection.tsx";
import { documentOf, layer } from "../test/realDoc.ts";
import type { Document } from "@layouthero/core";

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/core/src/__fixtures__/selection-values-cases.json",
);

function setupWith(document: Document, selection: string[]) {
  const store = new DocumentStore({ document });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  const seen: string[][] = [];
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    return (
      <InspectorPanel
        document={doc}
        pageId={pageId}
        selection={selection}
        onCommand={(batch) => {
          const res = applyCanvasCommand(store, batch);
          if (res.ok) setDoc(store.getDocument());
          return res;
        }}
        onSelectionChange={(ids) => seen.push(ids)}
      />
    );
  }
  const utils = render(<Harness />);
  const section = () => utils.container.querySelector<HTMLDetailsElement>('details[data-section="selection-values"]');
  const openSection = () => {
    const details = section()!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
  };
  return { store, seen, section, openSection, ...utils };
}

function setup(selection: string[]) {
  return setupWith(fromJson(fs.readFileSync(fixturePath, "utf8")), selection);
}

beforeEach(() => setLocale("en"));
afterEach(() => setLocale("pl"));

describe("In the selection section (point 1)", () => {
  it("is closed at first for a layer with layers inside, and reads nothing while closed", () => {
    const { section } = setup(["frame"]);
    expect(section()).not.toBeNull();
    expect(section()!.open).toBe(false);
    expect(screen.queryByText("Colors")).toBeNull();
    expect(screen.queryByText("Fonts")).toBeNull();
    expect(section()!.dataset.reads ?? "0").toBe("0");
  });

  it("shows the values when opened, grouped by kind", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    expect(section()!.open).toBe(true);
    const inSection = within(section()!);
    for (const heading of ["Colors", "Fonts", "Text sizes", "Corners", "Gaps", "Padding"]) {
      expect(inSection.getByText(heading)).toBeTruthy();
    }
    // A red that stands in 7 places, seen in the fixture.
    expect(inSection.getAllByText(/7 places/).length).toBeGreaterThanOrEqual(1);
  });

  it("is not there for one layer with nothing inside", () => {
    const { section } = setup(["child"]);
    expect(section()).toBeNull();
  });

  it("is there for one text layer with parts in other styles, and not for a plain one", () => {
    const withText = (runs?: Array<{ start: number; end: number; font_size: number }>) => documentOf("Text alone", [[
      layer("frame", "root", [0, 0, 200, 200]),
      layer("text", "words", [10, 10, 100, 20], { inside: "root", rgb: [10, 10, 10], text: { characters: "Hello", font_size: 16, font_id: "inter-regular-4.0", ...(runs ? { runs } : {}) } }),
    ]]);
    expect(setupWith(withText(), ["words"]).section()).toBeNull();
    cleanup();
    const { section, openSection } = setupWith(withText([{ start: 0, end: 2, font_size: 24 }]), ["words"]);
    expect(section()).not.toBeNull();
    openSection();
    expect(within(section()!).getByText("Text sizes")).toBeTruthy();
  });

  it("is there for many layers", () => {
    const { section, openSection } = setup(["frame", "child"]);
    expect(section()).not.toBeNull();
    openSection();
    expect(within(section()!).getByText("Colors")).toBeTruthy();
  });
});

describe("The count is a button (point 3)", () => {
  it("selects the layers of the row, each once, in the order of the places", () => {
    const { section, openSection, seen } = setup(["frame"]);
    openSection();
    const button = within(section()!).getByRole("button", { name: /Select the places of #C80000/ });
    fireEvent.click(button);
    expect(seen).toEqual([["child", "box", "words"]]);
  });

  it("selects only layers that may be selected", () => {
    const doc = documentOf("Locked", [[
      layer("frame", "root", [0, 0, 200, 200]),
      layer("rect", "free", [10, 10, 20, 20], { inside: "root", rgb: [10, 20, 30] }),
      layer("rect", "shut", [40, 10, 20, 20], { inside: "root", rgb: [10, 20, 30], locked: true }),
    ]]);
    const { section, openSection, seen } = setupWith(doc, ["root"]);
    openSection();
    const button = within(section()!).getByRole("button", { name: /Select the places of #0A141E/ });
    fireEvent.click(button);
    expect(seen).toEqual([["free"]]);
  });

  it("is disabled when the row has no place that may be changed", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    const buttons = within(section()!).getAllByRole("button", { name: /Select the places/ });
    // The grey row stands only in locked, hidden and instance layers.
    const grey = buttons.find((button) => button.getAttribute("aria-label")?.includes("#050505"));
    expect(grey).toBeTruthy();
    expect((grey as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Changing a value (point 4)", () => {
  it("changes a color once, when the code is left", () => {
    const { section, openSection, store } = setup(["frame"]);
    openSection();
    const before = store.getDocument().manifest.revision;
    fireEvent.click(section()!.querySelector('[data-hex="#C80000"]')!);
    const input = section()!.querySelector<HTMLInputElement>("input.lh-colour-code")!;
    expect(input).toBeTruthy();
    fireEvent.change(input, { target: { value: "#0000FF" } });
    expect(store.getDocument().manifest.revision).toBe(before);
    fireEvent.blur(input);
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    const child = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "child")!;
    expect(child.paint).toEqual({ kind: "solid", r: 0, g: 0, b: 255, a: 255 });
    // One undo step brings it back.
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "child")!.paint).toEqual({ kind: "solid", r: 200, g: 0, b: 0, a: 255 });
  });

  it("changes a gap once, on leaving the number field", () => {
    const { section, openSection, store } = setup(["frame"]);
    openSection();
    const before = store.getDocument().manifest.revision;
    const gapButton = within(section()!).getByRole("button", { name: "8" });
    fireEvent.click(gapButton);
    const input = section()!.querySelector<HTMLInputElement>('[aria-label="Gap"]')!;
    expect(input).toBeTruthy();
    fireEvent.change(input, { target: { value: "12" } });
    expect(store.getDocument().manifest.revision).toBe(before);
    fireEvent.blur(input);
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    const box = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "box")!;
    expect(box.layout).toMatchObject({ gap: 12 });
  });

  it("changes a font weight from the weight list", () => {
    const { section, openSection, store } = setup(["frame"]);
    openSection();
    const before = store.getDocument().manifest.revision;
    fireEvent.click(within(section()!).getByRole("button", { name: "Inter Bold" }));
    const weight = section()!.querySelector<HTMLSelectElement>('[aria-label="Weight"]')!;
    expect(weight).toBeTruthy();
    fireEvent.change(weight, { target: { value: "400" } });
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    const words = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "words")!;
    expect(words.text?.font_id).not.toBeUndefined();
    expect(store.undo().ok).toBe(true);
  });

  it("binds a variable from the list in the same editor", () => {
    const tokens = [
      { id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: { r: 12, g: 34, b: 56, a: 255 }, alias: null },
      { id: parseId("accent"), name: "Accent", kind: { kind: "color" }, value: { r: 200, g: 30, b: 30, a: 255 }, alias: null },
    ] as never;
    const doc = documentOf("Bound", [[
      layer("frame", "root", [0, 0, 200, 200]),
      layer("rect", "free", [10, 10, 20, 20], { inside: "root", rgb: [12, 34, 56], token_bindings: { fill: parseId("brand") } } as Partial<Node>),
    ]], [], tokens);
    const { section, openSection, store } = setupWith(doc, ["root"]);
    openSection();
    const before = store.getDocument().manifest.revision;
    fireEvent.click(section()!.querySelector('[data-hex="#0C2238"]')!);
    const select = section()!.querySelector<HTMLSelectElement>('[aria-label="Use a token"]')!;
    expect(select).toBeTruthy();
    fireEvent.change(select, { target: { value: "accent" } });
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    const free = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "free")!;
    expect(free.token_bindings?.fill?.value).toBe("accent");
  });
});

describe("What is lost is said first (point 5)", () => {
  it("names the variable and the number of places in the editor", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    fireEvent.click(section()!.querySelector('[data-hex="#0C2238"]')!);
    expect(within(section()!).getByText(/Takes \d+ places? off Brand/)).toBeTruthy();
  });

  it("names the style and the number of layers in the editor", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    fireEvent.click(section()!.querySelector('[data-hex="#090807"]')!);
    expect(within(section()!).getByText(/Takes \d+ layers? off the style Card/)).toBeTruthy();
  });

  it("says nothing when the value has no variable or style", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    fireEvent.click(section()!.querySelector('[data-hex="#C80000"]')!);
    expect(within(section()!).queryByText(/Takes \d+ places? off/)).toBeNull();
    expect(within(section()!).queryByText(/off the style/)).toBeNull();
  });

  it("says the loss in Polish", () => {
    setLocale("pl");
    const { section, openSection } = setup(["frame"]);
    openSection();
    fireEvent.click(section()!.querySelector('[data-hex="#0C2238"]')!);
    expect(within(section()!).getByText(/Odłącza \d+ miejsc\w* od Brand/)).toBeTruthy();
  });
});

describe("What is left out is said in the row (point 6)", () => {
  it("lists locked, hidden and inside-instance counts under the grey row", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    const row = section()!.querySelector<HTMLElement>('[data-kind="color"]')!;
    const grey = [...section()!.querySelectorAll<HTMLElement>('[data-kind="color"]')].find((item) => item.querySelector('[data-hex="#050505"]'))!;
    expect(grey).toBeTruthy();
    expect(grey.textContent).toContain("1 locked, 1 hidden, 2 inside instances");
    expect(row).toBeTruthy();
  });

  it("says nothing when nothing is left out", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    const red = [...section()!.querySelectorAll<HTMLElement>('[data-kind="color"]')].find((item) => item.querySelector('[data-hex="#C80000"]'))!;
    expect(red.textContent).not.toContain("locked");
    expect(red.textContent).not.toContain("hidden");
    expect(red.textContent).not.toContain("inside instances");
  });

  it("says the left-out kinds in Polish", () => {
    setLocale("pl");
    const { section, openSection } = setup(["frame"]);
    openSection();
    const grey = [...section()!.querySelectorAll<HTMLElement>('[data-kind="color"]')].find((item) => item.querySelector('[data-hex="#050505"]'))!;
    expect(grey.textContent).toContain("1 zablokowana");
    expect(grey.textContent).toContain("1 ukryta");
    expect(grey.textContent).toContain("2 w instancjach");
  });
});

describe("After a change, and when it is refused (point 7)", () => {
  it("says how many places and layers changed", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    fireEvent.click(section()!.querySelector('[data-hex="#C80000"]')!);
    const input = section()!.querySelector<HTMLInputElement>("input.lh-colour-code")!;
    fireEvent.change(input, { target: { value: "#0000FF" } });
    fireEvent.blur(input);
    expect(within(section()!).getByRole("status")).toHaveTextContent("Changed 7 places in 3 layers.");
  });

  it("says what was left out of the change", () => {
    const doc = documentOf("LeftOut", [[
      layer("frame", "root", [0, 0, 200, 200]),
      layer("rect", "free", [10, 10, 20, 20], { inside: "root", rgb: [10, 20, 30] }),
      layer("rect", "shut", [40, 10, 20, 20], { inside: "root", rgb: [10, 20, 30], locked: true }),
    ]]);
    const { section, openSection } = setupWith(doc, ["root"]);
    openSection();
    fireEvent.click(section()!.querySelector('[data-hex="#0A141E"]')!);
    const input = section()!.querySelector<HTMLInputElement>("input.lh-colour-code")!;
    fireEvent.change(input, { target: { value: "#0000FF" } });
    fireEvent.blur(input);
    expect(within(section()!).getByRole("status")).toHaveTextContent("Changed 1 place in 1 layer.");
    expect(within(section()!).getByRole("status")).toHaveTextContent("Left out: 1 locked.");
  });

  it("gives every refusal a sentence in English and in Polish, naming the layer", async () => {
    const { refusalText } = await import("./selectionValuesRefusals.ts");
    const reasons: ReplaceRefusalReason[] = ["no_places", "unknown_layer", "unknown_place", "in_instance", "locked", "hidden", "mixed_kinds", "value_out_of_range", "unknown_token", "token_kind", "runs_cannot_bind", "range_cannot_bind", "unknown_font"];
    for (const reason of reasons) {
      const en = refusalText(reason, "Card", (key, params) => translate("en", key, params));
      expect(en).not.toBe(reason);
      expect(en).not.toContain("_");
      expect(en.length).toBeGreaterThan(10);
      const pl = refusalText(reason, "Karta", (key, params) => translate("pl", key, params));
      expect(pl).not.toBe(reason);
      expect(pl).not.toContain("_");
      expect(pl).not.toBe(en);
    }
    expect(refusalText("locked", "Card", (key, params) => translate("en", key, params))).toContain("Card");
    expect(refusalText("locked", "Karta", (key, params) => translate("pl", key, params))).toContain("Karta");
  });

  it("shows a refused command in words, changes nothing, and offers Show the layer", () => {
    const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixturePath, "utf8")) });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    const seen: string[][] = [];
    const before = store.getDocument();
    render(
      <InspectorPanel
        document={before}
        pageId={pageId}
        selection={["frame"]}
        onCommand={() => ({ ok: false as const, error: new CommandError("LOCKED", "developer text that must not reach a person") })}
        onSelectionChange={(ids) => seen.push(ids)}
      />,
    );
    const details = document.querySelector<HTMLDetailsElement>('details[data-section="selection-values"]')!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    fireEvent.click(details.querySelector('[data-hex="#C80000"]')!);
    const input = details.querySelector<HTMLInputElement>("input.lh-colour-code")!;
    fireEvent.change(input, { target: { value: "#0000FF" } });
    fireEvent.blur(input);
    expect(store.getDocument().manifest.revision).toBe(before.manifest.revision);
    const alert = within(details).getByRole("alert");
    expect(alert).toHaveTextContent("The layer is locked. Unlock it to change it.");
    expect(alert.textContent).not.toContain("developer text");
    const show = within(details).getByRole("button", { name: "Show the layer" });
    fireEvent.click(show);
    expect(seen).toEqual([["child"]]);
  });
});

describe("The row stays under the pointer (point 8)", () => {
  it("keeps the editor open on the changed row and focuses it", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    fireEvent.click(section()!.querySelector('[data-hex="#C80000"]')!);
    const input = section()!.querySelector<HTMLInputElement>("input.lh-colour-code")!;
    fireEvent.change(input, { target: { value: "#0000FF" } });
    fireEvent.blur(input);
    const editor = section()!.querySelector<HTMLElement>('[data-editor="color"]');
    expect(editor).toBeTruthy();
    const next = editor!.querySelector<HTMLInputElement>("input.lh-colour-code")!;
    expect(next.value).toBe("#0000FF");
    expect(section()!.contains(document.activeElement)).toBe(true);
  });

  it("stays on the row when two rows join into one with the same value", () => {
    const doc = documentOf("Join", [[
      layer("frame", "root", [0, 0, 200, 200]),
      layer("rect", "red", [10, 10, 20, 20], { inside: "root", rgb: [200, 0, 0] }),
      layer("rect", "blue", [40, 10, 20, 20], { inside: "root", rgb: [0, 0, 200] }),
    ]]);
    const { section, openSection } = setupWith(doc, ["root"]);
    openSection();
    fireEvent.click(section()!.querySelector('[data-hex="#0000C8"]')!);
    const input = section()!.querySelector<HTMLInputElement>("input.lh-colour-code")!;
    fireEvent.change(input, { target: { value: "#C80000" } });
    fireEvent.blur(input);
    const rows = [...section()!.querySelectorAll<HTMLElement>('[data-kind="color"]')];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain("2 places");
    expect(section()!.querySelector('[data-editor="color"]')).toBeTruthy();
  });
});

describe("Keyboard and phone (point 10)", () => {
  it("every row action is a keyboard-reachable control", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    const buttons = [...section()!.querySelectorAll<HTMLButtonElement>("button")].filter((button) => !button.disabled);
    expect(buttons.length).toBeGreaterThanOrEqual(3);
    for (const button of buttons) expect(button.tabIndex).toBeGreaterThanOrEqual(0);
    expect(within(section()!).getByRole("list", { name: "Colors" })).toBeTruthy();
    // The value button opens the editor from the keyboard, as a click does.
    const value = within(section()!).getByRole("button", { name: "Inter Bold" });
    fireEvent.click(value);
    expect(section()!.querySelector('[data-editor="font"]')).toBeTruthy();
    expect(section()!.querySelector<HTMLSelectElement>('[aria-label="Weight"]')).toBeTruthy();
  });

  it("cuts long variable names with the full name in title", () => {
    const longName = "A very long variable name that overflows the whole panel width";
    const tokens = [{ id: parseId("long"), name: longName, kind: { kind: "color" }, value: { r: 12, g: 34, b: 56, a: 255 }, alias: null }] as never;
    const doc = documentOf("Long", [[
      layer("frame", "root", [0, 0, 200, 200]),
      layer("rect", "free", [10, 10, 20, 20], { inside: "root", rgb: [12, 34, 56], token_bindings: { fill: parseId("long") } } as Partial<Node>),
    ]], [], tokens);
    const { section, openSection } = setupWith(doc, ["root"]);
    openSection();
    const source = section()!.querySelector<HTMLElement>(".lh-selection-values-source")!;
    expect(source.title).toBe(longName);
  });

  it("gives touch targets of 44 px under a coarse pointer", () => {
    const css = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../index.css"), "utf8");
    expect(css).toMatch(/@media \(pointer: coarse\) \{[\s\S]*?\.lh-selection-values-count[^}]*min-height:\s*var\(--touch-target/);
    expect(css).toMatch(/\.lh-selection-values \{[\s\S]*?min-width: 0/);
  });
});

describe("Words in both languages (point 11)", () => {
  it("shows the section and counts in Polish", () => {
    setLocale("pl");
    const { section, openSection } = setup(["frame"]);
    openSection();
    expect(section()!.querySelector("summary")?.textContent).toContain("W zaznaczeniu");
    expect(section()!.textContent).toContain("Kolory");
    expect(section()!.textContent).toContain("7 miejsc");
    setLocale("en");
  });

  it("has no hard-coded interface words in the section", () => {
    const source = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "SelectionValuesSection.tsx"), "utf8");
    for (const word of ["In the selection", "Colors", "Show all", "places", "Select the places"]) {
      expect(source).not.toContain(`> ${word}`);
      expect(source).not.toContain(`"${word}"`);
    }
  });
});

describe("Rows by kind (point 2)", () => {
  it("formats four corners and padding as four numbers, and a single value as one", () => {
    expect(valueLabel({ kind: "corner", value: [8, 8, 0, 0], source: null, uses: [], excluded: { locked: [], hidden: [], inInstances: [] } } as never)).toBe("8 · 8 · 0 · 0");
    expect(valueLabel({ kind: "padding", value: 8, source: null, uses: [], excluded: { locked: [], hidden: [], inInstances: [] } } as never)).toBe("8");
  });

  it("shows a swatch with the hex, the variable or style that gives it, and the count", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    const inSection = within(section()!);
    // Brand gives #0C2238 in two places; the Card style gives #090807.
    expect(inSection.getByText("Brand")).toBeTruthy();
    expect(inSection.getAllByText("Card").length).toBeGreaterThanOrEqual(1);
    const swatch = section()!.querySelector<HTMLElement>('[data-hex="#0C2238"]');
    expect(swatch).toBeTruthy();
    expect(swatch!.getAttribute("aria-label")).toContain("#0C2238");
  });

  it("names fonts in words", () => {
    const { section, openSection } = setup(["frame"]);
    openSection();
    const inSection = within(section()!);
    expect(inSection.getByText("Inter Bold")).toBeTruthy();
  });

  it("caps a kind at 8 rows, then offers Show all with the total", () => {
    const nodes = [layer("frame", "root", [0, 0, 400, 400])];
    for (let i = 0; i < 10; i += 1) nodes.push(layer("rect", `box${i}`, [10, 10, 20, 20], { inside: "root", rgb: [i * 20, 10, 10] }));
    const { section, openSection } = setupWith(documentOf("Many", [nodes]), ["root"]);
    openSection();
    const inSection = within(section()!);
    const colorList = inSection.getByRole("list", { name: "Colors" }).querySelectorAll("li");
    expect(colorList.length).toBe(8);
    const showAll = inSection.getByRole("button", { name: /Show all \(10\)/ });
    fireEvent.click(showAll);
    expect(inSection.getByRole("list", { name: "Colors" }).querySelectorAll("li").length).toBe(10);
  });

  it("uses the Polish plural forms for places", () => {
    setLocale("pl");
    const doc = documentOf("One", [[layer("frame", "root", [0, 0, 100, 100]), layer("rect", "box", [10, 10, 20, 20], { inside: "root", rgb: [10, 20, 30] })]]);
    const { section, openSection } = setupWith(doc, ["root"]);
    openSection();
    expect(within(section()!).getByText("1 miejsce")).toBeTruthy();
    expect(within(section()!).getByText("W zaznaczeniu")).toBeTruthy();
  });
});
