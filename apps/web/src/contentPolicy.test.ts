// @vitest-environment node
import fs from "node:fs";
import { expect, it } from "vitest";
import { PREVIEW_CSP } from "@layouthero/export/src/previewIsolation.ts";
import { contentPolicy, inlineScripts, withContentPolicy } from "./contentPolicy.ts";

const page = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const part = (policy: string, name: string) => policy.split("; ").find((one) => one.startsWith(`${name} `))!;

it("the built page runs no script that is not named", () => {
  const built = withContentPolicy(page);
  const policy = /Content-Security-Policy" content="([^"]*)"/.exec(built)![1]!;
  expect(policy).toBe(contentPolicy(page));
  expect(part(policy, "script-src")).not.toMatch(/unsafe-inline|'unsafe-eval'|https?:|\*/);
  expect(part(policy, "frame-src")).toBe("frame-src 'none'");
  expect(part(policy, "object-src")).toBe("object-src 'none'");
  // One of the page, one of the preview, one of the frame of an extension.
  expect(inlineScripts(page)).toHaveLength(1);
  expect(policy.match(/'sha256-/g)).toHaveLength(3);
  // The preview inherits this policy: its script has the same hash in both.
  expect(policy).toContain(/'sha256-[^']+'/.exec(PREVIEW_CSP)![0]);
});

it("says so when the page has lost its policy", () => {
  expect(() => withContentPolicy("<html></html>")).toThrow(/no Content-Security-Policy/);
});
