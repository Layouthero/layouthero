// V5-F11 0.4.10 part A: `layouthero values` lists the values seen in a selection, private layers withheld.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { main } from "./index";

const EXIT_SUCCESS = 0;
const EXIT_FATAL = 1;

const design = {
  manifest: {
    format_version: 1, document_id: "doc", project_id: "proj", title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: "page-1", name: "Page 1", ordered_root_ids: ["open", "secret"],
      nodes: [
        { id: "open", kind: "rect", name: "open", parent_id: null, children: [], visible: true, locked: false,
          geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: "none", size_mode: ["fixed", "fixed"],
          min: [0, 0], max: [100, 100], paint: { solid: { r: 200, g: 0, b: 0, a: 255 } },
          asset_ref: null, component_ref: null, overrides: {}, semantic_role: null },
        { id: "secret", kind: "rect", name: "secret", parent_id: null, children: [], visible: true, locked: false,
          geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: "none", size_mode: ["fixed", "fixed"],
          min: [0, 0], max: [100, 100], paint: { solid: { r: 1, g: 2, b: 3, a: 255 } },
          asset_ref: null, component_ref: null, overrides: {}, semantic_role: "private" },
      ],
    }],
  },
  tokens: [], components: [],
};

describe("values command", () => {
  let dir = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-values-test-"));
    fs.writeFileSync(path.join(dir, "design.json"), JSON.stringify(design));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("returns fatal when the file or the page is missing", async () => {
    expect(await main(["values"])).toBe(EXIT_FATAL);
    expect(await main(["values", path.join(dir, "gone.json"), "page-1", "open"])).toBe(EXIT_FATAL);
    expect(await main(["values", path.join(dir, "design.json"), "no-page", "open"])).toBe(EXIT_FATAL);
  });

  it("caps rows at 200 with the count left out, unless --all is given", async () => {
    const many = {
      manifest: {
        format_version: 1, document_id: "doc", project_id: "proj", title: "t", created_at: "0", updated_at: "0", active_branch: null, revision: 1,
        pages: [{
          id: "page-1", name: "Page 1",
          ordered_root_ids: Array.from({ length: 210 }, (_, i) => `n${i}`),
          nodes: Array.from({ length: 210 }, (_, i) => ({
            id: `n${i}`, kind: "rect", name: `n${i}`, parent_id: null, children: [], visible: true, locked: false,
            geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: "none", size_mode: ["fixed", "fixed"],
            min: [0, 0], max: [100, 100], paint: { solid: { r: i, g: 0, b: 0, a: 255 } },
            asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
          })),
        }],
      },
      tokens: [], components: [],
    };
    fs.writeFileSync(path.join(dir, "many.json"), JSON.stringify(many));
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await main(["values", path.join(dir, "many.json"), "page-1", ...Array.from({ length: 210 }, (_, i) => `n${i}`)])).toBe(EXIT_SUCCESS);
      const printed = JSON.parse(said.mock.calls.map((call) => call[0]).join("\n"));
      expect(printed.rows).toHaveLength(200);
      expect(printed.omitted_rows).toBe(10);
      said.mockClear();
      expect(await main(["values", "--all", path.join(dir, "many.json"), "page-1", ...Array.from({ length: 210 }, (_, i) => `n${i}`)])).toBe(EXIT_SUCCESS);
      const all = JSON.parse(said.mock.calls.map((call) => call[0]).join("\n"));
      expect(all.rows).toHaveLength(210);
      expect(all.omitted_rows).toBeUndefined();
    } finally {
      said.mockRestore();
    }
  });

  it("lists the values of the layers asked for, with a private layer left out", async () => {
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await main(["values", path.join(dir, "design.json"), "page-1", "open", "secret"])).toBe(EXIT_SUCCESS);
      const printed = JSON.parse(said.mock.calls.map((call) => call[0]).join("\n"));
      expect(printed.rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: "color", value: { r: 200, g: 0, b: 0, a: 255 }, uses: [expect.objectContaining({ layer: "open" })] }),
      ]));
      expect(JSON.stringify(printed)).not.toContain('"r":1');
      expect(printed.withheld).toBe("1 layer withheld");
    } finally {
      said.mockRestore();
    }
  });
});
