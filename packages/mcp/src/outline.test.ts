import { describe, expect, it } from "vitest";
import type { Document } from "@layouthero/core";
import { buildOutlineTool, type OutlineEngine } from "./outline";
import type { McpSession, McpTool } from "./types";
import { WITHHELD_REFUSAL } from "./withhold";

const session: McpSession = {
  id: "s1",
  transport: "stdio",
  actorId: "agent",
  actorKind: "mcp_tool",
  connectedAt: "2026-01-01",
  lastActivityAt: "2026-01-01",
};

const propose: McpTool = {
  name: "propose",
  version: "1.0.0",
  description: "test",
  inputSchema: {},
  requiredScope: "write",
  handler: async (args) => ({ ok: true, proposal_id: "p1", args }),
};

const layer = (id: string, over: Record<string, unknown> = {}) => ({ id: { value: id }, name: id, kind: "rect", parent_id: null, children: [], visible: true, overrides: {}, ...over });
const page = (...nodes: unknown[]) => ({ manifest: { pages: [{ nodes }] }, components: [], tokens: [] }) as unknown as Document;

describe("outline tool", () => {
  it("proposes the engine's plan and reports what goes", async () => {
    const engine: OutlineEngine = {
      outlineStroke: () => ({
        ok: true,
        operations: [{ kind: "UpdateNode", id: { value: "n1" }, patch: { surface: { curves: [] } } }],
        losses: [{ kind: "stroke", name: "Line", what: "s1" }],
      }),
      flatten: () => ({ ok: false, code: "text-layer", error: "text layers can't be flattened" }),
    };
    const tool = buildOutlineTool(() => page(layer("n1")), propose, engine);
    const result = (await tool.handler({ action: "stroke", layer_id: "n1" }, session)) as Record<string, unknown>;
    expect(result.losses).toEqual([{ kind: "stroke", name: "Line", what: "s1" }]);
    await expect(tool.handler({ action: "flatten", layer_ids: ["n1"] }, session)).rejects.toThrow("text layers");
    await expect(tool.handler({ action: "flatten", layer_ids: "n1" }, session)).rejects.toThrow('action is "stroke" with layer_id, or "flatten"');
  });

  it("touches no withheld layer and names none", async () => {
    const asked: string[][] = [];
    const engine: OutlineEngine = {
      outlineStroke: (_document, id) => {
        asked.push([id]);
        return { ok: true, operations: [], losses: [{ kind: "prototype-link", name: "Quokka plan", what: "opens the path" }] };
      },
      flatten: (_document, ids) => {
        asked.push(ids);
        return { ok: true, operations: [], losses: [] };
      },
    };
    const document = page(
      layer("open"),
      layer("secret", { name: "Quokka plan", semantic_role: "private" }),
      layer("hidden", { visible: false }),
      layer("group", { children: [{ value: "inner" }] }),
      layer("inner", { parent_id: { value: "group" }, name: "Numbat note", semantic_role: "confidential" }),
    );
    const tool = buildOutlineTool(() => document, propose, engine);
    for (const id of ["secret", "hidden", "inner", "nowhere"]) {
      await expect(tool.handler({ action: "stroke", layer_id: id }, session)).rejects.toThrow(`there is no layer ${id}`);
      await expect(tool.handler({ action: "flatten", layer_ids: ["open", id] }, session)).rejects.toThrow(`there is no layer ${id}`);
    }
    await expect(tool.handler({ action: "flatten", layer_ids: ["open", "group"] }, session)).rejects.toThrow(WITHHELD_REFUSAL);
    expect(asked).toEqual([]);

    const result = await tool.handler({ action: "stroke", layer_id: "open" }, session);
    expect(asked).toEqual([["open"]]);
    expect(JSON.stringify(result)).not.toContain("Quokka");
    expect(result).toMatchObject({ losses: [{ kind: "prototype-link", name: "a layer that is withheld from you" }] });

    const all = buildOutlineTool(() => document, propose, engine, { includeHidden: true });
    await expect(all.handler({ action: "stroke", layer_id: "hidden" }, session)).resolves.toMatchObject({ ok: true });
  });
});

  it("does not name a private layer in what goes, even when the engine does", async () => {
    const engine: OutlineEngine = {
      outlineStroke: () => ({ ok: true, operations: [], losses: [] }),
      flatten: () => ({
        ok: true,
        operations: [],
        losses: [
          { kind: "layer", name: "Secret bit", what: "priv" },
          { kind: "layer", name: "Open", what: "open" },
        ],
      }),
    };
    const document = page(
      layer("open", { name: "Open" }),
      layer("priv", { name: "Secret bit", semantic_role: "private" }),
    );
    const tool = buildOutlineTool(() => document, propose, engine);
    await expect(tool.handler({ action: "flatten", layer_ids: ["open", "priv"] }, session)).rejects.toThrow("there is no layer priv");
    const leaked = (await tool.handler({ action: "stroke", layer_id: "open" }, session)) as { losses?: unknown };
    // A flatten the agent is allowed to ask cannot name the private layer either:
    const openEngine: OutlineEngine = {
      outlineStroke: () => ({ ok: true, operations: [], losses: [] }),
      flatten: () => ({
        ok: true,
        operations: [],
        losses: [{ kind: "layer", name: "Secret bit", what: "priv" }],
      }),
    };
    const openDoc = page(layer("open", { name: "Open" }), layer("priv", { name: "Secret bit", semantic_role: "private" }));
    const openTool = buildOutlineTool(() => openDoc, propose, openEngine);
    // Asking to flatten only the open layer still must not echo a private name the engine listed.
    const result = (await openTool.handler({ action: "flatten", layer_ids: ["open"] }, session)) as Record<string, unknown>;
    expect(JSON.stringify(result)).not.toContain("Secret");
    expect(JSON.stringify(result)).not.toContain("priv");
    expect(leaked).toBeDefined();
  });

  it("tries to get around the withhold guard", async () => {
    const asked: string[][] = [];
    const engine: OutlineEngine = {
      outlineStroke: (_document, id) => {
        asked.push([id]);
        return {
          ok: true,
          operations: [{ kind: "UpdateNode", id: { value: "open" }, patch: { name: "Secret bit" } }],
          losses: [
            { kind: "layer", name: "Secret", what: "priv" },
            { kind: "layer", name: "xxSecret bitxx", what: "the priv layer" },
          ],
        };
      },
      flatten: (_document, ids) => {
        asked.push(ids);
        return { ok: true, operations: [], losses: [{ kind: "layer", name: "Secret bit", what: "priv-child" }] };
      },
    };
    const document = page(
      layer("open", { name: "Open" }),
      layer("priv", { name: "Secret bit", semantic_role: "private" }),
      layer("group", { name: "Holder", children: [{ value: "priv-child" }] }),
      layer("priv-child", { parent_id: { value: "group" }, name: "Inner secret", semantic_role: "private" }),
    );
    const tool = buildOutlineTool(() => document, propose, engine);
    await expect(tool.handler({ action: "flatten", layer_ids: ["group"] }, session)).rejects.toThrow(WITHHELD_REFUSAL);
    await expect(tool.handler({ action: "flatten", layer_ids: ["open", "group"] }, session)).rejects.toThrow(WITHHELD_REFUSAL);
    expect(asked).toEqual([]);
    await expect(tool.handler({ action: "stroke", layer_id: "open" }, session)).rejects.toThrow(WITHHELD_REFUSAL);
    const quiet: OutlineEngine = {
      outlineStroke: () => ({
        ok: true,
        operations: [],
        losses: [
          { kind: "layer", name: "Secret", what: "priv" },
          { kind: "layer", name: "xxSecret bitxx", what: "the priv layer" },
        ],
      }),
      flatten: () => ({ ok: true, operations: [], losses: [] }),
    };
    const quietTool = buildOutlineTool(() => document, propose, quiet);
    const result = (await quietTool.handler({ action: "stroke", layer_id: "open" }, session)) as Record<string, unknown>;
    const dumped = JSON.stringify(result);
    expect(dumped).not.toContain("Secret bit");
    expect(dumped).not.toContain("priv");
    expect(dumped).not.toContain("Inner secret");
  });
