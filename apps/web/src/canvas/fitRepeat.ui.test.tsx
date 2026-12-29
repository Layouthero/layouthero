// V5-F08, 0.4.7: what a double click on a side and the grid handle do is in the inspector too.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Node } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { setLocale } from "../i18n/index.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";

const at = (x: number, y: number) => ({ x, y, width: 100, height: 60, rotation: 0 });
let asked: unknown[];

function open(nodes: Node[], id: string) {
  asked = [];
  const document = boxDocument(nodes);
  render(
    <InspectorPanel
      document={document}
      pageId="pg"
      selection={[id]}
      onCommand={() => ({ ok: false, error: { code: "UNUSED", message: "" } }) as never}
      onSelectionChange={() => {}}
      onFitFill={(how) => asked.push(how)}
      onRepeat={(columns, rows, gap) => asked.push([columns, rows, gap])}
    />,
  );
}

beforeEach(() => {
  cleanup();
  setLocale("en");
});

describe("V5-F08: fit, fill and repeat in the inspector", () => {
  const frame = boxNode("f", null, ["a"], { geometry: at(0, 0) });
  const child = boxNode("a", "f", [], { kind: "rect", geometry: at(10, 10) });

  it("offers what the layer can do: a frame fits, a layer in it fills", () => {
    open([frame, child], "f");
    fireEvent.click(screen.getByRole("button", { name: "Fit content" }));
    expect(screen.queryByRole("button", { name: "Fill parent" })).toBeNull();
    cleanup();
    open([frame, child], "a");
    expect(screen.queryByRole("button", { name: "Fit content" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Fill parent" }));
    expect(asked).toEqual(["fill"]);
  });

  it("takes one folded row below the fields used most, not rows among them", () => {
    open([frame, child], "a");
    expect(window.document.querySelectorAll('[data-section="repeat"]')).toHaveLength(1);
    const section = window.document.querySelector('[data-section="repeat"]') as HTMLDetailsElement;
    expect(section.open).toBe(false);
    expect(section.contains(screen.getByRole("button", { name: "Fill parent" }))).toBe(true);
    expect(section.contains(screen.getByRole("button", { name: "Make copies" }))).toBe(true);
    for (const label of ["Opacity (%)", "Fill"]) {
      const used = screen.getAllByLabelText(label)[0]!;
      expect(used.compareDocumentPosition(section) & window.Node.DOCUMENT_POSITION_FOLLOWING, label).toBeTruthy();
    }
  });

  it("repeats into the columns, rows and gap typed", () => {
    open([frame, child], "a");
    fireEvent.change(screen.getByRole("spinbutton", { name: "Columns" }), { target: { value: "4" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Rows" }), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Gap between copies" }), { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Make copies" }));
    expect(asked).toEqual([[4, 2, 8]]);
  });

  it("has repeat for a group too, which a finger cannot drag the handle of", () => {
    open([boxNode("g", null, ["a"], { kind: "group", geometry: at(0, 0) }), boxNode("a", "g", [], { kind: "rect", geometry: at(0, 0) })], "g");
    const section = window.document.querySelectorAll('[data-section="repeat"]');
    expect(section).toHaveLength(1);
    expect(section[0]!.contains(screen.getByRole("button", { name: "Make copies" }))).toBe(true);
    expect(screen.getByLabelText("Opacity of the layer (%)").compareDocumentPosition(section[0]!) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section[0]!.querySelector("summary")!.textContent).toBe("Repeat");
  });

  it("has no repeat for a layer that a layout places", () => {
    const row = boxNode("f", null, ["a"], { geometry: at(0, 0), layout: { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } });
    open([row, child], "a");
    expect(screen.queryByRole("button", { name: "Make copies" })).toBeNull();
  });
});
