/**
 * AI14 on the real engine: the offered fix comes with a before and after picture, needs a
 * confirmation, applies as one undo step and is re-audited. A locked layer gets a manual step.
 */
import * as React from "react";
import fs from "node:fs";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RustRenderer } from "@layouthero/renderer";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { EditAudit } from "./editAudit.ts";
import { hostFor, loadEngine, setup, wasmPath } from "./editAudit.fixture.tsx";
import { proposeFindingFix, renderFixPictures } from "./findingFix.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

withWasm("finding fix on the real engine", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await loadEngine();
  });
  afterAll(() => renderer.dispose());

  it("offers the fix with two different pictures; applying is one undo step and clears the finding", () => {
    const { store, tall } = setup();
    const audit = new EditAudit(renderer);
    const document = tall();
    const result = audit.run(document);
    const issue = result.issues.find((i) => i.ruleId === "TEXT_OVERLAP")!;
    const fix = proposeFindingFix(document, issue, renderer);
    expect(fix.kind).toBe("fix");
    if (fix.kind !== "fix") return;
    const pictures = renderFixPictures(document, issue, fix, renderer)!;
    expect(pictures.before).toMatch(/^data:image\/png;base64,/);
    expect(pictures.after).not.toBe(pictures.before);

    const revision = document.manifest.revision;
    expect(applyCanvasCommand(store, { expected_revision: fix.baseRevision, operations: fix.operations }).ok).toBe(true);
    expect(store.getDocument().manifest.revision).toBe(revision + 1);
    const fixed = audit.run(store.getDocument());
    expect(fixed.issues.filter((i) => i.ruleId === "TEXT_OVERLAP")).toEqual([]);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages).toEqual(document.manifest.pages);
  });

  it("moves the lower layer just below the upper one when the frame is not at the top of the page", () => {
    const { edit, tall } = setup();
    tall();
    const document = edit("hero", { geometry: { x: 40, y: 500, width: 390, height: 300, rotation: 0 } });
    const result = new EditAudit(renderer).run(document);
    const issue = result.issues.find((i) => i.ruleId === "TEXT_OVERLAP")!;
    const fix = proposeFindingFix(document, issue, renderer);
    // header ends at 20 + 80 inside the frame; plus the 12 px gap.
    expect(fix.kind === "fix" && fix.changes[0]!.after).toBe("112");
  });

  it("a locked layer gets a manual step and no operations", () => {
    const { edit, tall } = setup();
    tall();
    const document = edit("description", { locked: true });
    const result = new EditAudit(renderer).run(document);
    const issue = result.issues.find((i) => i.ruleId === "TEXT_OVERLAP")!;
    expect(proposeFindingFix(document, issue, renderer)).toEqual({
      kind: "locked",
      lockedNames: ["description"],
      move: { name: "description", y: 112 },
    });
  });

  it("in the editor: applies only after confirmation, then reports the finding gone", async () => {
    const { store, tall } = setup();
    tall();
    const onCommand = vi.fn((batch) => applyCanvasCommand(store, batch));
    const { Host } = hostFor(store, onCommand);
    render(<Host />);
    const toggle = screen.getByTestId("edit-audit-toggle");
    await waitFor(() => expect(toggle).toHaveTextContent(/: \d+$/), { timeout: 10_000 });
    fireEvent.click(toggle);
    const row = globalThis.document.querySelector('li[data-rule="TEXT_OVERLAP"]')!;
    fireEvent.click(row.querySelector('[data-testid="edit-audit-fix"]')!);
    await waitFor(() => expect(screen.getByTestId("edit-audit-before")).toBeInTheDocument(), { timeout: 10_000 });
    expect(screen.getByTestId("edit-audit-after")).toBeInTheDocument();
    expect(onCommand).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("edit-audit-apply"));
    expect(onCommand).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId("edit-audit-outcome")).toHaveTextContent("Uwaga zniknęła"), { timeout: 10_000 });
  }, 60_000);
});
