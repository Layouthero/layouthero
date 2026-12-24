// Assessment 2: one look for fields, lists and buttons, letters that travel with the app, a readable switched-off button.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./scanner.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.join(here, "../index.css"), "utf8");
const tokens = (from: string): Map<string, string> => {
  const start = css.indexOf(from);
  return new Map([...css.slice(start, css.indexOf("\n}", start)).matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((m) => [m[1]!, m[2]!]));
};
const light = tokens(":root {\n  color-scheme: light");
const themes = [["light", light], ["dark", new Map([...light, ...tokens("body.dark {")])]] as const;

describe("base look", () => {
  it("the first font of the page is one the app brings itself, in files that are there, and no bold is made up", () => {
    const family = /body \{[^}]*font-family: "([^"]+)"/.exec(css)?.[1];
    const faces = [...css.matchAll(/@font-face \{([^}]*)\}/g)].map((m) => m[1]!).filter((face) => face.includes(`"${family}"`));
    expect(faces.length).toBeGreaterThan(0);
    for (const face of faces) {
      expect(face).toContain("font-weight: 100 900");
      const file = /url\("([^"]+)"\)/.exec(face)![1]!;
      expect(fs.existsSync(path.join(here, "../../node_modules", file)), file).toBe(true);
    }
    // ą and ł are in the second file, "A" is in the first one.
    const ranges = faces.map((face) => /unicode-range: ([^;]+)/.exec(face)![1]!).join(", ");
    const covers = (code: number) => [...ranges.matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/g)].some(([, a, b]) => code >= parseInt(a!, 16) && code <= parseInt(b ?? a!, 16));
    for (const letter of "Aąłżéß€–") expect(covers(letter.codePointAt(0)!), letter).toBe(true);
    expect(css).toMatch(/html \{[^}]*font-synthesis: none/);
  });

  for (const [theme, vars] of themes) {
    const ratio = (a: string, b: string) => contrastRatio(vars.get(a)!, vars.get(b)!);
    it(`${theme}: the edge of a text field is at least 3:1 on its ground`, () => {
      expect(ratio("input-border", "panel")).toBeGreaterThanOrEqual(3);
    });
    it(`${theme}: the words of a switched-off button are readable, also under the pointer`, () => {
      const rule = /\n\.lh-button:is\(:disabled[^{]*:hover[^{]*\{([^}]*)\}/.exec(css)![1]!;
      const token = (name: string) => new RegExp(`(?:^|\\s)${name}: var\\(--([a-z-]+)\\)`).exec(rule)![1]!;
      expect(rule).toContain("opacity: 1");
      expect(ratio(token("color"), token("background"))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("people who ask for more contrast get the strong edge everywhere", () => {
    expect(css).toMatch(/@media \(prefers-contrast: more\) \{\s*:root, body\.dark \{ --input-border: var\(--field-border\); --control-border: var\(--field-border\); \}/);
  });
});
