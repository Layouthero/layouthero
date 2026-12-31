// Part 3: `bundle` and `code propose` over the trap project: every file of the output folder.
import { afterAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unpackArchiveBytes } from "@layouthero/core";
import { MARKER, TRAP_WAYS, privateTrap, type TrapPlace } from "../../core/src/privateTrap.fixture";
import { main } from "./index";

vi.setConfig({ testTimeout: 30_000 });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-trap-bundle-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const PRIVATE_PLACES: readonly TrapPlace[] = ["private", "confidential", "inside a private frame"];
const HIDDEN_PLACES: readonly TrapPlace[] = ["hidden", "inside a hidden frame"];
const ALL_WAYS = Object.keys(TRAP_WAYS);
const INSTANCE_WAYS = ALL_WAYS.filter((way) => privateTrap(way, "hidden").manifest.pages[0]!.nodes.some((n) => n.component_ref));

async function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((s: unknown) => void stdout.push(String(s)));
  const err = vi.spyOn(console, "error").mockImplementation((s: unknown) => void stderr.push(String(s)));
  try {
    const code = await main(args);
    return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
  } finally {
    log.mockRestore();
    err.mockRestore();
  }
}

function readFolder(dir: string): Array<{ rel: string; text: string }> {
  const out: Array<{ rel: string; text: string }> = [];
  if (!fs.existsSync(dir)) return out;
  const walk = (cur: string) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      const rel = path.relative(dir, full);
      if (entry.isDirectory()) walk(full);
      else if (/\.(html|css|tsx?|jsx?|json|svg|md|txt)$/i.test(entry.name)) {
        out.push({ rel, text: fs.readFileSync(full, "utf8") });
      }
    }
  };
  walk(dir);
  return out;
}

/**
 * Strip known-accepted variable names and library items that withoutPrivateLayers intentionally keeps
 * (non-text tokens, token collections, saved styles, and non-private library components).
 */
const stripAcceptedBundle = (text: string): string =>
  text
    .replace(/--(?:lh-token|color-lh)-zanzibar-[ab](?:-name)?\b/g, "")
    .replace(/"zanzibar-[ab](?: name)?"/g, '""')
    .replace(/\brgb\(171,\s*18,\s*52\)/g, "")
    .replace(/"r":\s*171\b/g, '"r": 0')
    .replace(/:\s*7731\b/g, ": 0")
    .replace(/"value":\s*7731\b/g, '"value": 0')
    .replace(/"font_family":\s*"Zanzibar Sans"/g, '"font_family": ""')
    .replace(/zanzibar-(?:set|day|night|look|kit|inner|root|leaf|nested|small|large|family|s|l)/g, "")
    .replace(/Zanzibar (?:set|day|night|look|note|group|family|size)/g, "")
    .replace(/"keywords":\["Zanzibar"\]/g, "\"keywords\":[]");

let seq = 2000;
function writeDoc(way: string, place: TrapPlace): string {
  const file = path.join(tmp, `doc-${++seq}.json`);
  fs.writeFileSync(file, JSON.stringify(privateTrap(way, place)));
  return file;
}

describe("bundle leaves private and confidential layers out of every file", () => {
  // "a part an instance hides" hides a non-private part on an open instance; HTML/React exports carry hidden non-private layers.
  const bundleWays = ALL_WAYS.filter((w) => w !== "a part an instance hides");

  it.each(bundleWays)("bundle folder leaks nothing private: %s", async (way) => {
    const leaks: string[] = [];
    for (const place of PRIVATE_PLACES) {
      const file = writeDoc(way, place);
      const outDir = path.join(tmp, `bundle-${seq}`);
      const res = await runCli(["bundle", file, "--out", outDir]);
      if (MARKER.test(res.stdout)) leaks.push(`${place} stdout: ${res.stdout}`);
      if (MARKER.test(res.stderr) && !res.stderr.startsWith("Left out ")) leaks.push(`${place} stderr: ${res.stderr}`);

      for (const f of readFolder(outDir)) {
        const clean = stripAcceptedBundle(f.text);
        const m = clean.match(MARKER);
        if (m) leaks.push(`${place} ${f.rel}: …${clean.slice(Math.max(0, m.index! - 50), m.index! + 40)}`);
      }

      const archPath = path.join(outDir, "archive.lhproj");
      if (fs.existsSync(archPath)) {
        const unpacked = await unpackArchiveBytes(new Uint8Array(fs.readFileSync(archPath)));
        expect(unpacked.ok).toBe(true);
        const docJson = stripAcceptedBundle(JSON.stringify(unpacked.archive!.document));
        const m = docJson.match(MARKER);
        if (m) leaks.push(`${place} archive.lhproj: …${docJson.slice(Math.max(0, m.index! - 50), m.index! + 40)}`);
      }
    }
    expect(leaks).toEqual([]);
  });
});

describe("code propose leaves private, confidential, and hidden layers out", () => {
  it("code propose change.json and included export folder leak nothing secret", async () => {
    const repo = path.join(tmp, "repo");
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
    git("init", "-q", "-b", "main");
    fs.writeFileSync(path.join(repo, "src/Card.tsx"), `export function Card({ title }: { title?: string }) { return <div>{title}</div>; }\n`);
    fs.writeFileSync(path.join(repo, "src/Kit.tsx"), `export function Kit() { return <div />; }\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    const head = git("rev-parse", "HEAD");

    const leaks: string[] = [];
    for (const way of INSTANCE_WAYS) {
      for (const place of [...PRIVATE_PLACES, ...HIDDEN_PLACES]) {
        const doc = privateTrap(way, place);
        const file = path.join(tmp, `cp-${++seq}.json`);
        fs.writeFileSync(file, JSON.stringify(doc));
        const mappingFile = path.join(tmp, `map-${seq}.json`);
        const comps = doc.components.map((c) => ({
          designId: c.id.value,
          path: c.id.value === "card" ? "src/Card.tsx" : "src/Kit.tsx",
          exportName: c.id.value === "card" ? "Card" : "Kit",
          props: {},
          commit: head,
          ref: "main",
        }));
        fs.writeFileSync(mappingFile, JSON.stringify({ components: comps }));

        // Also export HTML to include via --include, checking that included files don't leak private data.
        const exportDir = path.join(tmp, `cp-exp-${seq}`);
        if (PRIVATE_PLACES.includes(place) && way !== "a part an instance hides") {
          await runCli(["export", file, "--target", "html", "--out", exportDir]);
        }
        const changeFile = path.join(tmp, `chg-${seq}.json`);
        const args = [
          "code", "propose", file, "--repo", repo, "--mapping", mappingFile,
          "--into", "src/Page.tsx", "--branch", "layouthero/page", "--out", changeFile,
          ...(fs.existsSync(exportDir) ? ["--include", `${exportDir}=src/export`] : []),
        ];
        const res = await runCli(args);
        if (MARKER.test(res.stdout)) leaks.push(`${way}/${place} stdout: ${res.stdout}`);
        if (MARKER.test(res.stderr) && !res.stderr.startsWith("Left out ")) leaks.push(`${way}/${place} stderr: ${res.stderr}`);
        if (fs.existsSync(changeFile)) {
          const clean = stripAcceptedBundle(fs.readFileSync(changeFile, "utf8"));
          const m = clean.match(MARKER);
          if (m) leaks.push(`${way}/${place} change.json: …${clean.slice(Math.max(0, m.index! - 50), m.index! + 40)}`);
        }
      }
    }
    expect(leaks).toEqual([]);
  });

  it("still keeps in-sight sections and text in bundle", async () => {
    for (const way of ["its own words", "a section and a part to export"]) {
      const file = writeDoc(way, "in sight");
      const outDir = path.join(tmp, `bundle-insight-${seq}`);
      await runCli(["bundle", file, "--out", outDir]);
      const unpacked = await unpackArchiveBytes(new Uint8Array(fs.readFileSync(path.join(outDir, "archive.lhproj"))));
      expect(unpacked.ok).toBe(true);
      const raw = JSON.stringify(unpacked.archive!.document);
      if (way === "its own words") expect(raw).toContain("Zanzibar figure");
      else expect(raw).toContain("Zanzibar section");
    }
  });
});
