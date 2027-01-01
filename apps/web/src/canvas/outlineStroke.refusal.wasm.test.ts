// The engine refuses a plan in its own words; the person gets the translated sentence for the reason.
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setLocale, translateNow } from "../i18n/index.ts";
import { flattenReason, outlineStrokeReason, planFailureText, planFlatten, planOutline } from "./outlineStroke.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

vi.mock("./wasmArtifact.ts", () => ({ loadCanvasWasmBytes: async () => new Uint8Array(fs.readFileSync(wasmPath)) }));

const stroke = (align: "center" | "inner" | "outer") => ({ id: "s", visible: true, thickness: 8, align, cap: "butt" as const, join: "miter" as const, dash: [] as number[], color: { r: 0, g: 0, b: 0, a: 255 } });
const stroked = (id: string, align: "center" | "inner" | "outer" = "center") => makeSurfaceNode(id, { surface: { strokes: [stroke(align)] } as never });
const frame = () => [
  makeSurfaceNode("frame", { kind: "frame", children: [{ value: "child" }] }),
  makeSurfaceNode("child", { parent_id: { value: "frame" } }),
];

withWasm("refusals of outline and flatten from the real engine", () => {
  it.each([
    ["an inner stroke", [stroked("n1", "inner")], "cmdErr.outline.innerStroke"],
    ["an outer stroke", [stroked("n1", "outer")], "cmdErr.outline.outerStroke"],
  ] as const)("outlining %s answers with the reason", async (_name, nodes, key) => {
    setLocale("pl");
    const plan = await planOutline(makeSurfaceDocument([...nodes]), "n1");
    expect(plan.ok).toBe(false);
    expect(planFailureText(plan, "outline-stroke")).toBe(translateNow(key));
  });

  it("flattening two layers with visible strokes answers with the reason", async () => {
    setLocale("pl");
    const plan = await planFlatten(makeSurfaceDocument([stroked("a"), stroked("b")]), ["a", "b"]);
    expect(plan.ok).toBe(false);
    expect(planFailureText(plan, "flatten")).toBe(translateNow("cmdErr.flatten.visibleStroke"));
  });

  it("flattening a frame says it of flattening, not of outlining", async () => {
    setLocale("en");
    const plan = await planFlatten(makeSurfaceDocument(frame()), ["frame"]);
    expect(plan.ok).toBe(false);
    expect(planFailureText(plan, "flatten")).toBe("A layer in the choice has no path to flatten.");
  });
});

describe("what can never work is said before anything is computed", () => {
  it.each(["inner", "outer"] as const)("a stroke on the %s side is not outlined", (align) => {
    expect(outlineStrokeReason([stroked("n1", align)])).toBe(`cmdErr.outline.${align}Stroke`);
  });

  it("a stroke from a saved style is left to the engine", () => {
    expect(outlineStrokeReason([{ ...stroked("n1", "inner"), style: "ink" }])).toBeNull();
  });

  it("a frame or a group is not flattened", () => {
    expect(flattenReason([frame()[0]!])).toBe("cmdErr.flatten.frameLayer");
    expect(flattenReason([makeSurfaceNode("g", { kind: "group" })])).toBe("cmdErr.flatten.frameLayer");
    expect(flattenReason([makeSurfaceNode("empty", { kind: "frame" })])).toBe("cmdErr.flatten.frameLayer");
  });

  it("a union of shapes still flattens from its parts", () => {
    const union = makeSurfaceNode("u", { kind: "group", surface: { boolean: { op: "union", argument_ids: ["a", "b"] } } as never });
    expect(flattenReason([union])).toBeNull();
  });

  it("another boolean operation is not flattened", () => {
    const subtract = makeSurfaceNode("u", { kind: "group", surface: { boolean: { op: "subtract", argument_ids: ["a", "b"] } } as never });
    expect(flattenReason([subtract])).toBe("cmdErr.flatten.booleanOperation");
  });

  it("several layers with a visible stroke are not flattened", () => {
    expect(flattenReason([stroked("a"), makeSurfaceNode("b")])).toBe("cmdErr.flatten.visibleStroke");
    expect(flattenReason([stroked("a")])).toBeNull();
  });
});
