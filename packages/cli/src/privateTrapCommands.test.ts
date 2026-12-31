// CLI commands that promise to leave private, confidential, or hidden layers out:
// export (private/confidential), picture (private/confidential/hidden), export-all (private/confidential/hidden),
// export-assets (private/confidential/hidden), check (hidden), code check (hidden), code compare (hidden).
// (bundle and code propose are in privateTrapBundle.test.ts; mcp serve is in privateTrap*.test.ts.)
import { afterAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readZip } from "@layouthero/export";
import { MARKER, TRAP_WAYS, privateTrap, type TrapPlace } from "../../core/src/privateTrap.fixture";
import { main } from "./index";

vi.setConfig({ testTimeout: 30_000 });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-trap-cmds-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const PRIVATE_PLACES: readonly TrapPlace[] = ["private", "confidential", "inside a private frame"];
const HIDDEN_PLACES: readonly TrapPlace[] = ["hidden", "inside a hidden frame"];
const ALL_WAYS = Object.keys(TRAP_WAYS);

// Ways that add structure relevant to export-all / export-assets (export_settings, picture, components/parts, sections);
// token-only ways on zanzibar-layer have no export rows, icons, or images and add nothing to ZIP output.
const EXPORT_ASSET_WAYS = [
  "its own words",
  "a variable",
  "a picture",
  "a component",
  "a component in a component",
  "a set of components",
  "a private part",
  "what an instance writes to a private part",
  "a variant that changes a private part",
  "a part an instance hides",
  "a part of a pinned release",
  "a part of an old release",
  "a link in Play",
  "a section and a part to export",
];

// Ways whose trap creates a component instance in the document (needed by `code check`, which rejects designs with no instances).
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

function readAllFiles(dir: string): Array<{ rel: string; text: string }> {
  const out: Array<{ rel: string; text: string }> = [];
  if (!fs.existsSync(dir)) return out;
  const walk = (cur: string) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      const rel = path.relative(dir, full);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".zip")) {
        for (const { path: zp, bytes } of readZip(new Uint8Array(fs.readFileSync(full)))) {
          out.push({ rel: `${rel}/${zp}`, text: Buffer.from(bytes).toString("utf8") });
        }
      } else if (/\.(html|css|tsx?|jsx?|json|svg|md|txt)$/i.test(entry.name)) {
        out.push({ rel, text: fs.readFileSync(full, "utf8") });
      }
    }
  };
  walk(dir);
  return out;
}

/**
 * Strip known-accepted variable names in CSS/Tailwind exports and non-text variable values
 * (color rgb(171,18,52) and stroke-width 7731, which existing tests keep in sheets).
 */
const stripAcceptedExportVars = (text: string): string =>
  text
    .replace(/--(?:lh-token|color-lh)-zanzibar-[ab](?:-name)?\b/g, "")
    .replace(/Token \\?"zanzibar-[ab] name\\?"/g, "")
    .replace(/\brgb\(171,\s*18,\s*52\)/g, "")
    .replace(/:\s*7731\b/g, ": ");

let seq = 1000;
function writeDoc(way: string, place: TrapPlace): string {
  const file = path.join(tmp, `doc-${++seq}.json`);
  fs.writeFileSync(file, JSON.stringify(privateTrap(way, place)));
  return file;
}

describe("export leaves private and confidential layers out", () => {
  // "a part an instance hides" hides a non-private part on an open instance; HTML/React/Tailwind exports carry hidden non-private layers.
  const exportWays = ALL_WAYS.filter((w) => w !== "a part an instance hides");

  it.each(exportWays)("html, react, tailwind leak nothing private: %s", async (way) => {
    const leaks: string[] = [];
    for (const place of PRIVATE_PLACES) {
      const file = writeDoc(way, place);
      for (const target of ["html", "react", "tailwind"]) {
        const outDir = path.join(tmp, `exp-${seq}-${target}`);
        const res = await runCli(["export", file, "--target", target, "--out", outDir]);
        const cleanOut = stripAcceptedExportVars(res.stdout);
        if (MARKER.test(cleanOut)) leaks.push(`${place}/${target} stdout: ${cleanOut.match(MARKER)?.[0]}`);
        if (MARKER.test(res.stderr) && !res.stderr.startsWith("Left out ")) leaks.push(`${place}/${target} stderr: ${res.stderr}`);
        for (const f of readAllFiles(outDir)) {
          const clean = stripAcceptedExportVars(f.text);
          const m = clean.match(MARKER);
          if (m) leaks.push(`${place}/${target} ${f.rel}: …${clean.slice(Math.max(0, m.index! - 40), m.index! + 40)}`);
        }
      }
    }
    expect(leaks).toEqual([]);
  });
});

describe("picture leaves private, confidential, and multi-selection hidden layers out", () => {
  it.each(ALL_WAYS)("svg picture leaks nothing secret: %s", async (way) => {
    const leaks: string[] = [];
    for (const place of [...PRIVATE_PLACES, ...HIDDEN_PLACES]) {
      const doc = privateTrap(way, place);
      const file = path.join(tmp, `pic-${++seq}.json`);
      fs.writeFileSync(file, JSON.stringify(doc));
      const outSvg = path.join(tmp, `p-${seq}.svg`);
      const hasZ = doc.manifest.pages[0]!.nodes.some((n) => n.id.value === "zanzibar-layer");
      const layers = ["board", ...(hasZ ? ["zanzibar-layer"] : [])];
      const res = await runCli(["picture", file, ...layers.flatMap((l) => ["--layer", l]), "--out", outSvg]);
      if (fs.existsSync(outSvg)) {
        const svg = fs.readFileSync(outSvg, "utf8");
        const m = svg.match(MARKER);
        if (m) leaks.push(`${place} svg: …${svg.slice(Math.max(0, m.index! - 40), m.index! + 40)}`);
      }
      if (MARKER.test(res.stdout) && !res.stdout.includes(": hidden, left out")) leaks.push(`${place} stdout: ${res.stdout}`);
      if (MARKER.test(res.stderr) && !res.stderr.startsWith("Left out ")) leaks.push(`${place} stderr: ${res.stderr}`);
    }
    expect(leaks).toEqual([]);
  });
});

describe("export-all and export-assets leave private, confidential, and hidden layers out", () => {
  it.each(EXPORT_ASSET_WAYS)("export-all and export-assets zip files leak nothing secret: %s", async (way) => {
    const leaks: string[] = [];
    for (const place of [...PRIVATE_PLACES, ...HIDDEN_PLACES]) {
      const file = writeDoc(way, place);
      for (const cmd of ["export-all", "export-assets"] as const) {
        const outZip = path.join(tmp, `${cmd}-${seq}.zip`);
        const res = await runCli([cmd, file, "--out", outZip]);
        if (MARKER.test(res.stdout) && !res.stdout.includes("left out, marked private or confidential:") && !res.stdout.includes("The layer is hidden")) {
          leaks.push(`${cmd}/${place} stdout: ${res.stdout}`);
        }
        if (MARKER.test(res.stderr)) leaks.push(`${cmd}/${place} stderr: ${res.stderr}`);
        if (fs.existsSync(outZip)) {
          for (const { path: zp, bytes } of readZip(new Uint8Array(fs.readFileSync(outZip)))) {
            const text = Buffer.from(bytes).toString("utf8");
            const m = text.match(MARKER);
            if (m) leaks.push(`${cmd}/${place} zip/${zp}: …${text.slice(Math.max(0, m.index! - 40), m.index! + 40)}`);
          }
        }
      }
    }
    expect(leaks).toEqual([]);
  });
});

describe("check leaves hidden layers out", () => {
  // Only ways that add a hidden root frame or hidden instance change what check draws/reports; running representative hidden ways keeps runtime fast.
  const checkWays = ["its own words", "a link in Play", "a section and a part to export", "a part an instance hides"];
  it.each(checkWays)("check leaks nothing from hidden layers: %s", async (way) => {
    for (const place of HIDDEN_PLACES) {
      const file = writeDoc(way, place);
      const baseDir = path.join(tmp, `base-${seq}`);
      const outDir = path.join(tmp, `chk-${seq}`);
      const res = await runCli(["check", file, "--baseline", baseDir, "--out", outDir]);
      expect(res.stdout).not.toMatch(MARKER);
      expect(res.stderr).not.toMatch(MARKER);
      for (const f of readAllFiles(outDir)) expect(f.text, f.rel).not.toMatch(MARKER);
    }
  });
});

describe("code check and code compare leave hidden layers out", () => {
  it("code check reports no hidden instance", async () => {
    const repo = path.join(tmp, "code-repo");
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
    git("init", "-q", "-b", "main");
    fs.writeFileSync(path.join(repo, "src/Card.tsx"), `export function Card() { return <div />; }\n`);
    fs.writeFileSync(path.join(repo, "src/Kit.tsx"), `export function Kit() { return <div />; }\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    const head = git("rev-parse", "HEAD");

    for (const way of INSTANCE_WAYS) {
      for (const place of HIDDEN_PLACES) {
        const doc = privateTrap(way, place);
        const file = path.join(tmp, `cc-${++seq}.json`);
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
        const res = await runCli(["code", "check", file, "--repo", repo, "--mapping", mappingFile]);
        expect(res.stdout, `${way}/${place}`).not.toMatch(MARKER);
        expect(res.stderr, `${way}/${place}`).not.toMatch(MARKER);
      }
    }
  });

  it("code compare ignores hidden layers inside a frame", async () => {
    const doc = privateTrap("its own words", "hidden");
    const page = doc.manifest.pages[0]!;
    const innerHidden = { ...page.nodes.find((n) => n.id.value === "zanzibar-layer")!, id: { value: "zanzibar-inner" }, parent_id: { value: "board" } };
    page.nodes.push(innerHidden);
    page.nodes.find((n) => n.id.value === "board")!.children.push({ value: "zanzibar-inner" });
    const file = path.join(tmp, `cmp-${++seq}.json`);
    fs.writeFileSync(file, JSON.stringify(doc));
    const siteDir = path.join(tmp, `site-${seq}`);
    fs.mkdirSync(siteDir);
    fs.writeFileSync(path.join(siteDir, "index.html"), `<!doctype html><html><body><div data-lh-layer="board"><p data-lh-layer="title">Open words</p><div data-lh-layer="box"></div></div></body></html>`);
    const outDir = path.join(tmp, `cmp-out-${seq}`);
    const res = await runCli(["code", "compare", file, "--dir", siteDir, "--frame", "board", "--widths", "390", "--out", outDir]);
    expect(res.stdout).not.toMatch(MARKER);
    expect(res.stderr).not.toMatch(MARKER);
    for (const f of readAllFiles(outDir)) expect(f.text, f.rel).not.toMatch(MARKER);
  });

  it("still writes the words of an in-sight layer on export, including its text variable", async () => {
    for (const way of ["its own words", "the variable of an instance"]) {
      const file = writeDoc(way, "in sight");
      const outDir = path.join(tmp, `insight-${seq}-${way.replace(/\s+/g, "-")}`);
      await runCli(["export", file, "--target", "html", "--out", outDir]);
      const html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
      expect(html, way).toMatch(/Zanzibar (figure|words)/);
    }
  });
});
