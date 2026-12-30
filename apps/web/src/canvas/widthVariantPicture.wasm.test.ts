/**
 * @vitest-environment node
 *
 * `components.width-variant.1`: the picture of a component is as narrow as the component, and shows that component,
 * not the variant that a frame of that width would draw.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLibraryRelease, fromJson, type Document } from "@layouthero/core";
import cases from "../../../../packages/core/src/__fixtures__/width-variant-cases.json";
import { MATRIX_RENDER_VARIANTS, planMatrixRender, renderMatrixPlan } from "./matrixRender.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

const load = (): Document => fromJson(JSON.stringify(cases.drawn[0]!.document));

async function pictureSize(document: Document): Promise<[number, number]> {
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  try {
    // "bd" is 200 px wide, inside the Phone range; its phone variant is 100 px wide.
    const component = document.components.find((item) => item.id.value === "bd")!;
    const result = renderMatrixPlan(renderer, planMatrixRender(document, component, {}, MATRIX_RENDER_VARIANTS[0]!), 1);
    if (result.status !== "ready") throw new Error(JSON.stringify(result));
    return [result.own[0], result.own[1]];
  } finally {
    renderer.dispose();
  }
}

withWasm("the picture of a component of a set that follows the width", () => {
  it("shows that component", async () => {
    expect(await pictureSize(load())).toEqual([200, 48]);
  });

  it("shows that component under a pinned library too", async () => {
    const document = load();
    const release = createLibraryRelease("1.0.0", document.components, null, document.component_sets);
    expect(await pictureSize({ ...document, library: { releases: [release], pin: "1.0.0" } })).toEqual([200, 48]);
  });
});
