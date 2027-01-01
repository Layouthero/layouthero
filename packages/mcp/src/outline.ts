// The `outline` tool: turn a stroke into a filled path, or flatten layers
// into one path. The engine computes the geometry; this only proposes the
// resulting operations, which wait for approval like any other change.

import type { Document, WithheldOptions } from "@layouthero/core";
import type { McpSession, McpTool } from "./types";
import { withholding, WITHHELD_REFUSAL } from "./withhold";

/** The engine's plan for one outline or flatten. */
export interface OutlinePlanResult {
  ok: boolean;
  operations?: unknown[];
  losses?: { kind: string; name: string; what: string }[];
  code?: string;
  error?: string;
}

/** The engine half of the tool: a host with the outline exports. */
export interface OutlineEngine {
  outlineStroke(document: unknown, nodeId: string): OutlinePlanResult;
  flatten(document: unknown, layerIds: string[]): OutlinePlanResult;
}

const LOSS_WORDS: Record<string, string> = {
  stroke: "stroke",
  layer: "layer",
  fill: "fill",
  token: "token binding",
  override: "override",
  variant: "variant value",
  "prototype-link": "prototype link",
};

function lossList(losses: OutlinePlanResult["losses"]): string {
  if (!losses?.length) return "";
  return ` What goes: ${losses.map((loss) => `${LOSS_WORDS[loss.kind] ?? loss.kind} on “${loss.name}” (${loss.what})`).join("; ")}.`;
}

export function buildOutlineTool(
  document: () => Document,
  propose: McpTool,
  engine: OutlineEngine,
  options: WithheldOptions = {},
): McpTool {
  return {
    name: "outline",
    version: "1.0.0",
    description:
      'Turn a stroke into a filled path, or flatten layers into one. action "stroke" (layer_id) outlines the first visible stroke: a layer without a fill becomes the outline; a filled layer keeps its fill and the outline goes above it. ' +
      'action "flatten" (layer_ids, at least one) merges sibling layers into the first one, in its frame. ' +
      "Both return a proposal: nothing changes until it is applied, and the answer lists what goes.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["stroke", "flatten"] },
        layer_id: { type: "string" },
        layer_ids: { type: "array" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    requiredScope: "preview",
    handler: async (args: Record<string, unknown>, session: McpSession) => {
      const ids = args.action === "stroke" ? [args.layer_id] : args.action === "flatten" ? args.layer_ids : null;
      if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id): id is string => typeof id === "string")) {
        throw new Error('action is "stroke" with layer_id, or "flatten" with layer_ids');
      }
      // The engine works on the whole document, so what it may touch is settled here: a withheld layer is answered as
      // one that does not exist, and none goes along inside a layer that is flattened.
      const source = document();
      const withheld = withholding(source, options);
      const layers = new Map([...source.manifest.pages, ...source.components].flatMap((owner) => owner.nodes.map((node) => [node.id.value, node])));
      const missing = ids.find((id) => !layers.has(id) || withheld.has(id));
      if (missing !== undefined) throw new Error(`there is no layer ${missing}`);
      if (args.action === "flatten") {
        const inside = [...ids];
        const read = new Set<string>();
        while (inside.length > 0) {
          const id = inside.pop()!;
          if (read.has(id)) continue;
          read.add(id);
          if (withheld.has(id)) throw new Error(WITHHELD_REFUSAL);
          for (const child of layers.get(id)?.children ?? []) inside.push(child.value);
        }
      }
      const plan = args.action === "stroke" ? engine.outlineStroke(source, ids[0]!) : engine.flatten(source, ids);
      if (!plan.ok) throw new Error(withheld.refusal(plan.error ?? `outline refused: ${plan.code ?? "unknown"}`));
      const hiddenNames = [...source.manifest.pages, ...source.components]
        .flatMap((owner) => owner.nodes)
        .filter((node) => withheld.has(node.id.value))
        .map((node) => node.name)
        .filter((name) => name.length > 1);
      const leaks = (value: string) => withheld.mentions(value) || hiddenNames.some((name) => value.includes(name));
      if (leaks(JSON.stringify(plan.operations ?? []))) throw new Error(WITHHELD_REFUSAL);
      const losses = (plan.losses ?? []).map((loss) => ({
        ...loss,
        name: leaks(loss.name) ? "a layer that is withheld from you" : loss.name,
        what: leaks(loss.what) ? "withheld" : loss.what,
      }));
      const brief =
        args.action === "stroke"
          ? `Outline the stroke of ${ids[0]}`
          : `Flatten ${ids.length} layers`;
      const proposal = await propose.handler(
        { operations: plan.operations ?? [], brief: brief + lossList(losses) },
        session,
      );
      return { ...(proposal as Record<string, unknown>), losses };
    },
  };
}
