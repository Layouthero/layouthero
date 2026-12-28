/**
 * AI13 on the real engine: the audit after an edit equals a full audit, names the collision at
 * 390 px, never lets an older revision replace a newer result, and waits for the pointer in the editor.
 */
import * as React from "react";
import fs from "node:fs";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { canonicalJson, type Document } from "@layouthero/core";
import { auditDocument, projectLayoutBoxes, type QualityIssue } from "@layouthero/quality";
import type { RustRenderer } from "@layouthero/renderer";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { EditAudit } from "./editAudit.ts";
import { layoutOnlyEngine } from "../canvas/layoutProjections.ts";
import { hostFor, loadEngine, setup, wasmPath } from "./editAudit.fixture.tsx";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

/** The set of findings, independent of order and of the timestamped evidence. */
const findings = (issues: readonly QualityIssue[]) =>
  issues.map(({ evidence: _evidence, ...issue }) => canonicalJson(issue)).sort();

withWasm("edit audit on the real engine", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await loadEngine();
  });
  afterAll(() => renderer.dispose());

  const full = (document: Document) =>
    findings(auditDocument(document, { layoutProjections: projectLayoutBoxes(renderer, document) }).issues);

  it("after each edit equals a full audit, and lays out only the edited root frame", () => {
    const { store, edit, tall } = setup();
    // As in the worker: layout without pixels, compared with a full audit that draws them.
    const audit = new EditAudit(layoutOnlyEngine(renderer));
    const snapshot = () => store.getSnapshot() as Document;
    expect(findings(audit.run(snapshot()).issues)).toEqual(full(snapshot()));

    const column = { kind: "column", gap: 8, padding: { top: 12, right: 12, bottom: 12, left: 12 }, align: "start" };
    const steps: Array<[() => Document, string[]]> = [
      [() => tall(), ["hero"]],
      [() => edit("faint", { paint: { kind: "solid", r: 10, g: 10, b: 10, a: 255 } }), ["other"]],
      [() => edit("description", { geometry: { x: 16, y: 120, width: 300, height: 40, rotation: 0 } }), ["hero"]],
      [() => edit("header", { locked: true }), ["hero"]],
      // Auto layout with a child that fills: the boxes now come from the engine, not from geometry.
      [() => edit("hero", { layout: column }), ["hero"]],
      [() => edit("description", { size_mode: ["fill", "fixed"] }), ["hero"]],
      [() => edit("hero", { size_mode: ["fill", "hug"] }), ["hero"]],
      [() => edit("other", { geometry: { x: 0, y: 0, width: 390, height: 200, rotation: 0 } }), ["other"]],
      [() => (store.undo(), snapshot()), ["other"]],
    ];
    for (const [step, roots] of steps) {
      const document = step();
      const result = audit.run(document);
      expect(findings(result.issues)).toEqual(full(document));
      expect(result.full).toBe(false);
      expect(result.projectedRoots).toEqual(roots);
      // The cached boxes of the untouched frames are those a fresh full projection gives.
      const boxes = (layout: ReturnType<typeof projectLayoutBoxes>) =>
        layout.map((view) => view.boxes.map((box) => canonicalJson(box)).sort());
      expect(boxes(result.layout!)).toEqual(boxes(projectLayoutBoxes(renderer, document)));
    }
  });

  it("names both layers and the intersection at 390 px; an older revision cannot drop the warning", () => {
    const { store, tall } = setup();
    const audit = new EditAudit(renderer);
    const before = store.getDocument();
    expect(audit.run(before).issues.filter((i) => i.ruleId === "TEXT_OVERLAP")).toEqual([]);
    const after = audit.run(tall());
    const overlap = after.issues.find((i) => i.ruleId === "TEXT_OVERLAP")!;
    expect(overlap.nodeIds!.map((id) => id.value)).toEqual(["header", "description"]);
    expect(overlap.message).toContain("390");
    expect(overlap.overlap).toMatchObject({ x: 16, y: 72, width: 300, height: 28 });
    expect(audit.run(before)).toBe(after);
  });

  it("in the editor: audits after the edit and waits while the pointer is down", async () => {
    const { store, tall } = setup();
    const { host, Host } = hostFor(store, vi.fn((batch) => applyCanvasCommand(store, batch)));
    render(<Host />);
    const toggle = screen.getByTestId("edit-audit-toggle");
    await waitFor(() => expect(toggle).toHaveTextContent(/: \d+$/), { timeout: 10_000 });
    const clean = toggle.textContent;

    fireEvent.pointerDown(window);
    act(() => {
      tall();
      host.rerender();
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(toggle).toHaveTextContent("sprawdzanie"); // held back while the pointer is down
    fireEvent.pointerUp(window);
    await waitFor(() => expect(toggle.textContent).not.toBe(clean), { timeout: 10_000 });
    await waitFor(() => expect(toggle).not.toHaveTextContent("sprawdzanie"));
    fireEvent.click(toggle);
    expect(globalThis.document.querySelector('li[data-rule="TEXT_OVERLAP"]')).not.toBeNull();
  }, 60_000);
});
