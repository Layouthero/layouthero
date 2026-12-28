// V5-E03: every build that people get has the emoji font, which is not in Git, and CI runs the tests that need it.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => fs.readFileSync(path.resolve(import.meta.dirname, "../..", file), "utf8");
const FETCH = "node scripts/fonts/fetch-emoji-font.mts";
/** The text has the command, and `later` only after it. */
const fetchedBefore = (text: string, later: string) => {
  expect(text).toContain(FETCH);
  expect(text.indexOf(later)).toBeGreaterThan(text.indexOf(FETCH));
};

describe("the emoji font in builds", () => {
  it("the Docker image fetches it before the app is built", () => {
    const dockerfile = read("docker/Dockerfile");
    expect(dockerfile).toContain("COPY scripts/fonts ./scripts/fonts");
    fetchedBefore(dockerfile, "RUN pnpm run build");
  });

  it("the release fetches it before the app is built", () => {
    fetchedBefore(read(".github/workflows/release.yml"), "pnpm run build");
  });

  it("a job of CI fetches it and runs the tests that are skipped without it", () => {
    const ci = read(".github/workflows/ci.yml");
    const job = ci.slice(ci.indexOf("\n  emoji-font:"), ci.indexOf("\n  fmt:"));
    for (const test of ["emojiFont.test", "emojiSubset.test", "emoji.real.browser"]) fetchedBefore(job, test);
  });

  it("the instructions for building it say how", () => {
    // The public README is README.md in the public repository, and stands in open-source/ where that one is made.
    const madeHere = fs.existsSync(path.resolve(import.meta.dirname, "../../open-source/split.json"));
    for (const file of ["README.md", ...(madeHere ? ["open-source/files/README.md"] : [])]) fetchedBefore(read(file), "pnpm run build");
  });
});
