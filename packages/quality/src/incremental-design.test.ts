// The VALUE_NOT_LINKED finding names every place of one value, so like MISSING_FONT it is one finding for the
// whole document: an incremental audit must recompute it whole after every edit, never reuse a stale copy
// beside a fresh one.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Operation } from "@layouthero/core";
import { BLUE, RED, apply, colorDocument, layer } from "../../core/src/colorChange.fixture";

const GREY = { r: 128, g: 128, b: 128, a: 255 };
import {
  auditDocument,
  createIncrementalAuditState,
  updateIncrementalAudit,
  type IncrementalAuditState,
  type QualityIssue,
} from "./index";

const id = parseId;
const solid = (color: typeof RED) => ({ kind: "solid" as const, ...color });

/** The finding as the task compares it: rule, ids, message and design, with the places in a fixed order. */
const shape = (issue: QualityIssue) => ({
  ruleId: issue.ruleId,
  ...(issue.nodeId ? { nodeId: issue.nodeId.value } : {}),
  ...(issue.nodeIds ? { nodeIds: issue.nodeIds.map((node) => node.value).sort() } : {}),
  ...(issue.tokenId ? { tokenId: issue.tokenId.value } : {}),
  message: issue.message,
  ...(issue.design
    ? {
        design: {
          ...issue.design,
          places: [...issue.design.places].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
        },
      }
    : {}),
});
const all = (issues: QualityIssue[]) => issues.map(shape).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

function start(): Document {
  return apply(
    colorDocument(),
    {
      kind: "CreateToken",
      token: { id: id("t-space"), name: "Space", kind: { kind: "spacing" }, value: 16, alias: null },
    },
    {
      kind: "CreateToken",
      token: { id: id("t-round"), name: "Round", kind: { kind: "radius" }, value: 8, alias: null },
    },
    {
      kind: "CreateNode",
      page_id: id("page-1"),
      node: layer("gaprow", {
        kind: "frame",
        layout: {
          kind: "row",
          gap: 16,
          padding: { top: 16, right: 16, bottom: 16, left: 16 },
          align: "start",
        },
      }),
    },
    {
      kind: "CreateNode",
      page_id: id("page-1"),
      node: layer("rounded", { surface: { corners: { radii: [8, 8, 8, 8], smooth: 0, proportion_lock: false } } } as never),
    },
  );
}

describe("incremental audit of VALUE_NOT_LINKED", () => {
  it("matches a full audit after every edit in a series", () => {
    let document = start();
    let state: IncrementalAuditState = createIncrementalAuditState(document);
    const edits: Operation[] = [
      // Recolor one layer to another color, then to a variable's color.
      { kind: "UpdateNode", id: id("plain"), patch: { paint: solid(BLUE) } },
      { kind: "UpdateNode", id: id("plain"), patch: { paint: solid(GREY) } },
      // Rename a layer.
      { kind: "UpdateNode", id: id("plain"), patch: { name: "main-plain" } },
      // Delete a layer.
      { kind: "DeleteNode", id: id("plain") },
      // Add a layer on another page.
      { kind: "CreateNode", page_id: id("page-2"), node: layer("second", { paint: solid(RED) }) },
      // Change a variable's value.
      { kind: "UpdateToken", id: id("t-brand"), patch: { value: BLUE } },
      // Create a variable.
      {
        kind: "CreateToken",
        token: { id: id("t-accent"), name: "Accent", kind: { kind: "color" }, value: RED, alias: null },
      },
      // Change a component's layer.
      {
        kind: "UpdateComponent",
        id: id("Badge"),
        patch: { node_patches: [{ id: id("tpl-Badge-badge"), patch: { paint: solid(BLUE) } }] },
      },
    ];
    for (const [index, operation] of edits.entries()) {
      document = apply(document, operation);
      const updated = updateIncrementalAudit(state, document);
      if (!updated.ok) throw new Error(`edit ${index} (${operation.kind}) was stale`);
      state = updated.state;
      expect(all(updated.report.issues), `after edit ${index} (${operation.kind})`).toEqual(all(auditDocument(document).issues));
    }
  });
});
