/**
 * @vitest-environment node
 *
 * The look stays: every command that promises it, on every sort of place of a few random designs, compared by what the
 * engine draws. The commands, and where one has a good reason to look different, are in `lookTruth.commands.ts`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mainLayerHidden, type Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { COMMANDS } from "./lookTruth.commands.ts";

// Every command on a few places of many designs: more designs find more than more places.
// `LH_SEEDS=1-40` looks at more of them by hand; 26 has a layer that fills and is a percent of a row at once.
const [LOW, HIGH] = (process.env.LH_SEEDS ?? "").split("-").map(Number) as [number, number | undefined];
const SEEDS = HIGH ? Array.from({ length: HIGH - LOW + 1 }, (_, at) => LOW + at) : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 26];
const PLACES_PER_DESIGN = 2;

describe.skipIf(!F.hasWasm)("what must keep the look keeps it", () => {
  let renderer: RustRenderer;
  let designs: Array<{ seed: number; document: Document; before: F.View[]; scene: ReturnType<typeof F.boxesOf> }>;
  beforeAll(async () => {
    renderer = await F.openRenderer();
    designs = SEEDS.map((seed) => {
      vi.spyOn(Math, "random").mockImplementation(F.seeded(seed * 97));
      const document = F.randomDocument(seed).store.getDocument() as Document;
      return { seed, document, before: F.look(renderer, document), scene: F.boxesOf(renderer, document) };
    });
  });
  afterAll(() => renderer?.dispose());

  it("the designs hold hidden copies and links", () => {
    const documents = designs.map(({ document }) => document);
    const hidden = documents.flatMap((document) => F.pageOf(document).nodes.filter((node) => node.kind === "instance" && mainLayerHidden(document, node, null)));
    expect(hidden.length).toBeGreaterThan(2);
    expect(documents.flatMap((document) => F.pageOf(document).nodes.filter((node) => node.text?.runs?.some((run) => run.link))).length).toBeGreaterThan(2);
  });

  it.each(COMMANDS.map((command) => [command.name, command] as const))("%s", (_name, command) => {
    let ran = 0;
    const different: string[] = [];
    for (const { seed, document, before, scene } of designs) {
      const places = command.places(document);
      const step = Math.max(1, Math.floor(places.length / PLACES_PER_DESIGN));
      for (let at = 0; at < places.length; at += step) {
        const outcome = command.run({ renderer, store: F.storeOf(document), scene, before }, places[at]!);
        if (!outcome) continue;
        ran += 1;
        if (outcome.found.length > 0) different.push(`seed ${seed} on ${outcome.on}: ${outcome.found.slice(0, 3).join(" ; ")}`);
      }
    }
    expect(different).toEqual([]);
    expect(ran).toBeGreaterThan(0);
  });
});
