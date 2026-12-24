// D63: mask kinds built from a selection (unit level, no UI).
import { describe, expect, it } from "vitest";
import { buildSelectionSurfaceCommand, selectionSurfaceAvailability } from "./selectionSurface.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

describe("buildSelectionSurfaceCommand mask kinds (D63)", () => {
  const doc = () => makeSurfaceDocument([makeSurfaceNode("photo"), makeSurfaceNode("circle", { kind: "ellipse" })]);
  const selection = ["photo", "circle"];

  function maskOf(id: "mask-make" | "mask-make-vector") {
    const built = buildSelectionSurfaceCommand(doc(), "page-1", selection, id);
    expect(built.ok).toBe(true);
    if (!built.ok) throw new Error(built.message);
    expect(built.batch.operations).toHaveLength(1);
    return JSON.stringify(built.batch.operations[0]);
  }

  it("alpha keeps working", () => {
    expect(maskOf("mask-make")).toContain('"kind":"alpha"');
  });

  it("vector writes the stored vector kind with the same mask layer", () => {
    const op = maskOf("mask-make-vector");
    expect(op).toContain('"kind":"vector"');
    expect(op).toContain('"mask_id":"circle"');
  });

  it("vector is unavailable for one layer, like alpha", () => {
    const availability = selectionSurfaceAvailability(doc(), "page-1", ["photo"]);
    expect(availability["mask-make-vector"]).toBe(availability["mask-make"]);
    expect(availability["mask-make-vector"]).toBe("surface.cmd.needTwo");
  });
});
