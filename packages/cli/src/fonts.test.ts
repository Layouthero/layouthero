// `layouthero fonts` and the font tools of `mcp serve`: what is missing, what a replacement changes, and the file.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FORMAT_VERSION, parseId } from "@layouthero/core";
import type { ApprovalTerminal } from "./approvals";
import { runFontsMissing, runFontsReplace, type BundledFiles } from "./fonts";
import { buildMcpServeServer } from "./index";

const layer = (id: string, locked = false) => ({
  id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  text: { characters: "Zażółć 漢", font_size: 16, font_id: "Helvetica" },
});

function designFile(locked = false): string {
  const nodes = [layer("title"), ...(locked ? [layer("held", true)] : [])];
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lh-fonts-")), "doc.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
        created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
        pages: [{ id: parseId("p"), name: "p", nodes, ordered_root_ids: nodes.map((node) => node.id) }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    }),
  );
  return file;
}

const fontDir = path.join(__dirname, "../../../benchmarks/native/text/fonts");
const FILES: Record<string, string> = {
  "inter-regular-4.0": "Inter-Regular.ttf",
  "noto-sans-hebrew-3.001": "NotoSansHebrew-Regular.ttf",
  "amiri-regular-1.001": "Amiri-Regular.ttf",
};
const bundled: BundledFiles = async (ids) => new Map(ids.flatMap((id) => (FILES[id] ? [[id, new Uint8Array(fs.readFileSync(path.join(fontDir, FILES[id]!)))] as const] : [])));

function terminal(answer: string | null): ApprovalTerminal & { lines: string[] } {
  const lines: string[] = [];
  return { lines, interactive: answer !== null, print: (line) => void lines.push(line), ask: async () => answer ?? "" };
}

const saved = (file: string) => JSON.parse(fs.readFileSync(file, "utf-8"));
const fontOf = (file: string, id: string) => saved(file).manifest.pages[0].nodes.find((node: any) => node.id.value === id).text.font_id;

describe("layouthero fonts", () => {
  it("lists the missing names with their uses", async () => {
    const lines: string[] = [];
    expect(await runFontsMissing([designFile()], (line) => lines.push(line))).toBe(false);
    expect(JSON.parse(lines.join("\n")).missing).toEqual([{ name: "Helvetica", uses: [{ kind: "layer", id: "title", name: "title" }] }]);
  });

  it("says what changes and which letters are lacking before it asks, and writes only after yes", async () => {
    const file = designFile(true);
    const no = terminal("no");
    expect(await runFontsReplace([file, "--replace", "Helvetica=Amiri"], no, bundled)).toBe(false);
    expect(no.lines.join("\n")).toContain("1 layer of the pages is drawn with another font");
    expect(no.lines.join("\n")).toContain("Stays: held keeps Helvetica: the layer is locked.");
    expect(no.lines.join("\n")).toMatch(/Amiri lacks: .*漢.*Empty boxes, as no bundled font has them: 漢\./);
    expect(fontOf(file, "title")).toBe("Helvetica");

    // A locked layer stays, so the answer is that not everything was replaced.
    expect(await runFontsReplace([file, "--replace", "Helvetica=Amiri"], terminal("yes"), bundled)).toBe(false);
    expect(fontOf(file, "title")).toBe("amiri-regular-1.001");
    expect(fontOf(file, "held")).toBe("Helvetica");
    expect(saved(file).manifest.revision).toBe(2);
  });

  it("does not write without a person or --yes", async () => {
    const file = designFile();
    await expect(runFontsReplace([file, "--replace", "Helvetica=Inter"], terminal(null), bundled)).rejects.toThrow(/NOT_INTERACTIVE/);
    expect(fontOf(file, "title")).toBe("Helvetica");
    expect(await runFontsReplace([file, "--replace", "Helvetica=Inter", "--yes"], terminal(null), bundled)).toBe(true);
    expect(fontOf(file, "title")).toBe("inter-regular-4.0");
  });
});

describe("mcp serve: missing fonts", () => {
  it("lists them and proposes a replacement that a person has to approve", async () => {
    const file = designFile();
    const { server, store, approvals } = await buildMcpServeServer(file);
    const call = async (name: string, args: Record<string, unknown> = {}) =>
      JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })))!);
    const found = JSON.parse((await call("missing_fonts")).result.content[0].text);
    expect(found.missing[0].name).toBe("Helvetica");
    const proposal = JSON.parse((await call("replace_fonts", { replacements: [{ from: "Helvetica", family: "Inter" }] })).result.content[0].text);
    expect(proposal.changed_layers).toBe(1);
    expect((await call("apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" })).error.message).toMatch(/APPROVAL_REQUIRED/);
    const approval = approvals.createApproval(1, proposal.operations_digest);
    expect((await call("apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1", approval_id: approval.id })).error).toBeUndefined();
    expect(store.getRevision()).toBe(2);
    expect(fontOf(file, "title")).toBe("inter-regular-4.0");
  });
});
