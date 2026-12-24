// V5-E02: `code compare` draws the design with the font files of the project.
import { expect, it } from "vitest";
import type { Document } from "@layouthero/core";
import { fontFiles } from "./compare";

it("takes the project's font files from the design file, and --font still replaces a family", () => {
  const sha = "ab".repeat(32);
  const document = { fonts: [{ sha256: sha, family: "Box Sans", name: "box.ttf", weight: 400, weight_range: [100, 900] }] } as unknown as Document;
  const own = fontFiles([], "/nowhere", { document, assets: { [sha]: new Uint8Array([1, 2, 3]) } });
  expect(own.map(({ family, weight, body }) => [family, weight, body.length])).toEqual([["Box Sans", "100 900", 3]]);
  // A file the design does not hold is not made up.
  expect(fontFiles([], "/nowhere", { document, assets: {} })).toEqual([]);
  const replaced = fontFiles(["--font", `Box Sans=${__filename}`], "/nowhere", { document, assets: { [sha]: new Uint8Array(3) } });
  expect(replaced.map((font) => font.weight)).toEqual(["1 1000"]);
});
