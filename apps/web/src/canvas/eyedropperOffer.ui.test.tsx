// V5-F05 (0.3.1): after the eyedropper, the color variables like the picked color are offered. The same color
// comes first, near ones say how far they are, a variable out of scope is not offered, and nothing is bound
// until "Use" is pressed.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type Token } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";

const color = (id: string, r: number, g: number, b: number, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name: id, kind: { kind: "color" }, value: { r, g, b, a: 255 }, alias: null, ...extra }) as Token;

const TOKENS = [color("brand/near", 24, 100, 232), color("brand/same", 20, 96, 224), color("brand/strokes-no", 20, 96, 224, { scopes: ["fill"] }), color("brand/far", 200, 20, 20)];

beforeEach(() => {
  resetLocaleCacheForTests();
  (window as unknown as { EyeDropper: unknown }).EyeDropper = class {
    open = async () => ({ sRGBHex: "#1460e0" });
  };
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { EyeDropper?: unknown }).EyeDropper;
});

function mount(tokens: Token[] = TOKENS) {
  const node = makeSurfaceNode("card", { surface: { strokes: [{ id: "stroke-1", color: { r: 0, g: 0, b: 0, a: 255 }, thickness: 1, align: "center", cap: "butt", join: "miter", dash: [], visible: true }] } as never });
  const doc: Document = { ...makeSurfaceDocument([node]), tokens };
  const store = new DocumentStore({ document: doc });
  function Harness() {
    const [shown, setShown] = React.useState(() => store.getDocument());
    return (
      <InspectorPanel
        document={shown}
        pageId="page-1"
        selection={["card"]}
        onSelectionChange={() => {}}
        onPreview={(batch) => previewCanvasCommand(store, batch)}
        onCommand={(batch) => {
          const result = applyCanvasCommand(store, batch);
          if (result.ok) setShown(store.getDocument());
          return result;
        }}
      />
    );
  }
  render(<Harness />);
  const card = () => store.getDocument().manifest.pages[0]!.nodes[0]!;
  return { store, card };
}

/** Opens the picker of a field and takes a color with the eyedropper. */
async function pickFor(name: RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
  const picker = screen.getByRole("dialog", { name: /^Kolor:/ });
  fireEvent.click(within(picker).getByRole("button", { name: "Pobierz kolor z ekranu" }));
  return picker;
}

const offered = (picker: HTMLElement) => [...picker.querySelectorAll("[data-match]")].map((row) => row.textContent);

describe("the eyedropper offers variables", () => {
  it("lists the fitting variables for a stroke and binds one only on Use", async () => {
    const { card } = mount();
    const picker = await pickFor(/^Obrys 1: kolor: wybierz/);
    await waitFor(() => expect(offered(picker)).toEqual(["brand/sametaki samUżyj", "brand/nearróżnica 2Użyj"]));
    expect(card().surface?.strokes?.[0]).toMatchObject({ color: { r: 20, g: 96, b: 224, a: 255 } });
    expect(card().surface?.strokes?.[0]).not.toHaveProperty("color_token");
    fireEvent.click(within(picker).getByRole("button", { name: "Użyj: brand/near" }));
    expect(card().surface?.strokes?.[0]).toMatchObject({ color_token: "brand/near" });
    expect(offered(picker)).toEqual([]);
  });

  it("offers for the fill of a layer as well, with what only fills may use", async () => {
    const { card } = mount();
    const picker = await pickFor(/^Wypełnienie: wybierz/);
    await waitFor(() => expect(offered(picker)).toHaveLength(3));
    fireEvent.click(within(picker).getByRole("button", { name: "Użyj: brand/strokes-no" }));
    expect(card().token_bindings?.fill?.value).toBe("brand/strokes-no");
  });
});

describe("the choice of a token for an appearance", () => {
  it("says in its empty option what the token would set", () => {
    mount([...TOKENS, { id: parseId("line"), name: "line", kind: { kind: "number" }, value: 2, alias: null } as Token]);
    const empty = (name: string) => (screen.getByRole("combobox", { name }) as HTMLSelectElement).options[0]!.textContent;
    expect(empty("Token: Obrys 1: kolor")).toBe("Bez tokenu koloru");
    expect(empty("Token: Obrys 1: grubość")).toBe("Bez tokenu szerokości");
  });
});
