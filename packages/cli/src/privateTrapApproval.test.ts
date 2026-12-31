// Propose, approve as a person, apply, inspect, undo, inspect, and reject over the trap project.
import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseId, type Document, type Operation } from "@layouthero/core";
import { MARKER, TRAP_WAYS, privateTrap, type TrapPlace } from "../../core/src/privateTrap.fixture";
import { ApprovalChannel, runApprovals, type ApprovalTerminal } from "./approvals";
import { buildMcpServeServer } from "./index";

const PLACES: readonly TrapPlace[] = ["private", "hidden", "inside a private frame"];
const CASES = Object.keys(TRAP_WAYS).flatMap((way) => PLACES.map((place) => [way, place] as const));

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

async function start(document: Document) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-trap-approval-"));
  folders.push(dir);
  const file = path.join(dir, "trap.json");
  const root = path.join(dir, "private");
  fs.writeFileSync(file, JSON.stringify(document));
  const served = await buildMcpServeServer(file, new ApprovalChannel(file, root));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const raw = await served.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
    return { raw: raw!, data: (() => { const r = JSON.parse(raw!); return r.error ? { error: r.error.message as string } : JSON.parse(r.result.content[0].text); })() };
  };
  const person = (action: string, proposalId?: string) => {
    const lines: string[] = [];
    const terminal: ApprovalTerminal = {
      interactive: true,
      print: (line) => void lines.push(line),
      ask: async (question) => /"(approve [0-9a-f]{6})"/.exec(question)![1]!,
    };
    return runApprovals({ action, proposalId, file }, terminal, root).then(() => lines.join("\n"));
  };
  return { served, call, person };
}

function checkNoLeak(step: string, raw: string, leaks: string[]) {
  const match = raw.match(MARKER);
  if (match) leaks.push(`${step}: …${raw.slice(Math.max(0, match.index! - 90), match.index! + 40)}`);
}

describe("approved changes over the trap project", () => {
  it.each(CASES)("tells nothing private through propose, approve, apply, inspect, undo, reject: %s, %s", async (way, place) => {
    const doc = privateTrap(way, place);
    const hasOpenInstance = doc.manifest.pages[0]!.nodes.some((n) => n.id.value === "open-instance");
    const { served, call, person } = await start(doc);
    const leaks: string[] = [];

    const changes: Array<[string, Operation[]]> = [
      ["rename board", [{ kind: "UpdateNode", id: parseId("board"), patch: { name: "Renamed" } }]],
      ["move box", [{ kind: "UpdateNode", id: parseId("box"), patch: { geometry: { x: 10, y: 20, width: 80, height: 40, rotation: 0 } } }]],
      ["change color", [{ kind: "SetStyle", id: parseId("box"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 } }]],
      ...(hasOpenInstance ? [["detach open-instance", [{ kind: "DetachInstance", instance_id: parseId("open-instance") }]] as [string, Operation[]]] : []),
      ["duplicate page", [{ kind: "DuplicatePage", id: parseId("page-1"), new_id: parseId("page-2"), name: "Page 2" }]],
    ];

    const appliedIds: string[] = [];
    for (const [label, operations] of changes) {
      const proposed = await call("propose", { operations, brief: label });
      checkNoLeak(`propose(${label})`, proposed.raw, leaks);
      expect(proposed.data.error, label).toBeUndefined();
      const id = proposed.data.proposal_id as string;

      await person("approve", id);

      const applied = await call("apply", { proposal_id: id, actor_id: "mcp-client" });
      checkNoLeak(`apply(${label})`, applied.raw, leaks);
      expect(applied.data.status, label).toBe("applied");
      appliedIds.push(id);

      const inspected = await call("inspect", {});
      checkNoLeak(`inspect-after-apply(${label})`, inspected.raw, leaks);
      const inspectedValues = await call("inspect", { values_of: ["title", "box", "open-instance"] });
      checkNoLeak(`inspect-values-after-apply(${label})`, inspectedValues.raw, leaks);
    }

    // DeletePage is not in schema 1 for agents: proposing it is refused without leaking anything private.
    const deleteProposed = await call("propose", { operations: [{ kind: "DeletePage", id: parseId("page-1") }] });
    checkNoLeak("propose(delete page)", deleteProposed.raw, leaks);
    expect(deleteProposed.data.error).toMatch(/UNKNOWN_COMMAND/);

    // Undo in reverse order (agent undo refusal + actual undo + inspect).
    for (let i = appliedIds.length - 1; i >= 0; i--) {
      const id = appliedIds[i]!;
      const undoCall = await call("undo", { proposal_id: id });
      checkNoLeak("undo-tool", undoCall.raw, leaks);
      const undone = i === appliedIds.length - 1
        ? served.engine.undoProposal(served.store, id)
        : served.store.undo();
      expect(undone.ok).toBe(true);
      const inspected = await call("inspect", {});
      checkNoLeak("inspect-after-undo", inspected.raw, leaks);
      const inspectedValues = await call("inspect", { values_of: ["title", "box", "open-instance"] });
      checkNoLeak("inspect-values-after-undo", inspectedValues.raw, leaks);
    }

    // Propose another change and reject (both by agent and by person).
    const other1 = await call("propose", { operations: [{ kind: "UpdateNode", id: parseId("board"), patch: { name: "Rejected 1" } }] });
    checkNoLeak("propose-for-agent-reject", other1.raw, leaks);
    const rejected1 = await call("reject", { proposal_id: other1.data.proposal_id });
    checkNoLeak("agent-reject", rejected1.raw, leaks);

    const other2 = await call("propose", { operations: [{ kind: "UpdateNode", id: parseId("board"), patch: { name: "Rejected 2" } }] });
    checkNoLeak("propose-for-person-reject", other2.raw, leaks);
    await person("reject", other2.data.proposal_id);
    const denied = await call("apply", { proposal_id: other2.data.proposal_id, actor_id: "mcp-client" });
    checkNoLeak("apply-after-person-reject", denied.raw, leaks);

    expect(leaks).toEqual([]);
  });

  it("still tells the words of a layer in sight through approve, apply, inspect, undo, reject", async () => {
    const { served, call, person } = await start(privateTrap("its own words", "in sight"));
    const proposed = await call("propose", { operations: [{ kind: "UpdateNode", id: parseId("board"), patch: { name: "Renamed" } }], brief: "rename" });
    expect(proposed.data.error).toBeUndefined();
    const id = proposed.data.proposal_id as string;
    await person("approve", id);
    const applied = await call("apply", { proposal_id: id, actor_id: "mcp-client" });
    expect(applied.data.status).toBe("applied");

    const afterApply = await call("inspect", {});
    expect(afterApply.raw).toContain("Zanzibar line");

    expect(served.engine.undoProposal(served.store, id).ok).toBe(true);
    const afterUndo = await call("inspect", {});
    expect(afterUndo.raw).toContain("Zanzibar line");
  });
});
