// V5-F11 (0.4.10): reset to text style, in the text section of the inspector.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type Node, type Token } from "@layouthero/core";
import { TextStyleResetSection, deviationValueText } from "./TextStyleResetSection.tsx";
import { translate, translateCount, type Locale, type MessageKey } from "../i18n/index.ts";

const typographyToken = (): Token =>
  ({ id: parseId("heading"), name: "text.heading", kind: { kind: "typography" }, alias: null,
     value: { font_family: "Box Sans", font_size: 20, line_height: 24, font_weight: 700, letter_spacing: 0 } }) as Token;
const numberToken = (id: string, value: number): Token =>
  ({ id: parseId(id), name: id, kind: { kind: "number" }, alias: null, value }) as Token;

function textNode(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null,
    text: { characters: "Hello world", font_size: 20, font_id: "box-sans-700" },
    token_bindings: { typography: parseId("heading") },
    ...extra,
  } as Node;
}

function base(extra: Partial<Node> = {}, nodes: Node[] = []): DocumentStore {
  const node = textNode("t", extra);
  return new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
        created_at: "0", updated_at: "0",
        pages: [{ id: parseId("page"), name: "Page 1", nodes: [...nodes, node], ordered_root_ids: [...nodes, node].map((n) => n.id) }],
        active_branch: null, revision: 1,
      },
      tokens: [typographyToken(), numberToken("big", 32)],
      components: [],
    } as unknown as Document,
  });
}

function open(store: DocumentStore, options: { disabled?: boolean } = {}) {
  const said: string[] = [];
  function Harness() {
    const [document, setDocument] = React.useState(() => store.getDocument());
    const node = document.manifest.pages[0]!.nodes.find((item) => item.id.value === "t")!;
    const pageNodes = document.manifest.pages[0]!.nodes;
    return (
      <TextStyleResetSection
        document={document}
        node={node}
        pageNodes={pageNodes}
        disabled={options.disabled ?? false}
        apply={(batch, message) => {
          const applied = store.applyBatch(batch);
          if (applied.ok) setDocument(store.getDocument());
          said.push(applied.ok ? message : `error`);
          return applied.ok;
        }}
      />
    );
  }
  return { view: render(<Harness />), said };
}

const deviating = () => ({
  token_bindings: { typography: parseId("heading"), font_size: parseId("big") },
  text: {
    characters: "Hello world", font_size: 20, font_id: "box-sans-700",
    runs: [
      { start: 0, end: 5, font_weight: 400, color: { r: 1, g: 1, b: 1, a: 255 }, underline: true },
      { start: 5, end: 11, font_size: 20, italic: true },
    ],
  },
}) as Partial<Node>;

describe("deviationValueText, every value textStyleDeviations can give", () => {
  const tFor = (locale: Locale) => (key: MessageKey, params?: Record<string, string | number>) => translate(locale, key, params);
  it.each([
    ["en", "font_family", "inter-regular-4.0", "Inter"],
    ["en", "font_family", "Box Sans", "Box Sans"],
    ["en", "font_weight", 400, "400 Regular"],
    ["en", "font_weight", 700, "700 Bold"],
    ["en", "font_weight", 450, "450"],
    ["en", "italic", true, "yes"],
    ["en", "italic", false, "no"],
    ["en", "font_size", 20, "20 px"],
    ["en", "font_size", 20.5, "20.5 px"],
    ["en", "line_height", 24, "24 px"],
    ["en", "letter_spacing", 1.5, "1.5 px"],
    ["en", "letter_spacing", -1, "-1 px"],
    ["en", "font_size", null, "not set"],
    ["en", "font_size", undefined, "not set"],
    ["en", "font_weight", "400", "not set"],
    ["en", "font_size", { px: 20 }, "not set"],
    ["en", "font_family", 400, "not set"],
    ["pl", "font_size", 20.5, "20,5 px"],
    ["pl", "font_weight", 400, "400 Regular"],
    ["pl", "italic", true, "tak"],
    ["pl", "letter_spacing", 2, "2 px"],
    ["pl", "font_size", null, "nieustawiona"],
  ] as const)("(%s, %s, %s) reads as %s", (locale, field, value, expected) => {
    // A number and what stands beside it are never on two lines.
    const joined = expected.replace(/(\d) /, "$1\u00a0");
    expect(deviationValueText(tFor(locale), field, value, locale)).toBe(joined);
  });
});

describe("TextStyleResetSection counts", () => {
  const withRuns = (runs: unknown[]) => base({
    text: { characters: "Hello world", font_size: 20, font_id: "box-sans-700", runs },
  } as Partial<Node>);

  it("names the count with the word that fits it: 1 różnica, 2 różnice, 5 różnic", () => {
    expect(open(withRuns([{ start: 0, end: 5, italic: true }])).view.getByRole("button", { name: "1 różnica ponad stylem tekstu" })).toBeTruthy();
    expect(open(withRuns([{ start: 0, end: 5, italic: true, font_weight: 400 }])).view.getByRole("button", { name: "2 różnice ponad stylem tekstu" })).toBeTruthy();
    expect(open(base({
      token_bindings: { typography: parseId("heading"), font_size: parseId("big") },
      text: { characters: "Hello world", font_size: 20, font_id: "box-sans-700", runs: [{ start: 0, end: 5, font_family: "Box Sans", font_weight: 400, italic: true, font_size: 20 }] },
    } as Partial<Node>)).view.getByRole("button", { name: "5 różnic ponad stylem tekstu" })).toBeTruthy();
  });
});

describe("reset.line through tCount", () => {
  it("picks one, few, many and other in English and Polish", () => {
    expect(translateCount("en", "reset.line", 1)).toBe("1 difference over the text style");
    expect(translateCount("en", "reset.line", 2)).toBe("2 differences over the text style");
    expect(translateCount("pl", "reset.line", 1)).toBe("1 różnica ponad stylem tekstu");
    expect(translateCount("pl", "reset.line", 2)).toBe("2 różnice ponad stylem tekstu");
    expect(translateCount("pl", "reset.line", 5)).toBe("5 różnic ponad stylem tekstu");
    expect(translateCount("pl", "reset.line", 12)).toBe("12 różnic ponad stylem tekstu");
    expect(translateCount("pl", "reset.line", 22)).toBe("22 różnice ponad stylem tekstu");
  });
});

describe("TextStyleResetSection", () => {
  it("says how many differences stand over the style and lists them with seen and style values", () => {
    const { view } = open(base(deviating()));
    expect(view.getByText(/4 różnice/)).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: /różnice/ }));
    expect(view.getByText(/Grubość/)).toBeTruthy();
    expect(view.container.textContent).toContain("token na warstwie");
    expect(view.container.textContent).toContain("400\u00a0Regular");
    expect(view.container.textContent).toContain("700\u00a0Bold");
    expect(view.container.textContent).toContain("„Hello”");
    expect(view.container.textContent).toContain("32\u00a0px");
    expect(view.container.textContent).toContain("20\u00a0px");
    expect(view.getByText(/tak samo jak w stylu/)).toBeTruthy();
    const item = view.container.querySelector(".lh-text-reset-item")!;
    expect(item.querySelector(".lh-text-reset-field")!.textContent).toBe("Grubość");
    expect(item.querySelector(".lh-text-reset-detail")!.textContent).toContain("„Hello”");
  });

  it("resets in one undo step and keeps colour, underline and the typography variable", () => {
    const store = base(deviating());
    const { view } = open(store);
    fireEvent.click(view.getByRole("button", { name: "Przywróć styl tekstu" }));
    const after = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "t")!;
    // The second run said nothing else, so it disappears; the first keeps its colour and underline.
    expect(after.text!.runs).toEqual([
      { start: 0, end: 5, color: { r: 1, g: 1, b: 1, a: 255 }, underline: true },
    ]);
    expect(after.token_bindings).toEqual({ typography: parseId("heading") });
    store.undo();
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "t")!.text!.runs).toHaveLength(2);
  });

  it("is not shown when nothing stands over the style, when locked, when read only, or inside an instance", () => {
    expect(open(base()).view.queryByText(/Przywróć styl tekstu/)).toBeNull();
    expect(open(base({ ...deviating(), locked: true })).view.queryByText(/Przywróć styl tekstu/)).toBeNull();
    expect(open(base(deviating()), { disabled: true }).view.queryByText(/Przywróć styl tekstu/)).toBeNull();
    const chip = { ...textNode("chip"), kind: "instance" as const, parent_id: null, children: [parseId("inner")], text: undefined, token_bindings: {} };
    const inner = textNode("inner", { ...deviating(), parent_id: parseId("chip") });
    const fakeDocument = { manifest: { revision: 1 }, tokens: [typographyToken(), numberToken("big", 32)], components: [] } as unknown as Document;
    expect(render(
      <TextStyleResetSection document={fakeDocument} node={inner} pageNodes={[chip, inner]} disabled={false} apply={() => true} />,
    ).queryByText(/Przywróć styl tekstu/)).toBeNull();
  });

  it("names the fields as the inspector does: krój pisma, wysokość wiersza, odstęp między literami", () => {
    const { view } = open(base({
      token_bindings: { typography: parseId("heading"), line_height: parseId("big") },
      text: { characters: "Hello world", font_size: 20, font_id: "box-sans-700", runs: [{ start: 0, end: 5, font_family: "Inter" }] },
    } as Partial<Node>));
    fireEvent.click(view.getByRole("button", { name: /różnic/ }));
    expect(view.container.textContent).toContain("Krój pisma");
    expect(view.container.textContent).toContain("Wysokość wiersza");
    expect(view.container.textContent).not.toContain("Rodzina czcionek");
    expect(view.container.textContent).not.toContain("Wysokość linii");
  });

  it("cuts a long part of the text at 24 characters without cutting a letter pair", () => {
    const long = "Ala ma kota i psa, a kot ma też długie imię";
    const { view } = open(base({
      text: { characters: long, font_size: 20, font_id: "box-sans-700", runs: [{ start: 0, end: long.length, italic: true }] },
    } as Partial<Node>));
    fireEvent.click(view.getByRole("button", { name: /różnic/ }));
    const text = view.container.textContent!;
    expect(text).toContain("Ala ma kota i psa, a kot");
    expect(text).not.toContain("a kot ma");
  });
});

describe("the words of a run after an emoji", () => {
  it("are cut by characters, as the run offsets count them", () => {
    const store = base({ text: { characters: "👍👍 Hello world", font_size: 20, font_id: "box-sans-700", runs: [{ start: 3, end: 8, italic: true }] } } as Partial<Node>);
    const { view } = open(store);
    fireEvent.click(view.container.querySelector("button")!);
    expect([...view.container.querySelectorAll(".lh-text-reset-part")].map((part) => part.textContent)).toEqual(["„Hello”"]);
  });
});
