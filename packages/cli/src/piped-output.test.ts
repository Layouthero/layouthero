// V5-A01: a long answer of the command reaches a pipe whole, also when its reader is slow (`approvals show --all |
// less`). The process used to leave with a part of it still waiting to be written.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId } from "@layouthero/core";

const pkgDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let dir: string;
let program: string;
let design: string;

const text = (i: number) => ({
  id: parseId(`text-${i}`), kind: "text", name: `Faint ${i}`, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: i * 24, width: 200, height: 20, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [100000, 100000], paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 }, asset_ref: null,
  component_ref: null, overrides: {}, semantic_role: null, text: { characters: "faint", font_size: 6, font_id: "inter-regular-4.0" },
});

beforeAll(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-piped-")));
  program = path.join(dir, "layouthero.mjs");
  execFileSync(path.join(pkgDir, "node_modules", ".bin", "rolldown"), ["-c", "rolldown.config.mjs", "--file", program], { cwd: pkgDir, stdio: "pipe" });
  const nodes = Array.from({ length: 1500 }, (_, i) => text(i));
  design = path.join(dir, "doc.json");
  fs.writeFileSync(design, JSON.stringify({
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "p", nodes, ordered_root_ids: nodes.map((node) => node.id) }],
    },
    tokens: [], components: [],
  }));
}, 60_000);
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a long answer into a pipe", () => {
  it("arrives whole although nobody reads it at first", { timeout: 60_000 }, async () => {
    const child = spawn(process.execPath, [program, "audit", design], { stdio: ["ignore", "pipe", "inherit"] });
    // Paused by hand: otherwise Node throws the output of an ended process away.
    child.stdout.pause();
    const closed = new Promise((resolve) => child.on("close", resolve));
    await new Promise((resolve) => setTimeout(resolve, 4000));
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (out += chunk));
    child.stdout.resume();
    await closed;
    expect(out.length).toBeGreaterThan(200_000);
    expect(() => JSON.parse(out)).not.toThrow();
  });
});
