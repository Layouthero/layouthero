// 0.5.0: an agent turns the emoji or the Japanese font on after the server read the file, and draws the design.
// Reads the fetched fonts, so it is skipped without them and runs in the CI job that fetches them.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId } from "@layouthero/core";
import { ApprovalChannel, runApprovals } from "./approvals";
import { buildMcpServeServer } from "./index";
import { decodePng } from "./png";

vi.setConfig({ testTimeout: 60_000 });

const FETCHED = fs.existsSync(new URL("../../../apps/web/public/fonts/cjk-ja-400-dff723ba59d57d13.otf", import.meta.url));

const words = (name: string, characters: string, y: number) => ({
  id: parseId(name), kind: "text", name, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  text: { characters, font_size: 24, font_id: "inter-regular-4.0" },
});

let tmp: string;
beforeAll(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-picture-fonts-")); });
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe.skipIf(!FETCHED)("a picture for an agent after it turned fonts on", () => {
  it.each([
    ["color emoji", "😀", { emoji: true }],
    ["Japanese", "日本", { cjk: "ja" }],
  ] as const)("draws %s", async (name, characters, fonts) => {
    const file = path.join(tmp, `${name}.json`);
    const root = path.join(tmp, `${name}-approvals`);
    fs.writeFileSync(file, JSON.stringify({
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("project"), title: "T",
        created_at: "2026-12-29T00:00:00Z", updated_at: "2026-12-29T00:00:00Z", active_branch: null, revision: 1,
        pages: [{ id: parseId("home"), name: "Home", nodes: [words("title", characters, 0)], ordered_root_ids: [parseId("title")] }],
      },
      tokens: [], components: [],
    }));
    const { server } = await buildMcpServeServer(file, new ApprovalChannel(file, root));
    const call = async (tool: string, args: Record<string, unknown>) => {
      const answer = JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } })))!);
      if (answer.error) throw new Error(answer.error.message);
      return answer.result.content as { text: string; data: string }[];
    };
    const { proposal_id } = JSON.parse((await call("propose", { operations: [{ kind: "SetFallbackFonts", ...fonts }] }))[0]!.text) as { proposal_id: string };
    await runApprovals({ action: "approve", proposalId: proposal_id, file }, { interactive: true, print: () => {}, ask: async (question) => /"(approve [0-9a-f]{6})"/.exec(question)![1]! }, root);
    await call("apply", { proposal_id, actor_id: "agent" });
    const [image] = await call("export_picture", { layers: ["title"] });
    const { rgba } = decodePng(Buffer.from(image!.data, "base64"));
    expect(rgba.some((value, at) => at % 4 === 3 && value > 0)).toBe(true);
  });
});
