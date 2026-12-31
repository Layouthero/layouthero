import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import { buildInspectTool } from "./server";
import type { McpSession } from "./types";
import gifCases from "../../core/src/__fixtures__/gif-cases.json";

const A = "a".repeat(64);
const session: McpSession = { id: "test", transport: "stdio", actorId: "test", actorKind: "mcp_tool", connectedAt: "", lastActivityAt: "" };

function decodeBase64(encoded: string): Uint8Array {
  const value = (c: string): number => {
    if (c >= "A" && c <= "Z") return c.charCodeAt(0) - 65;
    if (c >= "a" && c <= "z") return c.charCodeAt(0) - 71;
    if (c >= "0" && c <= "9") return c.charCodeAt(0) + 4;
    return c === "+" ? 62 : 63;
  };
  const out: number[] = [];
  let rest = 0;
  let bits = 0;
  for (const c of encoded) {
    if (c === "=") break;
    rest = (rest << 6) | value(c);
    bits += 6;
    if (bits >= 8) { bits -= 8; out.push((rest >> bits) & 255); }
  }
  return Uint8Array.from(out);
}

const gifBytes = (): Uint8Array =>
  decodeBase64((gifCases as { name: string; bytes: string }[]).find((c) => c.name === "two-frames")!.bytes);

function document(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-25T00:00:00Z",
      updated_at: "2026-12-25T00:00:00Z",
      pages: [{
        id: parseId("page-1"),
        name: "Page 1",
        nodes: [{
          id: parseId("pic"), kind: "image", name: "pic", parent_id: null, children: [],
          visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          layout: { kind: "none" }, size_mode: ["fixed", "fixed"] as const, min: [0, 0], max: [1000, 1000],
          paint: { kind: "none" }, asset_ref: A, component_ref: null, overrides: {}, semantic_role: null,
        }],
        ordered_root_ids: [parseId("pic")],
      }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
    animated_pictures: [A],
  };
}

describe("inspect and moving pictures", () => {
  it("says a listed picture moves, with its frames and time", async () => {
    const store = new DocumentStore({ document: document() });
    const tool = buildInspectTool(store, { assets: { [A]: gifBytes() } });
    const result = await tool.handler({}, session);
    const pages = (result as { pages: { nodes: Record<string, unknown>[] }[] }).pages;
    expect(pages[0]?.nodes[0]?.animated).toEqual({ frames: 2, duration_ms: 200, loop_count: 0 });
  });

  it("says only that it moves when the bytes are not at hand", async () => {
    const store = new DocumentStore({ document: document() });
    const tool = buildInspectTool(store);
    const result = await tool.handler({}, session);
    const pages = (result as { pages: { nodes: Record<string, unknown>[] }[] }).pages;
    expect(pages[0]?.nodes[0]).toMatchObject({ animated: true, asset_ref: A });
  });
});
