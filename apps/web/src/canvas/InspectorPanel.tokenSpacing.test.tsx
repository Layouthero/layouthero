// A gap or padding that a variable gives, on the path the app takes: the inspector is given
// `shownDocument` (Design.tsx) and every command goes through `withHandDetach` (Design.tsx),
// which lets the variable go in the same step when a number is typed by hand.
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { DocumentStore, fromJson, parseId, type Document } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { shownDocument } from "./boundValues.ts";
import { withHandDetach } from "./handDetach.ts";

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);

const nodeOf = (document: Document) => document.manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!;

function bound(bindings: Record<string, string>, layout?: Document["manifest"]["pages"][number]["nodes"][number]["layout"]): Document {
  const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
  document.tokens.push({ id: parseId("tok-space"), name: "space.m", kind: { kind: "spacing" }, value: 40, alias: null });
  const node = nodeOf(document);
  if (layout) node.layout = layout;
  node.token_bindings = Object.fromEntries(Object.entries(bindings).map(([key, value]) => [key, parseId(value)]));
  return document;
}

function setup(document: Document, widthRangeId: string | null = null) {
  const store = new DocumentStore({ document });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  const detached: string[][] = [];
  function Harness() {
    const [stored, setStored] = React.useState(() => store.getDocument());
    const shown = shownDocument(stored);
    return (
      <InspectorPanel
        document={shown}
        pageId={pageId}
        selection={["canvas"]}
        widthRangeId={widthRangeId}
        onCommand={(batch) => {
          const hand = withHandDetach(stored, batch);
          detached.push([...hand.detached]);
          const res = applyCanvasCommand(store, hand.batch);
          if (res.ok) setStored(store.getDocument());
          return res;
        }}
        onSelectionChange={() => {}}
      />
    );
  }
  render(<Harness />);
  return {
    store,
    detached,
    storedNode: () => nodeOf(store.getDocument()),
    shownLayout: () => shownDocument(store.getDocument()).manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!.layout,
  };
}

const type = (field: HTMLElement, value: string) => {
  fireEvent.change(field, { target: { value } });
  fireEvent.keyDown(field, { key: "Enter" });
};

describe("a gap or padding that a variable gives, on the app's path", () => {
  it("shows the gap and padding the variable gives, not the stored numbers", () => {
    setup(bound({ gap: "tok-space", padding: "tok-space" }));
    expect((screen.getByLabelText("Odstęp") as HTMLInputElement).value).toBe("40");
    expect((screen.getByLabelText(/Padding lewo/) as HTMLInputElement).value).toBe("40");
  });

  it("an arrow key counts from the value that is drawn and lets the variable go in one undo", () => {
    const { store, shownLayout } = setup(bound({ gap: "tok-space" }));
    const gap = screen.getByLabelText("Odstęp") as HTMLInputElement;
    fireEvent.keyDown(gap, { key: "ArrowUp" });
    fireEvent.keyUp(gap, { key: "ArrowUp" });
    expect(shownLayout()).toMatchObject({ gap: 41 });
    expect(nodeOf(store.getDocument()).token_bindings?.gap).toBeUndefined();
    expect(store.undo().ok).toBe(true);
    expect(nodeOf(store.getDocument()).token_bindings?.gap).toEqual(parseId("tok-space"));
  });

  it("typing a gap lets its variable go in the same step and the drawn gap follows", () => {
    const { store, detached, shownLayout } = setup(bound({ gap: "tok-space", padding: "tok-space" }));
    type(screen.getByLabelText("Odstęp"), "30");
    expect(shownLayout()).toMatchObject({ gap: 30 });
    expect(nodeOf(store.getDocument()).token_bindings).toEqual({ padding: parseId("tok-space") });
    expect(detached.at(-1)).toEqual(["space.m"]);
    expect(store.undo().ok).toBe(true);
    expect(nodeOf(store.getDocument()).token_bindings?.gap).toEqual(parseId("tok-space"));
    expect(shownLayout()).toMatchObject({ gap: 40 });
  });

  it("typing one side of a whole-padding variable keeps the other sides as drawn", () => {
    const { store } = setup(bound({ gap: "tok-space", padding: "tok-space" }));
    type(screen.getByLabelText(/Padding lewo/), "8");
    expect(nodeOf(store.getDocument()).layout).toMatchObject({ padding: { top: 40, right: 40, bottom: 40, left: 8 } });
    expect(nodeOf(store.getDocument()).token_bindings).toEqual({ gap: parseId("tok-space") });
  });

  it("typing a side that has its own variable lets only that side's variable go", () => {
    const { store } = setup(bound({ padding_left: "tok-space", padding_top: "tok-space" }));
    type(screen.getByLabelText(/Padding lewo/), "8");
    expect(nodeOf(store.getDocument()).layout).toMatchObject({ padding: { top: 10, right: 10, bottom: 10, left: 8 } });
    expect(nodeOf(store.getDocument()).token_bindings).toEqual({ padding_top: parseId("tok-space") });
  });

  it("typing a row gap lets its variable go and the drawn row gap follows", () => {
    const { store, shownLayout } = setup(bound({ row_gap: "tok-space" }, {
      kind: "wrap", gap: 8, row_gap: 8, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start",
    }));
    expect((screen.getByLabelText("Odstęp między wierszami") as HTMLInputElement).value).toBe("40");
    type(screen.getByLabelText("Odstęp między wierszami"), "30");
    expect(shownLayout()).toMatchObject({ row_gap: 30 });
    expect(nodeOf(store.getDocument()).token_bindings?.row_gap).toBeUndefined();
    expect(store.undo().ok).toBe(true);
    expect(nodeOf(store.getDocument()).token_bindings?.row_gap).toEqual(parseId("tok-space"));
  });

  it("in a width range with no layout of its own, typing a gap writes the range and leaves the base variable", () => {
    const document = bound({ gap: "tok-space" });
    document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }];
    const { store } = setup(document, "phone");
    expect((screen.getByLabelText("Odstęp") as HTMLInputElement).value).toBe("40");
    type(screen.getByLabelText("Odstęp"), "30");
    const node = nodeOf(store.getDocument());
    expect(node.layout).toMatchObject({ gap: 8 });
    expect(node.token_bindings?.gap).toEqual(parseId("tok-space"));
    expect(node.width_overrides).toEqual([{ range_ids: [parseId("phone")], set: { layout: expect.objectContaining({ gap: 30 }) } }]);
  });

  it("in a width range with its own layout, the range's gap is shown and typing changes only the range", () => {
    const document = bound({ gap: "tok-space" });
    document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }];
    nodeOf(document).width_overrides = [{
      range_ids: [parseId("phone")],
      set: { layout: { kind: "column", gap: 12, padding: { top: 12, right: 12, bottom: 12, left: 12 }, align: "start" } },
    }];
    const { store } = setup(document, "phone");
    expect((screen.getByLabelText("Odstęp") as HTMLInputElement).value).toBe("12");
    type(screen.getByLabelText("Odstęp"), "30");
    const node = nodeOf(store.getDocument());
    expect(node.layout).toMatchObject({ gap: 8 });
    expect(node.token_bindings?.gap).toEqual(parseId("tok-space"));
    expect(node.width_overrides?.[0]?.set.layout).toMatchObject({ gap: 30 });
  });
});
