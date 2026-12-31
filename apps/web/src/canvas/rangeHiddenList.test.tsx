// @vitest-environment jsdom
// The layer list and the spoken selection say what the canvas shows: whether the drawn width range hides a layer,
// and the size it gives it.
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DocumentStore, parseId, type Document, type Operation } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { LayerTree } from "./LayerTree.tsx";
import { Design } from "../routes/Design.tsx";

afterEach(cleanup);

function made(): Document {
  const store = new DocumentStore({
    document: documentOf("Ranges", [[
      layer("frame", "screen", [0, 0, 390, 400]),
      layer("rect", "off", [10, 10, 40, 24], { inside: "screen" }),
      layer("rect", "on", [70, 10, 40, 24], { inside: "screen", visible: false }),
    ]]),
  });
  const apply = (...operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  apply({ kind: "DefineBreakpoint", breakpoint: { id: parseId("phone"), name: "Phone", min_width: 0, max_width: 600 } });
  apply({ kind: "SetWidthOverride", id: parseId("off"), range_ids: [parseId("phone")], set: { visible: false } } as Operation);
  apply({ kind: "SetWidthOverride", id: parseId("on"), range_ids: [parseId("phone")], set: { visible: true } } as Operation);
  apply({ kind: "SetWidthOverride", id: parseId("on"), range_ids: [parseId("phone")], set: { size: { width: 220, height: 100 } } } as Operation);
  return store.getDocument();
}

it("shows and hides a row by the value of the drawn width range", () => {
  setLocale("en");
  render(<LayerTree document={made()} pageId="page-1" selection={[]} onCommand={() => ({ ok: false }) as never} onSelectionChange={() => {}} />);
  expect(screen.getByRole("button", { name: "Show off" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Hide on" })).toBeTruthy();
});

it("speaks a selected layer as the drawn width range shows it", () => {
  setLocale("en");
  render(<Design document={made()} pageId="page-1" loadRenderer={() => Promise.reject(new Error("no engine here"))} onCommand={() => ({ ok: false }) as never} />);
  const summary = () => screen.getByTestId("canvas-selection-summary").textContent;
  fireEvent.click(screen.getByRole("treeitem", { name: /^screen\b/ }));
  fireEvent.keyDown(screen.getByRole("treeitem", { name: /^screen\b/ }), { key: "ArrowRight" });
  fireEvent.click(screen.getByRole("treeitem", { name: /^on\b/ }));
  expect(summary()).toBe("Canvas selection: on (rectangle), x 70, y 10, 220 by 100.");
  fireEvent.click(screen.getByRole("treeitem", { name: /^off\b/ }));
  expect(summary()).toContain("40 by 24, hidden.");
});
