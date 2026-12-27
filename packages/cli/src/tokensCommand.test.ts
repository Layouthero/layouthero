// V5-F05 (0.3.2): `layouthero tokens` writes the variables of a project as files for code.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseId, type Document } from "@layouthero/core";
import { main } from "./index";

describe("layouthero tokens", () => {
  let dir = "";
  let design = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-cli-tokens-"));
    design = path.join(dir, "design.json");
    const document: Document = {
      manifest: { format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "0", updated_at: "0", pages: [{ id: parseId("p"), name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1 },
      token_collections: [{ id: parseId("brand"), name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }] }],
      tokens: [{ id: parseId("gap"), name: "gap", kind: { kind: "spacing" }, value: 8, alias: null, collection: parseId("brand"), mode_values: { south: { value: 12 } } }],
      components: [],
    };
    fs.writeFileSync(design, JSON.stringify(document));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("writes tokens.css, tokens.ts and tokens.json", async () => {
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    const out = path.join(dir, "out");
    expect(await main(["tokens", design, "--out", out])).toBe(0);
    expect(fs.readdirSync(out).sort()).toEqual(["tokens.css", "tokens.json", "tokens.ts"]);
    expect(fs.readFileSync(path.join(out, "tokens.css"), "utf8")).toContain('[data-lh-brand="south"] {\n  --lh-token-gap: 12px;');
    expect(JSON.parse(said.mock.calls[0]![0] as string)).toMatchObject({ revision: 1, fileCount: 3, diagnostics: [] });
    said.mockRestore();
  });

  it("asks for the file and the folder", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["tokens", design])).toBe(1);
    expect(said.mock.calls[0]![0]).toBe("Error: tokens requires <file> --out <dir>");
    said.mockRestore();
    log.mockRestore();
  });
});
