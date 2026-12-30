// AI20 on the real send path: clearing project A removes its decisions and runs, B keeps everything, and the
// report says what stays at the provider.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import * as projects from "../hooks/useProjects.ts";
import { AiMemoryCard } from "./AiProjectMemory.tsx";
import { approveDecision } from "./aiDecisions.ts";
import { AI_MEMORY_KEY, readAiMemory } from "./aiMemory.ts";
import { runAiProposal } from "./aiPipeline.ts";
import { saveAiProfile } from "./aiProfiles.ts";
import { startOpenAiStub, type OpenAiStub } from "../test/openaiStubServer.ts";

/** Both projects have the same document id, as a project and its copy do. */
const doc = (projectId: string): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId(projectId), title: projectId,
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("frame-1")],
      nodes: [{
        id: parseId("frame-1"), kind: "frame", name: "Hero", parent_id: null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
        min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
      }],
    }],
  },
  tokens: [],
  components: [],
});

let stub: OpenAiStub;
beforeEach(async () => {
  window.localStorage.clear();
  stub = await startOpenAiStub();
  saveAiProfile(stub.profile);
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await stub.close();
  window.localStorage.clear();
});
const run = (projectId: string) => runAiProposal({ profile: stub.profile, brief: `polecenie ${projectId}`, document: doc(projectId), selectionIds: [], engine: new ProposalEngine() });
const lastPrompt = () => stub.requests.at(-1)!.body!.messages.at(-1)!.content;
const ofProject = (id: string) => {
  const { runs, decisions } = readAiMemory();
  return JSON.stringify([runs.filter((entry) => entry.projectId === id), decisions.filter((entry) => entry.scope.project_id === id)]);
};
const card = (id: string) => within(screen.getAllByTestId("ai-project-memory").find((entry) => entry.dataset.project === id)!);

describe("clearing the AI memory of one project", () => {
  it("uses distinct names while projects load and after their records are missing", () => {
    for (const id of ["missing-project-alpha", "missing-project-beta"]) {
      approveDecision({ document: doc(id), text: "Zachowaj kontrast" });
    }
    const list = { summaries: [], trash: [], loading: true, listRead: false } as unknown as projects.ProjectsActions;
    const projectLookup = vi.spyOn(projects, "useProjects").mockReturnValue(list);
    const { container, rerender } = render(<AiMemoryCard />);
    expect(container).not.toHaveTextContent(/missing-project-/);
    expect(screen.getByText(/^Projekt 1 \(wczytywanie nazwy\)/)).toBeInTheDocument();
    projectLookup.mockReturnValue({ ...list, loading: false, listRead: true });
    rerender(<AiMemoryCard />);
    expect(screen.getByText(/^Usunięty projekt 1:/)).toBeInTheDocument();
    expect(screen.getByText(/^Usunięty projekt 2:/)).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/missing-project-/);
    fireEvent.click(card("missing-project-beta").getByRole("button", { name: /Wyczyść pamięć AI/ }));
    expect(screen.getByRole("dialog")).toHaveAccessibleName(/Usunięty projekt 2/);
  });

  it("empties A for the next request, leaves B unchanged and is honest about the provider", async () => {
    for (const id of ["proj-a", "proj-b"]) {
      approveDecision({ document: doc(id), text: `Decyzja ${id}` });
      await run(id);
    }
    const b = ofProject("proj-b");
    render(<AiMemoryCard />);
    fireEvent.click(card("proj-a").getByRole("button", { name: /Wyczyść pamięć AI/ }));
    expect(ofProject("proj-a")).toContain("Decyzja proj-a");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Wyczyść pamięć" }));

    const report = card("proj-a").getByTestId("ai-memory-report").textContent!;
    expect(report).toContain(new URL(stub.origin).host);
    expect(report).toMatch(/nie zostały usunięte.*nie może usunąć kopii.*Nie wysłano prośby.*nie może sprawdzić/);
    expect(window.localStorage.getItem(AI_MEMORY_KEY)).not.toMatch(/proj-a/);
    expect(ofProject("proj-b")).toBe(b);
    await act(async () => void (await run("proj-a")));
    expect(lastPrompt()).toContain("polecenie proj-a");
    expect(lastPrompt()).not.toContain("Decyzja");
    await act(async () => void (await run("proj-b")));
    expect(lastPrompt()).toContain("Decyzja proj-b");
  });

  it("cancelling changes nothing, and without a send no provider copy is claimed", async () => {
    approveDecision({ document: doc("proj-a"), text: "Decyzja proj-a" });
    render(<AiMemoryCard />);
    const before = window.localStorage.getItem(AI_MEMORY_KEY);
    const open = () => fireEvent.click(card("proj-a").getByRole("button", { name: /Wyczyść pamięć AI/ }));
    open();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Anuluj" }));
    expect(window.localStorage.getItem(AI_MEMORY_KEY)).toBe(before);
    open();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Wyczyść pamięć" }));
    expect(card("proj-a").getByTestId("ai-memory-report").textContent).toContain("niczego nie wysłało");
  });
});
