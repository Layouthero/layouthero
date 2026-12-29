import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { DocumentStore, fromJson, parseId, type Document } from "@layouthero/core";
import { Drawer } from "../components/Drawer.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { shownDocument } from "./boundValues.ts";
import { withHandDetach } from "./handDetach.ts";

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);

function setup(inDrawer = false, document: Document = fromJson(fs.readFileSync(fixturePath, "utf8"))) {
  const store = new DocumentStore({ document });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  const closed: string[] = [];
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    const panel = (
      <InspectorPanel
        document={shownDocument(doc)}
        pageId={pageId}
        selection={["canvas"]}
        onCommand={(batch) => {
          // As the app does: what is shown holds the values of tokens, and an edit by hand lets them go.
          const res = applyCanvasCommand(store, withHandDetach(store.getDocument(), batch).batch);
          if (res.ok) setDoc(store.getDocument());
          return res;
        }}
        onSelectionChange={() => {}}
      />
    );
    return inDrawer ? (
      <Drawer isOpen onClose={() => closed.push("closed")} title="Inspector">
        {panel}
      </Drawer>
    ) : (
      panel
    );
  }
  render(<Harness />);
  const layoutOf = () =>
    store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!.layout;
  return { store, closed, layoutOf };
}

describe("Inspector auto-layout numeric fields commit on blur/Enter", () => {
  it("typing a gap digit by digit makes one revision, one undo step", () => {
    const { store, layoutOf } = setup();
    const gap = screen.getByLabelText("Odstęp") as HTMLInputElement;
    const before = store.getDocument().manifest.revision;
    const originalGap = (layoutOf() as { gap: number }).gap;
    gap.focus();
    fireEvent.change(gap, { target: { value: "1" } });
    fireEvent.change(gap, { target: { value: "16" } });
    expect(store.getDocument().manifest.revision).toBe(before);
    expect(gap.value).toBe("16");
    fireEvent.blur(gap);
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    expect(layoutOf()).toMatchObject({ gap: 16 });
    expect(store.undo().ok).toBe(true);
    expect(layoutOf()).toMatchObject({ gap: originalGap });
  });

  it("Enter commits once and a following blur adds nothing; padding behaves the same", () => {
    const { store, layoutOf } = setup();
    const before = store.getDocument().manifest.revision;
    const pad = screen.getByLabelText(/Padding lewo/) as HTMLInputElement;
    fireEvent.change(pad, { target: { value: "2" } });
    fireEvent.change(pad, { target: { value: "24" } });
    expect(store.getDocument().manifest.revision).toBe(before);
    fireEvent.keyDown(pad, { key: "Enter" });
    fireEvent.blur(pad);
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    expect(layoutOf()).toMatchObject({ padding: { left: 24 } });
  });

  it("Escape reverts a dirty draft without committing", () => {
    const { store, layoutOf } = setup();
    const before = store.getDocument().manifest.revision;
    const gap = screen.getByLabelText("Odstęp") as HTMLInputElement;
    const original = gap.value;
    fireEvent.change(gap, { target: { value: "99" } });
    fireEvent.keyDown(gap, { key: "Escape" });
    expect(gap.value).toBe(original);
    fireEvent.blur(gap);
    expect(store.getDocument().manifest.revision).toBe(before);
    expect(layoutOf()).toMatchObject({ gap: Number(original) });
  });
});

describe("Escape inside the Inspector drawer", () => {
  it("first Escape reverts a dirty field, second Escape closes the drawer", () => {
    const { closed } = setup(true);
    const gap = screen.getByLabelText("Odstęp") as HTMLInputElement;
    const original = gap.value;
    gap.focus();
    fireEvent.change(gap, { target: { value: "77" } });
    fireEvent.keyDown(gap, { key: "Escape" });
    expect(closed).toHaveLength(0);
    expect(gap.value).toBe(original);
    fireEvent.keyDown(gap, { key: "Escape" });
    expect(closed).toHaveLength(1);
  });

  it("Escape in the clean name field closes the drawer", () => {
    const { closed } = setup(true);
    const name = screen.getByLabelText(/Nazwa/) as HTMLInputElement;
    name.focus();
    fireEvent.keyDown(name, { key: "Escape" });
    expect(closed).toHaveLength(1);
  });
});

describe("V5-F08: a gap or padding that a token sets", () => {
  const bound = () => {
    const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
    document.tokens.push({ id: parseId("tok-space"), name: "space.m", kind: { kind: "spacing" }, value: 40, alias: null });
    const node = document.manifest.pages[0]!.nodes.find((item) => item.id.value === "canvas")!;
    node.token_bindings = { gap: parseId("tok-space"), padding: parseId("tok-space") };
    return document;
  };

  it("lets the token go when a number is typed, in the same step", () => {
    const { store, layoutOf } = setup(false, bound());
    const nodeOf = () => store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!;
    const gap = screen.getByLabelText("Odstęp") as HTMLInputElement;
    fireEvent.change(gap, { target: { value: "30" } });
    fireEvent.keyDown(gap, { key: "Enter" });
    expect(layoutOf()).toMatchObject({ gap: 30 });
    expect(nodeOf().token_bindings).toEqual({ padding: parseId("tok-space") });
    expect(store.undo().ok).toBe(true);
    expect(nodeOf().token_bindings?.gap).toEqual(parseId("tok-space"));
  });

  it("shows the gap the token gives, and an arrow key counts from it", () => {
    const { layoutOf } = setup(false, bound());
    const gap = screen.getByLabelText("Odstęp") as HTMLInputElement;
    expect(gap.value).toBe("40");
    fireEvent.keyDown(gap, { key: "ArrowUp" });
    fireEvent.keyUp(gap, { key: "ArrowUp" });
    expect(layoutOf()).toMatchObject({ gap: 41 });
  });

  it("keeps the other sides where the token had them", () => {
    const { store, layoutOf } = setup(false, bound());
    const left = screen.getByLabelText(/Padding lewo/) as HTMLInputElement;
    fireEvent.change(left, { target: { value: "8" } });
    fireEvent.keyDown(left, { key: "Enter" });
    expect(layoutOf()).toMatchObject({ padding: { top: 40, right: 40, bottom: 40, left: 8 } });
    expect(store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!.token_bindings?.padding).toBeUndefined();
  });

  // A token of one side or of the space between rows comes from the command line or an agent; typing lets it go too.
  it.each([
    ["row_gap", "Odstęp między wierszami", "30", { row_gap: 30 }],
    ["padding_left", /Padding lewo/, "8", { padding: { top: 8, right: 8, bottom: 8, left: 8 } }],
  ] as const)("lets go of the token of %s when a number is typed", (property, label, typed, expected) => {
    const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
    document.tokens.push({ id: parseId("tok-space"), name: "space.m", kind: { kind: "spacing" }, value: 40, alias: null });
    const node = document.manifest.pages[0]!.nodes.find((item) => item.id.value === "canvas")!;
    node.layout = { kind: "wrap", gap: 8, row_gap: 8, padding: { top: 8, right: 8, bottom: 8, left: property === "padding_left" ? 4 : 8 }, align: "start" };
    node.token_bindings = { [property]: parseId("tok-space") };
    const { store, layoutOf } = setup(false, document);
    const nodeOf = () => store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!;
    const field = screen.getByLabelText(label) as HTMLInputElement;
    fireEvent.change(field, { target: { value: typed } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(layoutOf()).toMatchObject(expected);
    expect(nodeOf().token_bindings?.[property]).toBeUndefined();
    expect(store.undo().ok).toBe(true);
    expect(nodeOf().token_bindings?.[property]).toEqual(parseId("tok-space"));
  });
});
