// D46: the built bin must run when invoked through a symlink and from a path with
// spaces (the isMain check used to compare file:// URL with raw argv[1]).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./index";

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let tmp: string;
let built: string;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-d46-"));
  const spaced = path.join(tmp, "dir with space");
  fs.mkdirSync(spaced);
  built = path.join(spaced, "layouthero.mjs");
  execFileSync(
    path.join(pkgDir, "node_modules", ".bin", "rolldown"),
    ["-c", "rolldown.config.mjs", "--file", built],
    { cwd: pkgDir, stdio: "pipe" },
  );
  fs.chmodSync(built, 0o755);
}, 120_000);

afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("D46 layouthero bin", () => {
  it("build output starts with a node shebang", () => {
    expect(fs.readFileSync(built, "utf8").startsWith("#!/usr/bin/env node\n")).toBe(true);
  });

  it("runs directly from a path containing a space (shebang)", () => {
    const out = execFileSync(built, ["--help"], { encoding: "utf8" });
    expect(out).toContain("Usage: layouthero");
  });

  it("the usage text names every option of `code propose`", () => {
    const usage = execFileSync(built, ["--help"], { encoding: "utf8" });
    const propose = /^ {2}code propose [^]*?(?=^ {2}\S)/m.exec(usage)![0];
    const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "code.ts"), "utf8");
    const body = /export function runPropose[^]*?\n}\n/.exec(source)![0];
    const read = [...body.matchAll(/(?:need|one|many)\(args, "(--[a-z-]+)"\)/g)].map((match) => match[1]!);
    expect(read).toContain("--include");
    for (const option of read) expect(propose, option).toContain(`${option} <`);
    expect(propose).toContain("--include <folder>=<path in the repository>");
  });

  it("runs through a symlink", () => {
    const link = path.join(tmp, "layouthero-link");
    fs.symlinkSync(built, link);
    const out = execFileSync(link, ["--help"], { encoding: "utf8" });
    expect(out).toContain("Usage: layouthero");
  });

  it("runs through a symlink in a spaced dir and a real command works", () => {
    const linkDir = path.join(tmp, "bin dir");
    fs.mkdirSync(linkDir);
    const link = path.join(linkDir, "layouthero");
    fs.symlinkSync(built, link);
    const file = path.join(linkDir, "doc.json");
    fs.writeFileSync(file, JSON.stringify({ manifest: { document_id: "doc-d46", revision: 7, pages: [] } }));
    const out = execFileSync(link, ["inspect", file], { encoding: "utf8" });
    expect(out).toContain("doc-d46");
  });

  it("keeps a non-zero exit code for unknown commands", () => {
    expect(() => execFileSync(built, ["nope"], { stdio: "pipe" })).toThrow(/status 1|Command failed/);
  });
});

describe("D46 isMainModule", () => {
  it("matches symlink and spaces, rejects others", () => {
    const real = path.join(tmp, "dir with space", "layouthero.mjs");
    const link = path.join(tmp, "layouthero-link");
    const url = new URL(`file://${encodeURI(real)}`).href;
    expect(isMainModule(url, real)).toBe(true);
    expect(isMainModule(url, link)).toBe(true);
    expect(isMainModule(url, path.join(tmp, "other.mjs"))).toBe(false);
    expect(isMainModule(url, undefined)).toBe(false);
  });
});
