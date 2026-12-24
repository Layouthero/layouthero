import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { DocumentStore, fromJson } from "@layouthero/core";
import { Drawer } from "../components/Drawer.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);

function setup(inDrawer = false) {
  const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixturePath, "utf8")) });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  const closed: string[] = [];
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    const panel = (
      <InspectorPanel
        document={doc}
        pageId={pageId}
        selection={["canvas"]}
        onCommand={(batch) => {
          const res = applyCanvasCommand(store, batch);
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
