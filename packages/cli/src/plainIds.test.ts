// A design saved as JSON may write an id as plain text ("n-1"), as the core writes it, or as an object. Every command
// reads both alike.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FORMAT_VERSION, parseId, toJson, type Document } from "@layouthero/core";
import { main } from "./index";

const layer = (id: string, more: Record<string, unknown> = {}) => ({
  id: parseId(id), kind: "frame", name: `Card ${id}`, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 51, g: 102, b: 204, a: 255 },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
});
const design = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"),
    title: "T", created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
    pages: [{ id: parseId("page-1"), name: "Home", nodes: [layer("n-1", { children: [parseId("n-2")] }), layer("n-2", { parent_id: parseId("n-1"), kind: "rect", geometry: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } })], ordered_root_ids: [parseId("n-1")] }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
} as unknown as Document;

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-plain-"))));
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

const files = (at: string): Record<string, string> =>
  fs.statSync(at).isDirectory() ? Object.assign({}, ...fs.readdirSync(at).sort().map((name) => Object.fromEntries(Object.entries(files(path.join(at, name))).map(([k, v]) => [`${name}/${k}`, v])))) : { "": fs.readFileSync(at, "latin1") };

/** What a command says and writes for one spelling of the ids. */
async function run(spelling: "plain" | "object", args: (file: string, out: string) => string[]) {
  const home = path.join(dir, spelling);
  fs.mkdirSync(home);
  const file = path.join(home, "design.json");
  const out = path.join(home, "out");
  fs.writeFileSync(file, spelling === "plain" ? toJson(design) : JSON.stringify(design));
  const said: string[] = [];
  const hear = (...parts: unknown[]) => void said.push(parts.map(String).join(" ").replaceAll(home, "<home>"));
  vi.spyOn(console, "log").mockImplementation(hear);
  vi.spyOn(console, "error").mockImplementation(hear);
  const code = await main(args(file, out));
  vi.restoreAllMocks();
  return { code, said: said.join("\n"), files: fs.existsSync(out) ? files(out) : null };
}

describe("ids written as plain text", () => {
  it("are in the file the core writes", () => expect(toJson(design)).toContain('"id":"n-1"'));

  it.each<[string, (file: string, out: string) => string[]]>([
    ["inspect", (file) => ["inspect", file]],
    ["values", (file) => ["values", file, "page-1", "n-1"]],
    ["audit", (file) => ["audit", file]],
    ["export html", (file, out) => ["export", file, "--target", "html", "--out", out]],
    ["export react", (file, out) => ["export", file, "--target", "react", "--out", out]],
    ["bundle", (file, out) => ["bundle", file, "--out", out]],
  ])("%s reads them as it reads objects", async (_name, args) => {
    const plain = await run("plain", args);
    const object = await run("object", args);
    expect(object.code, object.said).not.toBe(1);
    // The copy of the design in a bundle, and its sums, hold the same design with the fields in another order.
    const told = ({ code, said, files: made }: typeof plain) => ({
      code, said, names: made && Object.keys(made), files: made && Object.entries(made).filter(([name]) => !/\.(json|lhproj)\/$/.test(name)),
    });
    expect(told(plain)).toEqual(told(object));
  });

  it("a file that breaks a rule is still refused, with the rule", async () => {
    const file = path.join(dir, "broken.json");
    fs.writeFileSync(file, toJson(design).replace('"revision":1', '"revision":-1'));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await main(["audit", file])).toBe(1);
    expect(error.mock.calls.join("\n")).toMatch(/invalid document: .*revision/);
  });
});
