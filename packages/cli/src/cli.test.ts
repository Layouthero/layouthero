import { afterAll, beforeAll, describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseId, type Node } from "@layouthero/core";
import { cmdInit, cmdInspect, cmdAudit, cmdExport, main } from "./index";

function makeRect(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? `rect-${idValue}`,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [100, 100],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    text: overrides.text ?? null,
  };
}

const EXIT_SUCCESS = 0;
const EXIT_FATAL = 1;

describe("M4-05 CLI", () => {
  // Per-run temp directory: fixed /tmp paths collide between parallel runs and leave files behind.
  let dir = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-cli-test-"));
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("says the version of the release, which the change list heads", async () => {
    const root = (name: string) => fs.readFileSync(new URL(`../../../${name}`, import.meta.url), "utf8");
    const { version } = JSON.parse(root("package.json")) as { version: string };
    expect(version).toBe(/^## (\d+\.\d+\.\d+)/m.exec(root("CHANGELOG.md"))![1]);
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      for (const flag of ["--version", "-v"]) expect(await main([flag]), flag).toBe(EXIT_SUCCESS);
      expect(said.mock.calls).toEqual([[`layouthero ${version}`], [`layouthero ${version}`]]);
    } finally {
      said.mockRestore();
    }
  });

  it("gives the help of a command without an error", async () => {
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    const wrong = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const args of [["mcp", "--help"], ["mcp", "approvals", "-h"], ["export", "--help"]]) expect(await main(args), args.join(" ")).toBe(EXIT_SUCCESS);
      expect(said).toHaveBeenCalled();
      expect(wrong).not.toHaveBeenCalled();
    } finally {
      said.mockRestore();
      wrong.mockRestore();
    }
  });

  describe("cmdInit", () => {
    it("returns fatal when no dir provided", async () => {
      const code = await cmdInit([]);
      expect(code).toBe(EXIT_FATAL);
    });
    it("returns success with dir", async () => {
      const code = await cmdInit([path.join(dir, "test-project")]);
      expect(code).toBe(EXIT_SUCCESS);
    });
  });

  describe("cmdInspect", () => {
    it("returns fatal when no file provided", async () => {
      const code = await cmdInspect([]);
      expect(code).toBe(EXIT_FATAL);
    });
    it("returns fatal for missing file", async () => {
      const code = await cmdInspect([path.join(dir, "nonexistent.json")]);
      expect(code).toBe(EXIT_FATAL);
    });
    it("lists the values of chosen layers with --values", async () => {
      const file = path.join(dir, "values.json");
      const doc = {
        manifest: {
          format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0",
          pages: [{
            id: parseId("page-1"), name: "Page 1",
            nodes: [
              makeRect("red", { paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 } }),
              makeRect("private", { semantic_role: "private", paint: { kind: "solid", r: 12, g: 34, b: 56, a: 255 } }),
            ],
            ordered_root_ids: [parseId("red"), parseId("private")],
          }],
          active_branch: null, revision: 1,
        },
        tokens: [], components: [],
      };
      fs.writeFileSync(file, JSON.stringify(doc));
      const lines: string[] = [];
      const log = vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
      try {
        expect(await cmdInspect([file, "--values", "red,private"])).toBe(0);
      } finally {
        log.mockRestore();
      }
      const result = JSON.parse(lines.join("\n")).selectionValues;
      expect(result).toMatchObject({ layers_read: 1, values: [{ kind: "color", places: 1, layer_ids: ["red"] }] });
      expect(JSON.stringify(result)).not.toContain("private");
    });
    it("returns fatal for missing file (valid doc not on disk)", async () => {
      makeRect("root", { kind: "frame" });
      const code = await cmdInspect([path.join(dir, "test-doc.json")]);
      expect(code).toBe(EXIT_FATAL);
    });
  });

  describe("cmdAudit", () => {
    it("returns fatal when no file provided", async () => {
      const code = await cmdAudit([]);
      expect(code).toBe(EXIT_FATAL);
    });
    it("returns fatal for missing file", async () => {
      const code = await cmdAudit([path.join(dir, "nonexistent.json")]);
      expect(code).toBe(EXIT_FATAL);
    });
  });

  describe("cmdExport", () => {
    it("returns fatal when no file provided", async () => {
      const code = await cmdExport([]);
      expect(code).toBe(EXIT_FATAL);
    });
  });
});
