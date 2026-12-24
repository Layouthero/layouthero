/**
 * M4-05.01: `audit` judges a document with the Review view's inputs (engine layout, known assets),
 * data errors and rule violations have different exit codes, and `export --out` writes the files
 * the exporter produces for the same revision.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import { exportFaces, exportHtml } from "@layouthero/export";
import { auditDocument, projectLayoutBoxes } from "@layouthero/quality";
import { openRustRenderer } from "@layouthero/renderer";
import { buildMcpServeServer, cmdAudit, cmdBundle, cmdExport } from "./index";

const wasm = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasm) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-cli-parity-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function node(id: string, kind: Node["kind"], parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [2000, 2000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
  } as Node;
}

// Two texts authored on the same spot in a column: only the engine knows they do not collide.
function document(): Document {
  const column = { kind: "column", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
  const text = { characters: "Hello", font_id: "inter-regular-4.0", font_size: 14 };
  const solid = { kind: "solid", r: 200, g: 200, b: 200, a: 255 } as const;
  const base = new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
        created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z", active_branch: null, revision: 1,
        pages: [{ id: parseId("page"), name: "P", ordered_root_ids: [parseId("root")], nodes: [
          node("root", "frame", null, ["one", "two"], { layout: column as Node["layout"], geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 } }),
          node("one", "text", "root", [], { text, paint: solid }),
          node("two", "text", "root", [], { text, paint: solid }),
        ] }],
      },
      tokens: [], components: [],
    } as unknown as Document,
  });
  return base.getDocument();
}

async function run(command: () => Promise<number>) {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const code = await command();
    return { code, out: log.mock.calls.map((c) => c.join(" ")).join("\n"), err: error.mock.calls.map((c) => c.join(" ")).join("\n") };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

const sorted = (issues: Array<{ ruleId: string; nodeId?: { value: string } }>) =>
  issues.map((i) => `${i.ruleId}:${i.nodeId?.value ?? ""}`).sort();

describe("CLI data errors", () => {
  it("exits 1 for unreadable or invalid data, not the findings code", async () => {
    const bad = path.join(dir, "bad.json");
    for (const content of ["{", JSON.stringify({ manifest: {} })]) {
      fs.writeFileSync(bad, content);
      expect((await run(() => cmdAudit([bad]))).code).toBe(1);
      expect((await run(() => cmdExport([bad]))).code).toBe(1);
    }
    fs.writeFileSync(bad, JSON.stringify(document()));
    expect((await run(() => cmdAudit([bad, "--engine", path.join(dir, "missing.wasm")]))).code).toBe(1);
  });
});

withWasm("CLI follows the Review rules (real wasm)", () => {
  it("reports the same sorted findings as the UI inputs, with exit code 2 for violations", async () => {
    const file = path.join(dir, "doc.json");
    fs.writeFileSync(file, JSON.stringify(document()));
    const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasm)));
    let ui: ReturnType<typeof auditDocument>;
    try {
      ui = auditDocument(document(), { layoutProjections: projectLayoutBoxes(renderer, document()) });
    } finally {
      renderer.dispose();
    }
    // Without the engine the authored boxes collide; with it they do not.
    expect(sorted(auditDocument(document()).issues)).not.toEqual(sorted(ui.issues));

    const result = await run(() => cmdAudit([file, "--engine", wasm]));
    expect(sorted(JSON.parse(result.out).qualityReport.issues)).toEqual(sorted(ui.issues));
    expect(ui.issues.some((i) => i.ruleId === "CONTRAST_LOW")).toBe(true);
    expect(result.code).toBe(2);

    const mcp = await buildMcpServeServer(file);
    try {
      const request = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "audit", arguments: {} } };
      const answer = JSON.parse((await mcp.server.handleRequest(JSON.stringify(request)))!);
      const audit = JSON.parse(answer.result.content[0].text);
      expect(sorted(audit.findings.filter((f: { source: string }) => f.source === "quality"))).toEqual(sorted(ui.issues));
    } finally {
      mcp.close();
    }

    const out = path.join(dir, "bundle");
    await run(() => cmdBundle([file, "--out", out]));
    const { issues } = JSON.parse(fs.readFileSync(path.join(out, "issues.json"), "utf-8")) as {
      issues: Array<{ ruleId: string; severity: string; message: string; source: string }>;
    };
    const text = (list: Array<{ ruleId: string; severity: string; message: string }>) =>
      list.map((i) => `${i.ruleId}:${i.severity}:${i.message}`).sort();
    expect(text(issues.filter((i) => i.source === "quality"))).toEqual(text(ui.issues));
  }, 120_000);
});

describe("CLI export --out", () => {
  it("writes the exporter's files for the same revision", async () => {
    const file = path.join(dir, "export.json");
    fs.writeFileSync(file, JSON.stringify(document()));
    const out = path.join(dir, "out");
    await run(() => cmdExport([file, "--target", "html", "--out", out]));
    const expected = exportHtml(document(), { format: "html", width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, fonts: exportFaces(document()) });
    expect(expected.files.length).toBeGreaterThan(0);
    for (const exported of expected.files) {
      expect(fs.readFileSync(path.join(out, exported.path), "utf-8")).toBe(exported.content);
    }
  });
});
