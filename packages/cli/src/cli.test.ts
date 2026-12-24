import { afterAll, beforeAll, describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseId, type Node } from "@layouthero/core";
import { cmdInit, cmdInspect, cmdAudit, cmdExport } from "./index";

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
