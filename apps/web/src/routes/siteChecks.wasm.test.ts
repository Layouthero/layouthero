/**
 * @vitest-environment node
 *
 * Site checks with the boxes of the real engine: what a new project shows says nothing about cut text where
 * nothing is cut, and a text that really leaves its frame is in the list.
 */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { Document } from "@layouthero/core";
import { checkSite } from "@layouthero/export";
import { collectAuditOptionsAsync } from "../canvas/auditInputs.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { boxDocument, boxNode, wasmPath } from "../export/layoutBoxes.test.util.ts";
import { EXAMPLE_KITS, instantiateStarterKit } from "../kits/starterKits.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;
const LAYOUT = ["TEXT_CLIPPED", "TEXT_TOO_LONG", "TARGET_TOO_SMALL"];

const asked = async (document: Document) => {
  const { layoutProjections } = await collectAuditOptionsAsync(document, undefined, () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath))));
  expect(layoutProjections?.length).toBeGreaterThan(0);
  return checkSite(document, { layoutProjections }).filter((finding) => LAYOUT.includes(finding.rule));
};

withWasm("site checks with the engine's boxes", () => {
  it.each(EXAMPLE_KITS.map((kit) => kit.id))("the example %s, just made, has no cut text and no small target", async (kit) => {
    const document = instantiateStarterKit(kit);
    expect((await asked(document)).map((finding) => `${finding.rule} ${finding.parentName} / ${finding.layerName} ${finding.parts.edges ?? ""}`)).toEqual([]);
    expect(checkSite(document).filter((finding) => LAYOUT.includes(finding.rule))).toEqual([]);
  });

  it("finds the text that leaves its column, and the one its box cuts", async () => {
    const words = (id: string, characters: string, width: number, height: number) => boxNode(id, "root", [], {
      kind: "text", geometry: { x: 900, y: 900, width, height, rotation: 0 },
      text: { characters, font_size: 16, font_id: "inter-regular-4.0" },
    });
    const found = await asked(boxDocument([
      boxNode("root", null, ["fits", "wide", "low"], {
        geometry: { x: 0, y: 0, width: 200, height: 300, rotation: 0 },
        layout: { kind: "column", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
      }),
      words("fits", "Fits", 100, 24),
      words("wide", "Wide", 340, 24),
      words("low", "Several lines of words that need far more height than the box of this text has", 120, 20),
    ]));
    expect(found.map((finding) => [finding.rule, finding.layerId])).toEqual([["TEXT_CLIPPED", "wide"], ["TEXT_TOO_LONG", "low"]]);
  });
});
