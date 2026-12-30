// AI09 on the real send path: only the decisions in force go with a request, a replaced or deleted one never.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FORMAT_VERSION, addDecision, createEmptyBrief, parseId, supersedeDecision, type Document, type Node } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { AiDecisions, AiSentDecisions } from "./AiDecisions.tsx";
import { AiAssistDock } from "./AiAssistDock.tsx";
import { approveDecision, decisionsFor } from "./aiDecisions.ts";
import { AI_MEMORY_KEY, readAiMemory } from "./aiMemory.ts";
import { runAiProposal } from "./aiPipeline.ts";
import { saveAiProfile } from "./aiProfiles.ts";
import { startOpenAiStub, type OpenAiStub } from "../test/openaiStubServer.ts";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: `name-${id}`, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const doc = (projectId = "proj"): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId(projectId), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 3,
    pages: [{ id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("frame-1"), parseId("frame-2")], nodes: [node("frame-1"), node("frame-2")] }],
  },
  tokens: [],
  components: [],
});
const source = { rationale: "", source: "test" };
const brief = supersedeDecision(addDecision(createEmptyBrief("b"), { ...source, id: "dec-old", decision: "Marka jest zielona" }), "dec-old", { ...source, id: "dec-brief", decision: "Marka jest czerwona" });

let stub: OpenAiStub;
beforeEach(async () => {
  window.localStorage.clear();
  stub = await startOpenAiStub();
  saveAiProfile(stub.profile);
});
afterEach(async () => {
  cleanup();
  await stub.close();
  window.localStorage.clear();
});
const run = (selectionIds: string[] = [], document = doc()) => runAiProposal({ profile: stub.profile, brief: "Popraw nagłówek", document, selectionIds, engine: new ProposalEngine() });
const lastPrompt = () => stub.requests.at(-1)!.body!.messages.at(-1)!.content;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const mount = () =>
  render(
    <MemoryRouter>
      <AiAssistDock document={doc()} selection={["frame-1"]} canEdit onClose={() => {}} loadRenderer={async () => { throw new Error("none"); }}
        loadBrief={async () => ({ ok: true, value: { brief } }) as never} />
    </MemoryRouter>,
  );

describe("project decisions", () => {
  it("after the brand colour is replaced the next request has only the new one; a deleted one goes nowhere", async () => {
    mount();
    const type = (value: string) => fireEvent.change(screen.getByLabelText("Decyzja"), { target: { value } });
    type("Kolor marki to #0055AA");
    fireEvent.click(button("Zatwierdź decyzję"));
    await run();
    expect(lastPrompt()).toContain("Kolor marki to #0055AA");

    fireEvent.click(button("Zastąp decyzję: Kolor marki to #0055AA"));
    type("Kolor marki to #AA0055");
    fireEvent.click(button("Zatwierdź zastąpienie"));
    const second = await run();
    expect(lastPrompt()).toContain("#AA0055");
    expect(lastPrompt()).not.toContain("#0055AA");
    const [current] = readAiMemory().decisions;
    expect(readAiMemory().runs.find((entry) => entry.journal.run_id === second.taskId)!.decisionIds).toEqual([current!.id]);

    fireEvent.click(button("Usuń decyzję: Kolor marki to #AA0055"));
    await run();
    expect(lastPrompt()).not.toContain("Current decisions");
    expect(window.localStorage.getItem(AI_MEMORY_KEY)).not.toMatch(/AA0055|0055AA/);
  });

  it("the dock cites the decision the proposal was asked to respect", async () => {
    approveDecision({ document: doc(), text: "Kolor marki to #AA0055" });
    mount();
    fireEvent.change(screen.getByLabelText("Polecenie dla asystenta"), { target: { value: "x" } });
    fireEvent.click(button("Uruchom asystenta"));
    await waitFor(() => expect(stub.requests.some((entry) => entry.method === "POST")).toBe(true));
    expect(lastPrompt()).toContain("#AA0055");
    expect(screen.getByTestId("ai-dock-outbound").textContent).toContain("Twoje decyzje");
  });

  it("takes over only decisions that are accepted in the brief", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Użyj w AI: Marka jest czerwona" }));
    expect(screen.queryByText("Marka jest zielona")).toBeNull();
    expect(decisionsFor(doc(), new Set())).toEqual([{ id: "dec-brief", text: "Marka jest czerwona", nodeIds: [] }]);
    expect(within(screen.getByTestId("ai-decisions")).queryByRole("button", { name: /^Użyj w AI/ })).toBeNull();
  });

  it("a decision for one layer goes only with that layer, and another project has none", async () => {
    approveDecision({ document: doc(), text: "Tylko druga ramka", nodeIds: ["frame-2"] });
    await run(["frame-1"]);
    expect(lastPrompt()).not.toContain("Tylko druga ramka");
    await run(["frame-2"]);
    expect(lastPrompt()).toContain("Tylko druga ramka (only layers: frame-2)");
    await run([], doc("other"));
    expect(lastPrompt()).not.toContain("Tylko druga ramka");
  });

  it("shows a deleted layer and the sent decision in ordinary words", async () => {
    const document = doc();
    const result = approveDecision({ document, text: "Zachowaj kontrast", nodeIds: ["frame-2"] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const sent = await run(["frame-2"], document);
    const page = document.manifest.pages[0]!;
    page.nodes.pop();
    page.ordered_root_ids.pop();
    render(<><AiDecisions document={document} selection={[]} brief={null} /><AiSentDecisions taskId={sent.taskId} /></>);
    expect(screen.getByTestId("ai-decisions")).toHaveTextContent("usunięta warstwa");
    expect(screen.getByTestId("ai-decisions")).not.toHaveTextContent(/frame-2|dec-/);
    const cited = screen.getByTestId("ai-sent-decisions");
    expect(cited).toHaveTextContent("Zachowaj kontrast");
    expect(cited).not.toHaveTextContent(result.decision.id);
  });

  it("refuses a decision that looks like a key", () => {
    expect(approveDecision({ document: doc(), text: "Klucz sk-FAKEfakeFAKEfake1234567890abcd" })).toEqual({ ok: false, reason: "secret" });
    expect(window.localStorage.getItem(AI_MEMORY_KEY)).toBeNull();
  });
});
