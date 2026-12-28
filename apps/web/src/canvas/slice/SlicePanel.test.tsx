// V5-F14: the panel of the slice tool writes the name, place, size and export rows of an area through commands.
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, fromJson, parseId, type Operation } from "@layouthero/core";
import { startPicture } from "../../export/exportRunner.ts";
import { applyCanvasCommand } from "../connectCanvas.ts";
import { boxAround, rectBetween, resized } from "./areaRect.ts";
import { SlicePanel } from "./SlicePanel.tsx";

const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json");

vi.mock("../../export/exportRunner.ts", () => ({ startPicture: vi.fn(() => ({ promise: new Promise(() => {}), cancel: () => {} })) }));

function setup(before: (nodeIds: string[]) => Operation[] = () => []) {
  const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixture, "utf8")) });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  const made = store.applyBatch({
    expected_revision: store.getRevision(),
    operations: [{ kind: "CreateExportArea", page_id: parseId(pageId), id: parseId("a1"), name: "Hero", rect: { x: 10, y: 20, width: 300, height: 200 } }],
  });
  if (!made.ok) throw new Error(made.error.message);
  for (const operation of before(store.getDocument().manifest.pages[0]!.nodes.map((node) => node.id.value))) {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(result.error.message);
  }
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    const [area, setArea] = React.useState<string | null>(null);
    return (
      <SlicePanel
        document={doc}
        pageId={pageId}
        areaId={area}
        onAreaChange={setArea}
        files={() => []}
        onCommand={(batch) => {
          const result = applyCanvasCommand(store, batch);
          if (result.ok) setDoc(store.getDocument());
          return result;
        }}
      />
    );
  }
  render(<Harness />);
  return { store, areas: () => store.getDocument().manifest.pages[0]!.export_areas ?? [] };
}
const field = (name: string) => screen.getByRole("spinbutton", { name });
const type = (element: Element, value: string) => {
  fireEvent.change(element, { target: { value } });
  fireEvent.blur(element);
};

describe("the panel of the slice tool", () => {
  it("lists the areas, and changes the chosen one with its rows", () => {
    const { areas } = setup();
    expect((screen.getByRole("button", { name: "Obszar z zaznaczenia" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("textbox", { name: "Nazwa obszaru" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Hero/ }));
    type(screen.getByRole("textbox", { name: "Nazwa obszaru" }), "icons/hero");
    type(field("Szerokość"), "320");
    type(field("X"), "-5");
    expect(areas()[0]).toMatchObject({ name: "icons/hero", rect: { x: -5, y: 20, width: 320, height: 200 } });

    fireEvent.click(screen.getByRole("button", { name: "Dodaj wiersz eksportu" }));
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wiersz eksportu" }));
    expect(areas()[0]!.export_settings).toEqual([{}, { size: { by: "scale", value: 2 }, suffix: "@2x" }]);
    fireEvent.click(screen.getByRole("button", { name: "Usuń wiersz 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Usuń wiersz 1" }));
    expect(areas()[0]!.export_settings).toBeUndefined();

    fireEvent.click(screen.getByRole("button", { name: "Usuń obszar" }));
    expect(areas()).toHaveLength(0);
  });
});

// The keyboard is in the panel after an area is chosen from its list, and the hint promises Alt for the size.
describe("Alt and the arrows in the panel of the slice tool", () => {
  it("size the chosen area, held keys in one step of undo, and stay out of the browser's history", () => {
    const { store, areas } = setup();
    const item = screen.getByRole("button", { name: /Hero/ });
    fireEvent.click(item);
    const before = store.getRevision();
    // False when the default was prevented.
    expect(fireEvent.keyDown(item, { key: "ArrowRight", altKey: true })).toBe(false);
    fireEvent.keyDown(item, { key: "ArrowRight", altKey: true, repeat: true });
    fireEvent.keyDown(item, { key: "ArrowDown", altKey: true, shiftKey: true });
    fireEvent.keyUp(item, { key: "ArrowDown" });
    expect(areas()[0]!.rect).toEqual({ x: 10, y: 20, width: 302, height: 210 });
    expect(store.getRevision()).toBe(before + 1);
    // A field keeps its own arrows: Alt steps it by a tenth.
    fireEvent.keyDown(field("X"), { key: "ArrowUp", altKey: true });
    fireEvent.keyUp(field("X"), { key: "ArrowUp" });
    expect(areas()[0]!.rect).toEqual({ x: 10.1, y: 20, width: 302, height: 210 });
  });
});

describe("private layers and the export of an area", () => {
  it("stay out of the file of a row until the person includes them", async () => {
    let secret = "";
    setup((ids) => {
      secret = ids[1]!;
      return [{ kind: "UpdateNode", id: parseId(secret), patch: { semantic_role: "private" } }];
    });
    const sent = () => vi.mocked(startPicture).mock.calls.at(-1)![0].document.manifest.pages[0]!.nodes.map((node) => node.id.value);
    fireEvent.click(screen.getByRole("button", { name: /Hero/ }));
    expect(screen.queryByTestId("private-layers")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wiersz eksportu" }));
    expect(screen.getByTestId("private-layers").dataset.included).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Eksportuj wiersz 1" }));
    await vi.waitFor(() => expect(startPicture).toHaveBeenCalledTimes(1));
    expect(sent()).not.toContain(secret);
  });
});

describe("rectangles of areas", () => {
  it("are whole pixels, at least one, whichever way they are dragged", () => {
    expect(rectBetween({ x: 10.6, y: 5 }, { x: 2.2, y: 5.2 })).toEqual({ x: 2, y: 5, width: 9, height: 1 });
    expect(resized({ x: 0, y: 0, width: 100, height: 50 }, "e", { x: -20, y: 900 })).toEqual({ x: -20, y: 0, width: 20, height: 50 });
    expect(resized({ x: 0, y: 0, width: 100, height: 50 }, "nw", { x: 10, y: 10 })).toEqual({ x: 10, y: 10, width: 90, height: 40 });
  });

  it("go around the selected layers, turned ones too", () => {
    expect(boxAround([])).toBeNull();
    expect(boxAround([{ x: 0, y: 0, width: 100, height: 20, rotation: 90 }])).toEqual({ x: 40, y: -40, width: 20, height: 100 });
    expect(boxAround([{ x: 0, y: 0, width: 10, height: 10 }, { x: 30.5, y: 4, width: 10, height: 20 }])).toEqual({ x: 0, y: 0, width: 41, height: 24 });
  });
});

describe("the name field of an area", () => {
  it("shows a name from outside at once", () => {
    const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixture, "utf8")) });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    const run = (operation: Operation) => {
      const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
      if (!made.ok) throw new Error(made.error.message);
      return store.getDocument();
    };
    const first = run({ kind: "CreateExportArea", page_id: parseId(pageId), id: parseId("a1"), name: "Hero", rect: { x: 0, y: 0, width: 10, height: 10 } });
    const seen: string[] = [];
    const view = (doc: typeof first) => (
      <React.Profiler id="probe" onRender={(_, phase) => phase !== "mount" && seen.push((screen.getByRole("textbox", { name: "Nazwa obszaru" }) as HTMLInputElement).value)}>
        <SlicePanel document={doc} pageId={pageId} areaId="a1" onAreaChange={() => {}} files={() => []} onCommand={(batch) => applyCanvasCommand(store, batch)} />
      </React.Profiler>
    );
    const { rerender } = render(view(first));
    rerender(view(run({ kind: "UpdateExportArea", page_id: parseId(pageId), id: parseId("a1"), patch: { name: "Footer" } })));
    expect(seen[0]).toBe("Footer");
  });
});
