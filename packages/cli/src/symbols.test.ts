// V5-E03: `inspect` says a private-use letter in words, never as an invisible character.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseId, type Document } from "@layouthero/core";
import { cmdInspect } from "./index";

const documentWith = (characters: string): Document => ({
  manifest: {
    format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
    created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
    pages: [{
      id: parseId("p"), name: "P",
      nodes: [{
        id: parseId("home"), kind: "text", name: "Home", parent_id: null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" },
        size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
        paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
        overrides: {}, semantic_role: null,
        text: { characters, font_size: 24, font_id: "inter-regular-4.0" },
      }],
      ordered_root_ids: [parseId("home")],
    }],
    active_branch: null, revision: 1,
  },
  tokens: [],
  components: [],
});

let dir: string;
let out: string[];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-symbols-"));
  out = [];
  vi.spyOn(console, "log").mockImplementation((line) => void out.push(String(line)));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("inspect and private-use letters", () => {
  it("lists the code points in words and does not emit the letter itself", async () => {
    const file = path.join(dir, "doc.json");
    fs.writeFileSync(file, JSON.stringify(documentWith(`Home ${String.fromCodePoint(0xe123)}`)));
    expect(await cmdInspect([file])).toBe(0);
    const shown = JSON.parse(out.join("\n"));
    expect(shown).toMatchObject({ symbols: [{ page: "P", id: "home", name: "Home", codePoints: ["U+E123"] }] });
    expect(out.join("\n")).not.toContain(String.fromCodePoint(0xe123));
  });

  it("omits the list when no text has a private letter", async () => {
    const file = path.join(dir, "doc.json");
    fs.writeFileSync(file, JSON.stringify(documentWith("Hello")));
    expect(await cmdInspect([file])).toBe(0);
    expect(JSON.parse(out.join("\n"))).not.toHaveProperty("symbols");
  });
});
