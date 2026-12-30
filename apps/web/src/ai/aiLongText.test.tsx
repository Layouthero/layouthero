// A text the assistant was not shown in full (too long, or left out of the request) is never replaced by its answer.
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node, type Operation, type TextBody } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import type { ProviderProposeInput } from "@layouthero/provider";
import { AiAssistDock } from "./AiAssistDock.tsx";
import { useAiDockSession } from "./aiDockSession.ts";
import { prepareAiRequest, resumeAiRun, runAiProposal, type AiProposalSuccess } from "./aiPipeline.ts";
import { TEST_PROFILE, installFakeAi, resetFakeAi } from "./aiTest.fixture.ts";

afterEach(() => {
  cleanup();
  resetFakeAi();
});

const LONG = Array.from({ length: 40 }, (_, i) => `Zdanie numer ${i + 1}.`).join(" ").padEnd(600, ".");
const SHORT = "Krótki akapit.";
const FACE = "inter-regular-4.0";

function layer(id: string, name: string, extra: Partial<Node>): Node {
  return {
    id: parseId(id),
    kind: "frame",
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  } as Node;
}

const words = (id: string, name: string, characters: string) =>
  layer(id, name, { kind: "text", parent_id: parseId("frame-1"), text: { characters, font_size: 24, font_id: FACE } });

function makeDoc(): Document {
  const iso = "2026-12-20T10:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-long"),
      project_id: parseId("proj-long"),
      title: "Long",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [layer("frame-1", "Hero", { children: [parseId("body"), parseId("note")] }), words("body", "Body", LONG), words("note", "Note", SHORT)],
          ordered_root_ids: [parseId("frame-1")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

const write = (id: string, text: Partial<TextBody> & { characters: string }, patch: Record<string, unknown> = {}): Operation => ({
  kind: "UpdateNode",
  id: parseId(id),
  patch: { ...patch, text: { font_size: 16, font_id: FACE, ...text } },
});

async function propose(answer: (input: ProviderProposeInput) => Operation[]) {
  const provider = installFakeAi((input) => ({ proposal_id: "p", summary: "Skrócone", operations: answer(input) }));
  const result = await runAiProposal({ profile: TEST_PROFILE, brief: "Skróć tekst", document: makeDoc(), selectionIds: ["frame-1"], engine: new ProposalEngine() });
  return { provider, result };
}

/** The words of `body` as the request carried them. */
const shown = (input: ProviderProposeInput): string => JSON.parse(/"node":"body","text":("(?:[^"\\]|\\.)*")/.exec(input.prompt)![1]!) as string;

function Dock({ store, selection }: { store: DocumentStore; selection: string[] }) {
  const session = useAiDockSession("proj-dock");
  return (
    <MemoryRouter>
      <AiAssistDock
        document={store.getDocument()}
        selection={selection}
        canEdit
        session={session}
        onClose={() => {}}
        onCommand={(batch) => store.applyBatch({ ...batch, actor: createOwnerActor("owner-1") })}
        onUndo={() => {}}
      />
    </MemoryRouter>
  );
}

describe("a text that was sent shortened", () => {
  it("keeps its words when the answer writes new ones; the other changes stay", async () => {
    const { provider, result } = await propose(() => [write("body", { characters: "Krócej." }, { name: "Wstęp" }), write("note", { characters: "Nowe." })]);
    expect(shown(provider.calls[0]!)).toHaveLength(401);
    const made = result as AiProposalSuccess;
    expect(made.proposal.operations).toEqual([{ kind: "UpdateNode", id: parseId("body"), patch: { name: "Wstęp" } }, write("note", { characters: "Nowe." })]);
    expect(made.keptTexts).toEqual([{ name: "Body", reason: "long" }]);
  });

  it("changes how it looks when the answer sends back what it was shown, on the whole text", async () => {
    const { result } = await propose((input) => [write("body", { characters: shown(input), font_size: 30 })]);
    const made = result as AiProposalSuccess;
    expect(made.proposal.operations).toEqual([write("body", { characters: LONG, font_size: 30 })]);
    expect(made.keptTexts).toEqual([]);
  });

  it("says why there is nothing to apply when only its words were written", async () => {
    const { result } = await propose(() => [write("body", { characters: "Krócej." })]);
    expect(result).toMatchObject({ ok: false, failure: { kind: "empty", params: { name: "Body" } } });
  });

  it("is named in the assistant, which then leaves its words alone", async () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "Skrócone", operations: [write("body", { characters: "Krócej." }, { name: "Wstęp" })] }));
    const store = new DocumentStore({ document: makeDoc(), defaultActor: createOwnerActor("owner-1") });
    render(<Dock store={store} selection={["frame-1"]} />);
    fireEvent.change(screen.getByLabelText("Polecenie dla asystenta"), { target: { value: "Skróć tekst" } });
    fireEvent.click(screen.getByRole("button", { name: "Uruchom asystenta" }));
    const proposal = await screen.findByTestId("ai-dock-proposal");
    expect(proposal.textContent).toContain("„Body”: ten tekst był za długi, aby wysłać go w całości, więc zostaje bez zmian.");
    fireEvent.click(screen.getByRole("button", { name: "Zastosuj zmianę" }));
    const body = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "body")!;
    expect(body.name).toBe("Wstęp");
    expect(body.text).toMatchObject({ characters: LONG, font_size: 24 });
  });
});

const AIM = { profile: TEST_PROFILE, brief: "Skróć tekst", selectionIds: ["frame-1"] };

/** A limit at which the request is full before the words of `note` fit into it. */
async function fullBeforeNote(document: Document): Promise<number> {
  for (let contextTokens = 100; contextTokens < 6000; contextTokens += 5) {
    const made = await prepareAiRequest({ ...AIM, document, contextTokens });
    if (!made.tooLarge && made.summary.omissions.textsOmitted.some(({ id }) => id === "note")) return contextTokens;
  }
  throw new Error("No limit leaves the note out.");
}

describe("a short text that is not in the request", () => {
  it("keeps its words when the request was full; the other changes stay", async () => {
    const contextTokens = await fullBeforeNote(makeDoc());
    const provider = installFakeAi(() => ({ proposal_id: "p", summary: "Nowe", operations: [write("note", { characters: "Zgadnięte." }, { name: "Uwaga" })] }));
    const result = await runAiProposal({ ...AIM, document: makeDoc(), contextTokens, engine: new ProposalEngine() });
    expect(provider.calls[0]!.prompt).not.toContain(SHORT);
    const made = result as AiProposalSuccess;
    expect(made.proposal.operations).toEqual([{ kind: "UpdateNode", id: parseId("note"), patch: { name: "Uwaga" } }]);
    expect(made.keptTexts).toEqual([{ name: "Note", reason: "unseen" }]);
  });

  it("keeps its words when the layer was outside the selection", async () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "Nowe", operations: [write("note", { characters: "Zgadnięte." })] }));
    const result = await runAiProposal({ ...AIM, document: makeDoc(), selectionIds: ["body"], engine: new ProposalEngine() });
    expect(result).toMatchObject({ ok: false, failure: { kind: "empty", params: { name: "Note", why: "unseen" } } });
  });

  it("keeps its words when they changed after the request and a saved answer is opened", async () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "Nowe", operations: [write("note", { characters: "Nowe." }, { name: "Uwaga" })] }));
    const run = await runAiProposal({ ...AIM, document: makeDoc(), engine: new ProposalEngine() });
    expect((run as AiProposalSuccess).keptTexts).toEqual([]);
    const same = (await resumeAiRun({ taskId: run.taskId, document: makeDoc(), engine: new ProposalEngine() })) as AiProposalSuccess;
    expect(same.keptTexts).toEqual([]);
    const edited = makeDoc();
    edited.manifest.pages[0]!.nodes.find((node) => node.id.value === "note")!.text!.characters = "Poprawione przez osobę.";
    const later = (await resumeAiRun({ taskId: run.taskId, document: edited, engine: new ProposalEngine() })) as AiProposalSuccess;
    expect(later.keptTexts).toEqual([{ name: "Note", reason: "unseen" }]);
    expect(later.proposal.operations).toEqual([{ kind: "UpdateNode", id: parseId("note"), patch: { name: "Uwaga" } }]);
  });

  it("is named in the assistant, which says it was not shown", async () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "Nowe", operations: [write("note", { characters: "Zgadnięte." }, { name: "Uwaga" })] }));
    const store = new DocumentStore({ document: makeDoc(), defaultActor: createOwnerActor("owner-1") });
    render(<Dock store={store} selection={["body"]} />);
    fireEvent.change(screen.getByLabelText("Polecenie dla asystenta"), { target: { value: "Skróć tekst" } });
    fireEvent.click(screen.getByRole("button", { name: "Uruchom asystenta" }));
    const proposal = await screen.findByTestId("ai-dock-proposal");
    expect(proposal.textContent).toContain("„Note”: model nie dostał tego tekstu w całości, więc zostaje bez zmian.");
    fireEvent.click(screen.getByRole("button", { name: "Zastosuj zmianę" }));
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "note")!.text!.characters).toBe(SHORT);
  });
});
