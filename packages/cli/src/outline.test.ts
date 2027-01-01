// V5-F07: outlining a stroke and flattening layers from the command line.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { main } from "./index";

const node = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

const stroked = node("line", {
  surface: {
    curves: [{ id: "c1", p0: { x: 10, y: 50 }, c1: { x: 10, y: 50 }, c2: { x: 90, y: 50 }, p1: { x: 90, y: 50 } }],
    strokes: [{ id: "s1", visible: true, thickness: 10, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 10, g: 20, b: 30, a: 255 } }],
    path_open: true,
  },
});

const makeDoc = (): Document => ({
  manifest: {
    format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "0", updated_at: "0",
    pages: [{ id: parseId("pg"), name: "P", nodes: [stroked], ordered_root_ids: [parseId("line")] }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});

const artifact = path.resolve(import.meta.dirname, "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const hasEngine = fs.existsSync(artifact);

let folder: string;
let file: string;
let output: string[];
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-outline-"));
  file = path.join(folder, "doc.json");
  fs.writeFileSync(file, JSON.stringify(makeDoc()));
  output = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => void output.push(line));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(folder, { recursive: true, force: true });
});

describe("layouthero outline", () => {
  it.runIf(hasEngine)("outlines a stroke into filled curves and reports the lost stroke", async () => {
    expect(await main(["outline", file, "--layer", "line", "--engine", artifact])).toBe(0);
    const stored = JSON.parse(fs.readFileSync(file, "utf8"));
    const outlined = stored.manifest.pages[0].nodes[0];
    expect(outlined.surface.curves).toHaveLength(4);
    expect(outlined.surface.strokes).toBeUndefined();
    expect(outlined.surface.fills[0].paint).toEqual({ kind: "solid", color: { r: 10, g: 20, b: 30, a: 255 } });
    expect(JSON.parse(output.at(-1)!).losses).toEqual([{ kind: "stroke", name: "line", what: "s1" }]);
  });

  it("refuses without a layer", async () => {
    expect(await main(["outline", file])).toBe(1);
  });

  it.runIf(hasEngine)("--dry-run prints the plan and writes nothing", async () => {
    const before = fs.readFileSync(file, "utf8");
    expect(await main(["outline", file, "--layer", "line", "--engine", artifact, "--dry-run"])).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    const printed = JSON.parse(output.at(-1)!);
    expect(printed.dry_run).toBe(true);
    expect(printed.operations).toHaveLength(1);
    expect(printed.losses).toEqual([{ kind: "stroke", name: "line", what: "s1" }]);
  });
});
