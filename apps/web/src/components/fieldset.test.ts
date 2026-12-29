/** @vitest-environment node */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Groups that stand in a grid, or whose caption is only for a screen reader. */
const FINE = [
  "canvas/LayerTree.tsx",
  "components/Fieldset.tsx",
  "components/GoogleFontsPicker.tsx",
  "components/InstalledFontsPicker.tsx",
  "extensions/ExtensionsPanel.tsx",
  "routes/Explore.tsx",
];

it("a group of fields with a caption is a Fieldset, so that Safari gives it the right height at once", () => {
  const files = (fs.readdirSync(src, { recursive: true }) as string[]).map((file) => file.split(path.sep).join("/"));
  const plain = files
    .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx") && !FINE.includes(file))
    .filter((file) => /<fieldset\b(?:[^>]|=>)*>\s*<legend/.test(fs.readFileSync(path.join(src, file), "utf8")));
  expect(plain).toEqual([]);
});
