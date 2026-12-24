// Forma stage 8: no class selector in apps/web/src/**/*.css without a reference in the app sources.
// Same analysis as docs/production-plan/evidence/FORMA-S8/dead-css.mjs (run it for the list and the rules).
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const isTest = (f: string) => /\.(test|spec)\.[tj]sx?$/.test(f) || /\.browser\.entry\./.test(f) || f.includes("/test/") || f.includes("/__tests__/");
function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
function classesOf(css: string): Set<string> {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""').replace(/url\([^)]*\)/g, "url()");
  const found = new Set<string>();
  for (const m of stripped.matchAll(/([^{}]+)\{/g)) {
    const sel = m[1]!.trim();
    if (sel.startsWith("@")) continue;
    for (const c of sel.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) found.add(c[1]!);
  }
  return found;
}

describe("CSS has no dead classes", () => {
  it("every class selector is referenced by a non-test source, and App.css stays gone", () => {
    const files = walk(here);
    expect(files.some((f) => f.endsWith("App.css"))).toBe(false);
    const prodText =
      files.filter((f) => /\.tsx?$/.test(f) && !isTest(f)).map((f) => fs.readFileSync(f, "utf8")).join("\n") +
      fs.readFileSync(path.resolve(here, "../index.html"), "utf8");
    // Open-ended class names: `lh-x--${...}` templates and the StageLayout `lh-${name}` stage classes.
    const prefixes = new Set<string>();
    for (const m of prodText.matchAll(/([a-z][\w-]*[-_])\$\{/g)) if (m[1]!.startsWith("lh-") && m[1] !== "lh-") prefixes.add(m[1]!);
    for (const m of prodText.matchAll(/["'`]([a-z][\w-]*[-_])["'`]\s*\+/g)) if (m[1]!.startsWith("lh-") && m[1] !== "lh-") prefixes.add(m[1]!);
    const stageClasses = new Set(["plan", "explore", "design", "review", "deliver"].map((n) => `lh-${n}`));
    const referenced = (c: string) =>
      new RegExp(`(^|[^\\w-])${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`).test(prodText) ||
      stageClasses.has(c) ||
      [...prefixes].some((p) => c.startsWith(p));
    const dead: string[] = [];
    for (const f of files.filter((x) => x.endsWith(".css"))) {
      for (const c of classesOf(fs.readFileSync(f, "utf8"))) if (!referenced(c)) dead.push(`${path.relative(here, f)} .${c}`);
    }
    expect(dead).toEqual([]);
  });
});
