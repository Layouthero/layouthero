// P0-A2: the CLI writes only inside --out, whatever the document or the folder contains.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FORMAT_VERSION, parseId } from "@layouthero/core";
import { writeInside } from "./args";
import { cmdBundle, cmdExport } from "./index";

const node = (id: string) => ({
  id: parseId(id), kind: "rect", name: "Card", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [100, 100], paint: { kind: "none" },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
});
const makeDoc = (documentId: string, frameId = "n-1") => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId(documentId), project_id: parseId("proj-1"),
    title: "T", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
    pages: [{ id: parseId("page-1"), name: "Home", nodes: [node(frameId)], ordered_root_ids: [parseId(frameId)] }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});

let dir: string;
let input: string;
let outside: () => string[];
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-out-")));
  input = path.join(dir, "input.json");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  outside = () =>
    (fs.readdirSync(dir, { recursive: true }) as string[]).filter((name) => !/^(input\.json|work(\/out(\/.*)?)?)$/.test(name));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const ids = ["a/b", "../a", "a/../../b", "x/../../../y/index", "/tmp/a", "..", "a\\..\\b"];

it("export writes only inside --out for every target and id", async () => {
  for (const target of ["html", "react", "tailwind"]) {
    for (const id of ids) {
      fs.writeFileSync(input, JSON.stringify(makeDoc(id)));
      const out = path.join(dir, "work", "out");
      expect(await cmdExport([input, "--target", target, "--out", out]), `${target} ${id}`).toBe(0);
      expect(fs.readdirSync(out).length).toBeGreaterThan(0);
      expect(fs.readdirSync(out, { withFileTypes: true }).every((entry) => entry.isFile())).toBe(true);
      expect(outside()).toEqual([]);
      fs.rmSync(out, { recursive: true });
    }
  }
});

it("bundle writes only inside --out, for ids of documents and frames, and lists the files it wrote", async () => {
  const shot = path.join(dir, "work", "shot.png");
  fs.mkdirSync(path.join(dir, "work"));
  fs.writeFileSync(shot, "png");
  for (const id of ids) {
    fs.writeFileSync(input, JSON.stringify(makeDoc(id, id)));
    const out = path.join(dir, "work", "out");
    expect([0, 2]).toContain(await cmdBundle([input, "--out", out, "--screenshot", `${id}=${shot}`]));
    expect(outside()).toEqual(["work/shot.png"]);
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf-8"));
    expect(manifest.screenshots).toHaveLength(1);
    for (const { path: file } of manifest.files) expect(fs.statSync(path.join(out, file)).isFile()).toBe(true);
    fs.rmSync(out, { recursive: true });
  }
});

it("a link that is already in the folder is refused before anything is written", async () => {
  fs.writeFileSync(input, JSON.stringify(makeDoc("doc-1")));
  const [out, other] = [path.join(dir, "work", "out"), path.join(dir, "other.css")];
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(other, "mine");
  fs.symlinkSync(other, path.join(out, "document-doc-1.css"));
  expect(await cmdExport([input, "--target", "html", "--out", out])).toBe(1);
  expect(fs.readFileSync(other, "utf-8")).toBe("mine");
  expect(fs.readdirSync(out)).toEqual(["document-doc-1.css"]);

  const folder = path.join(dir, "elsewhere");
  fs.mkdirSync(folder);
  fs.symlinkSync(folder, path.join(out, "sub"));
  expect(() => writeInside(out, [{ path: "ok.txt", content: "" }, { path: "sub/deep/a.txt", content: "" }])).toThrow(/OUTSIDE_OUT/);
  expect(() => writeInside(out, [{ path: "../a.txt", content: "" }])).toThrow(/OUTSIDE_OUT/);
  expect(fs.readdirSync(folder)).toEqual([]);
  expect(fs.existsSync(path.join(out, "ok.txt"))).toBe(false);
});

it("an --out that is itself a link chosen by the person works, and a second run replaces its files", async () => {
  fs.writeFileSync(input, JSON.stringify(makeDoc("doc-1")));
  const real = path.join(dir, "work", "real");
  fs.mkdirSync(real, { recursive: true });
  const out = path.join(dir, "work", "out");
  fs.symlinkSync(real, out);
  for (let run = 0; run < 2; run += 1) expect(await cmdExport([input, "--target", "html", "--out", out])).toBe(0);
  expect(fs.readdirSync(real).sort()).toEqual(["document-doc-1.css", "document-doc-1.html"]);
});
