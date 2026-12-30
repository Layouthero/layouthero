import type { Document } from "@layouthero/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasNotes } from "../canvas/CanvasNotes.tsx";
import { newComponentName } from "../canvas/componentCommand.ts";
import { namingMode } from "../canvas/modeCell.ts";
import { pageActionDocument } from "../canvas/pageActions.fixture.ts";
import { SelectedLayerBar } from "../canvas/SelectedLayerBar.tsx";
import { describeSelectionBlock } from "../canvas/selection.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "../canvas/surfaceFixture.ts";
import { historyTitle } from "../editor/history.ts";
import { PageBar } from "../editor/PageBar.tsx";
import { layerLabel, layerWords, pageLabel } from "./shownName.ts";
import { resolveMessage, setLayoutStress, translate, type MessageKey } from "./index.ts";

afterEach(() => {
  setLayoutStress(false);
  cleanup();
});

/** The same document, as an agent or another program may write it: nothing on it has a name. */
function nameless(document: Document): Document {
  const next = structuredClone(document);
  for (const page of next.manifest.pages) {
    page.name = "";
    for (const node of page.nodes) node.name = "  ";
  }
  return next;
}

describe("a layer or a page without a name", () => {
  it("is said to have none in a sentence, in both languages", () => {
    expect(translate("en", "arrange.autoLayout", { name: "", parent: " " })).toBe("unnamed layer is placed by the auto layout of unnamed layer, so it was not moved.");
    expect(translate("pl", "assets.usage", { layer: "", container: "Hero" })).toContain("warstwa bez nazwy");
    expect(translate("en", "history.cmp.page", { name: "" })).toContain("unnamed page");
    expect(translate("en", "review.picture.alt", { page: "" })).toContain("unnamed page");
  });

  it("changes no sentence that has its names, nor one with a place left empty on purpose", () => {
    expect(translate("en", "arrange.autoLayout", { name: "A", parent: "B" })).toBe("A is placed by the auto layout of B, so it was not moved.");
    expect(translate("en", "tasks.name", { n: 1, frame: "" })).toBe(resolveMessage("en", "tasks.name", { n: 1, frame: "" }));
    expect(translate("en", "library.deleteToken.layers", { layers: "" })).toBe(resolveMessage("en", "library.deleteToken.layers", { layers: "" }));
  });

  it("is said on a page from right to left too", () => {
    setLayoutStress(true);
    expect(translate("en", "arrange.notDrawn" satisfies MessageKey, { name: "\u2068\u2069" })).toMatch(/unnamed/);
  });

  it("has words where a name stands alone or in a row", () => {
    expect([layerLabel(""), layerLabel("  "), layerLabel("Hero"), pageLabel(undefined)]).toEqual(["Warstwa bez nazwy", "Warstwa bez nazwy", "Hero", "Strona bez nazwy"]);
    expect(layerWords([{ name: "Hero" }, { name: "" }])).toBe("Hero, warstwa bez nazwy");
  });

  it("is named so in the history, also in an entry kept from before", () => {
    const change = { did: "history.did.moved" as const, name: "", more: 0 };
    expect(historyTitle({ kind: "past" as never, label: "", change })).toContain("warstwa bez nazwy");
    expect(historyTitle({ kind: "undo", label: "Cofnięto", change })).toMatch(/^Cofnięto — .*warstwa bez nazwy/);
  });

  it("is named so in the pages, the chosen layer, the notes of the canvas and a refusal", () => {
    const bare = nameless(pageActionDocument());
    render(<PageBar document={bare} activePageId="p-a" canEdit onSelectPage={vi.fn()} onApply={vi.fn()} onDuplicate={vi.fn()} onDeletePages={vi.fn()} />);
    const rows = screen.getAllByRole("button", { name: /^Strona bez nazwy/ });
    expect(rows).toHaveLength(bare.manifest.pages.length);
    expect(rows.every((row) => row.title === "Strona bez nazwy")).toBe(true);
    cleanup();

    const page = nameless(makeSurfaceDocument([makeSurfaceNode("r1", { name: "Karta" })])).manifest.pages[0]!;
    render(<SelectedLayerBar page={page} selection={["r1"]} projectedNodes={null} onOpen={vi.fn()} />);
    expect(screen.getByTitle("Warstwa bez nazwy")).toHaveTextContent("Warstwa bez nazwy");
    cleanup();

    render(<CanvasNotes page={page} diagnostics={[{ code: "ASSET_MISSING", nodeId: "r1", message: "gone" } as never]} nodes={[]} onShow={vi.fn()} />);
    expect(screen.getByText("Warstwa bez nazwy")).toBeInTheDocument();
    expect(describeSelectionBlock(page, "r1", "locked", "en")).toMatch(/unnamed layer/i);
  });

  it("is named so among the layers that use a mode", () => {
    const bare = nameless(pageActionDocument());
    for (const page of bare.manifest.pages) {
      page.modes = { c: "m" };
      for (const node of page.nodes) node.modes = { c: "m" };
    }
    const { names } = namingMode(bare, "c", "m", "p-a");
    expect(new Set(names)).toEqual(new Set(["strona bez nazwy", "warstwa bez nazwy"]));
  });

  it("gives a component that is made from it a name of its own, which is saved", () => {
    expect(newComponentName("Hero", new Set(["Hero"]))).toBe("Hero");
    expect(newComponentName(" ", new Set())).toBe("Komponent");
    expect(newComponentName("", new Set(["Komponent", "Komponent 2"]))).toBe("Komponent 3");
  });
});
