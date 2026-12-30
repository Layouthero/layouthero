// AI10 on the real send path (stub over HTTP): a command against the brief is stopped before it is sent, a
// result against it cannot be applied until the person chose, and the document changes only then.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FORMAT_VERSION, addRequirement, createEmptyBrief, createStarterBrief, parseId, type BriefDocument, type Document, type Node } from "@layouthero/core";
import { approveDecision } from "./aiDecisions.ts";
import { AiAssistDock } from "./AiAssistDock.tsx";
import { saveAiProfile } from "./aiProfiles.ts";
import { generateExploreDirections, narrowExploreDirection } from "./exploreDirections.ts";
import { startOpenAiStub, type OpenAiStub } from "../test/openaiStubServer.ts";

const node = (id: string, parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const doc = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{ id: parseId("page"), name: "P", ordered_root_ids: [parseId("home")], nodes: [node("home", null, { children: ["buy", "note"].map(parseId) }), node("buy", "home", { name: "Kup teraz", semantic_role: "button" }), node("note", "home")] }],
  },
  tokens: [],
  components: [],
});
const brief = addRequirement(createEmptyBrief("b"), { id: "req-buy", title: "Główny przycisk zakupu", priority: "must", acceptance: "Widoczny przycisk „Kup teraz”." });
const loader = (value: BriefDocument) => async () => ({ ok: true, value: { brief: value } }) as never;
const hide = (id: string) => ({ kind: "UpdateNode", id: { value: id }, patch: { visible: false } });

let stub: OpenAiStub;
beforeEach(async () => {
  window.localStorage.clear();
  stub = await startOpenAiStub({ content: () => JSON.stringify({ summary: "ok", operations: [hide("buy"), hide("note")] }) });
  saveAiProfile(stub.profile);
});
afterEach(async () => {
  cleanup();
  await stub.close();
  window.localStorage.clear();
});
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const prompts = () => stub.requests.filter((entry) => entry.method === "POST").map((entry) => entry.body!.messages.at(-1)!.content);
function mount(command: string, value: BriefDocument = brief) {
  const onCommand = vi.fn(() => ({ ok: true, value: { revision: 2 } }) as never);
  render(
    <MemoryRouter>
      <AiAssistDock document={doc()} selection={["home"]} canEdit onClose={() => {}} onCommand={onCommand} loadBrief={loader(value)} loadRenderer={async () => { throw new Error("none"); }} />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText("Polecenie dla asystenta"), { target: { value: command } });
  fireEvent.click(button("Uruchom asystenta"));
  return onCommand;
}

describe("the AI and the brief", () => {
  it("stops the command, names the requirement and sends the variant that keeps it", async () => {
    expect(approveDecision({ document: doc(), text: "Zachowaj ścieżkę zakupu", requirementIds: ["req-buy"] }).ok).toBe(true);
    mount("Usuń główny przycisk i powiększ nagłówek");
    const panel = await screen.findByTestId("ai-brief-request");
    expect(panel).toHaveTextContent("Główny przycisk zakupu");
    expect(panel).toHaveTextContent("Zachowaj ścieżkę zakupu");
    expect(panel).not.toHaveTextContent(/req-buy|dec-/);
    expect(screen.getByTestId("ai-dock-error")).toHaveTextContent("Główny przycisk zakupu");
    expect(screen.getByTestId("ai-dock-error").querySelector("p")).not.toHaveTextContent("req-buy");
    expect(screen.getByTestId("ai-dock-error").textContent).toContain("Nic nie wysłano");
    expect(stub.requests).toHaveLength(0);
    fireEvent.click(button("Wyślij to polecenie"));
    await screen.findByTestId("ai-dock-proposal");
    expect(prompts()).toHaveLength(1);
    expect(prompts()[0]).toMatch(/^powiększ nagłówek\nZachowaj to, czego wymaga brief: Główny przycisk zakupu/);
  });

  it("a result against the brief is not applied without a choice; the variant keeps the rest", async () => {
    const onCommand = mount("Simplify the screen");
    const conflict = await screen.findByTestId("ai-brief-result");
    expect(conflict).toHaveTextContent("Główny przycisk zakupu");
    expect(conflict).not.toHaveTextContent("req-buy");
    expect([...conflict.querySelectorAll("li")].map((row) => [row.dataset.requirement, row.dataset.kind])).toEqual([["req-buy", "CONTENT_LOST"], ["req-buy", "CTA_LOST"]]);
    expect(button("Zastosuj zmianę").disabled).toBe(true);
    fireEvent.click(button("Zastosuj zmianę"));
    expect(onCommand).not.toHaveBeenCalled();
    fireEvent.click(button("Użyj tylko zmian zgodnych z briefem"));
    expect(screen.queryByTestId("ai-brief-result")).toBeNull();
    expect(onCommand).not.toHaveBeenCalled();
    fireEvent.click(button("Zastosuj zmianę"));
    expect(onCommand).toHaveBeenCalledExactlyOnceWith({ expected_revision: 1, operations: [expect.objectContaining({ id: { value: "note" } })] });
  });

  it("the person can apply it knowingly", async () => {
    const onCommand = mount("Simplify the screen");
    fireEvent.click(await screen.findByRole("checkbox", { name: /Wiem, że to sprzeczne z briefem/ }));
    fireEvent.click(button("Zastosuj zmianę"));
    expect(onCommand).toHaveBeenCalledOnce();
  });

  it("the sample brief nobody wrote stops nothing", async () => {
    mount("Usuń edytor projektu", createStarterBrief("b", ["home"]));
    await screen.findByTestId("ai-dock-proposal");
    expect(screen.queryByTestId("ai-brief-result")).toBeNull();
  });

  it("Explore checks the command once before any direction, and narrows one direction", async () => {
    const input = { profile: stub.profile, document: doc(), selectionIds: [], count: 2, loadBrief: loader(brief) };
    expect(await generateExploreDirections({ ...input, brief: "Usuń przycisk Kup teraz" })).toMatchObject({ ok: false, failure: { kind: "brief_conflict", briefConflict: { requirement: { id: "req-buy" } } } });
    expect(stub.requests).toHaveLength(0);
    const run = await generateExploreDirections({ ...input, brief: "Simplify the screen" });
    if (!run.ok) throw new Error(run.failure.message);
    const [first, second] = run.directions;
    const narrowed = await narrowExploreDirection(run, first!, first!.branch.operations.slice(1));
    expect(narrowed!.direction.branch.diff.modified_ids).toEqual([{ value: "note" }]);
    expect(run.engine.getProposal(first!.proposalId)!.status).toBe("rejected");
    expect(run.board.getBranch(second!.id)!.operations).toHaveLength(2);
  });
});
