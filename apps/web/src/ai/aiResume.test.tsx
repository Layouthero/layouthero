// AI05 on the real send path with a stub server on 127.0.0.1: a "reload" is a page that stops writing and a
// new mount that reads what was stored.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { AiAssistDock } from "./AiAssistDock.tsx";
import { getAiBudget } from "./aiBudget.ts";
import { AI_MEMORY_KEY, deleteAiRun, readAiMemory } from "./aiMemory.ts";
import { resumeAiRun, runAiProposal } from "./aiPipeline.ts";
import { removeAiProfile, saveAiProfile } from "./aiProfiles.ts";
import { greenFrameOperations } from "./aiTest.fixture.ts";
import { startStub, type Stub } from "../test/aiStubServer.ts";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: `name-${id}`, parent_id: null, children: [], visible: true,
  locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null,
  component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const doc = (project = "proj"): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId(`doc-${project}`), project_id: parseId(project), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("frame-1"), parseId("frame-secret")],
      nodes: [node("frame-1"), node("frame-secret", { semantic_role: "private" })],
    }],
  },
  tokens: [],
  components: [],
});

let stub: Stub;
const proposes = () => stub.requests.filter((entry) => entry.url === "/v1/propose").length;
/** What a reload does to the running page: it may not write any more, and its requests end. */
const leavePage = () => act(() => void window.dispatchEvent(new Event("pagehide")));
const newPage = () => act(() => void window.dispatchEvent(new Event("pageshow")));
const mountDock = (document = doc()) =>
  render(
    <MemoryRouter>
      <AiAssistDock document={document} selection={["frame-1", "frame-secret"]} canEdit onClose={() => {}} loadRenderer={async () => { throw new Error("none"); }} />
    </MemoryRouter>,
  );
const start = () => {
  fireEvent.change(screen.getByLabelText("Polecenie dla asystenta"), { target: { value: "Zielona ramka" } });
  fireEvent.click(screen.getByRole("button", { name: "Uruchom asystenta" }));
};

async function open(options: Parameters<typeof startStub>[0]) {
  stub = await startStub(options);
  saveAiProfile(stub.profile);
}
beforeEach(() => window.localStorage.clear());
afterEach(async () => {
  cleanup();
  newPage();
  await stub.close();
  window.localStorage.clear();
});

describe("a run interrupted by a reload", () => {
  it("sent, no answer seen: says it is unknown, sends only after the person agrees, and counts both attempts", async () => {
    let delayMs = 60_000;
    await open({ delayMs: () => delayMs, propose: () => ({ proposal_id: "p", summary: "ok", operations: greenFrameOperations(doc(), "frame-1"), usage: { input_tokens: 10, output_tokens: 5 } }) });
    const first = mountDock();
    start();
    await waitFor(() => expect(proposes()).toBe(1));
    leavePage();
    first.unmount();
    await waitFor(() => expect(stub.aborted()).toBe(true));
    expect(readAiMemory().runs[0]).toMatchObject({ outcome: null, journal: { last_confirmed_stage: "requested", provider_state: "unknown" } });

    newPage();
    delayMs = 0;
    mountDock();
    const row = await screen.findByTestId("ai-unfinished-run");
    expect(row.dataset.stage).toBe("unknown");
    expect(row.textContent).toMatch(/Nie wiadomo, czy dostawca otrzymał żądanie/);
    // The unseen request is counted once, as an estimate, and nothing was sent by looking.
    const estimate = readAiMemory().runs[0]!.inputEstimate;
    await waitFor(() => expect(getAiBudget().estimated).toBe(estimate));
    expect(proposes()).toBe(1);
    fireEvent.click(within(row).getByRole("button", { name: /Wyślij ponownie/ }));
    await screen.findByTestId("ai-dock-proposal");
    expect(proposes()).toBe(2);
    expect(getAiBudget()).toMatchObject({ estimated: estimate, reported: 15 });
    const [run, ...others] = readAiMemory().runs;
    expect(others).toEqual([]);
    expect(run!.journal.usage).toMatchObject([
      { attempt: 1, ok: false, error_code: "PROVIDER_STATE_UNKNOWN" },
      { attempt: 2, ok: true, usage: { input_tokens: 10, output_tokens: 5 } },
    ]);
    expect(run!.journal.usage[0]).not.toHaveProperty("usage");
  });

  it("an unknown request is not sent again by the pipeline without that agreement", async () => {
    await open({ delayMs: 60_000 });
    const pending = runAiProposal({ profile: stub.profile, brief: "x", document: doc(), selectionIds: [], engine: new ProposalEngine() });
    await waitFor(() => expect(proposes()).toBe(1));
    leavePage();
    removeAiProfile(stub.profile.id);
    const { taskId } = await pending;
    newPage();
    const again = await runAiProposal({ profile: stub.profile, brief: "x", document: doc(), selectionIds: [], engine: new ProposalEngine(), taskId });
    expect(again).toMatchObject({ ok: false, taskId, failure: { kind: "provider_state_unknown" } });
    expect(proposes()).toBe(1);
  });

  it("answered: the saved answer opens without a request or a charge, and a decision ends the run", async () => {
    await open({ propose: () => ({ proposal_id: "p", summary: "Zielono", operations: greenFrameOperations(doc(), "frame-1"), usage: { input_tokens: 10, output_tokens: 5 } }) });
    const first = mountDock();
    start();
    await screen.findByTestId("ai-dock-proposal");
    first.unmount();
    // The page died between the answer and its validation.
    const memory = JSON.parse(window.localStorage.getItem(AI_MEMORY_KEY)!) as { runs: { journal: { stage: string; last_confirmed_stage: string } }[] };
    memory.runs[0]!.journal.stage = "response_received";
    memory.runs[0]!.journal.last_confirmed_stage = "requested";
    window.localStorage.setItem(AI_MEMORY_KEY, JSON.stringify(memory));

    // The profile is gone too: a saved answer needs no provider.
    removeAiProfile(stub.profile.id);
    mountDock();
    const row = await screen.findByTestId("ai-unfinished-run");
    expect(row.dataset.stage).toBe("answered");
    fireEvent.click(within(row).getByRole("button", { name: "Otwórz zapisaną odpowiedź" }));
    expect((await screen.findByTestId("ai-dock-proposal")).textContent).toContain("Zielono");
    expect(proposes()).toBe(1);
    expect(getAiBudget()).toMatchObject({ reported: 15, estimated: 0 });
    expect(readAiMemory().runs[0]!.journal).toMatchObject({ stage: "proposal_created", usage: [{ attempt: 1 }] });
    fireEvent.click(screen.getByRole("button", { name: "Odrzuć propozycję" }));
    expect(screen.queryByTestId("ai-unfinished")).toBeNull();
    expect(readAiMemory().runs[0]).toMatchObject({ outcome: "decided" });
    expect(readAiMemory().runs[0]!.journal).not.toHaveProperty("response");
  });

  it("a saved answer that is no longer valid is refused and not offered again", async () => {
    await open({ propose: () => ({ proposal_id: "p", summary: "", operations: greenFrameOperations(doc(), "frame-1") }) });
    const run = await runAiProposal({ profile: stub.profile, brief: "x", document: doc(), selectionIds: [], engine: new ProposalEngine() });
    const other = doc();
    other.manifest.pages[0]!.nodes = [];
    other.manifest.pages[0]!.ordered_root_ids = [];
    expect(await resumeAiRun({ taskId: run.taskId, document: other, engine: new ProposalEngine() })).toMatchObject({ ok: false });
    expect(await resumeAiRun({ taskId: run.taskId, document: doc(), engine: new ProposalEngine() })).toBeNull();
  });
});

describe("what the journal holds", () => {
  it("no key, no prompt, no private layer; a running run is not offered; a deleted run does not come back", async () => {
    await open({ delayMs: 300 });
    mountDock();
    start();
    await waitFor(() => expect(proposes()).toBe(1));
    expect(screen.queryByTestId("ai-unfinished")).toBeNull();
    const stored = window.localStorage.getItem(AI_MEMORY_KEY)!;
    expect(stored).toContain("Zielona ramka");
    for (const leak of ["frame-secret", "Answer only with a list", "name-frame-1"]) expect(stored, leak).not.toContain(leak);
    act(() => deleteAiRun(readAiMemory().runs[0]!.journal.run_id));
    await screen.findByTestId("ai-dock-error");
    expect(window.localStorage.getItem(AI_MEMORY_KEY)).toBeNull();
  });

  it("shows only the runs of the open project, and damaged storage breaks nothing", async () => {
    await open({ propose: () => ({ proposal_id: "p", summary: "", operations: greenFrameOperations(doc(), "frame-1") }) });
    await runAiProposal({ profile: stub.profile, brief: "x", document: doc(), selectionIds: [], engine: new ProposalEngine() });
    const other = mountDock(doc("other"));
    await waitFor(() => expect(screen.getByTestId("ai-request-preview")).toBeTruthy());
    expect(screen.queryByTestId("ai-unfinished")).toBeNull();
    other.unmount();
    window.localStorage.setItem(AI_MEMORY_KEY, '{"runs":[{"journal":{}},7],"decisions":"x"}');
    expect(readAiMemory()).toEqual({ runs: [], decisions: [] });
  });
});
