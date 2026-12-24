// SE12: a pull request from a fork runs the tests, so the workflow holds no secret and may only read.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("the test workflow uses no secret and may only read the repository", () => {
  const ci = readFileSync(join(import.meta.dirname, "../../.github/workflows/ci.yml"), "utf8");
  expect(ci).not.toMatch(/\$\{\{[^}]*\bsecrets\b/);
  expect(ci).toMatch(/^permissions:\n  contents: read$/m);
});
