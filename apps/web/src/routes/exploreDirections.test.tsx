// Explore UI (jsdom): fake provider through the real pipeline, fake renderer for previews.
// Generate -> compare -> pick -> apply (one revision) -> undo; per-direction failure; cancel; stale; honest states.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { ProviderError, ProviderErrorCode } from "@layouthero/provider";
import type { RustRenderer } from "@layouthero/renderer";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { FakeProvider, TEST_PROFILE, installFakeAi, resetFakeAi } from "../ai/aiTest.fixture.ts";
import { setAiProviderFactoryForTests } from "../ai/aiPipeline.ts";
import { saveAiProfile } from "../ai/aiProfiles.ts";
import { prepareAiRequest } from "../ai/aiContext.ts";
import { saveAiModelSettings } from "../ai/aiModelSettings.ts";
import { setProviderRequestFlowEnabled } from "../secrets/outboundGate.ts";
import { Explore } from "./Explore";

function frame(id: string, name: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: "frame",
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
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

function makeDocument(): Document {
  const iso = "2026-12-21T10:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-explore"),
      project_id: parseId("proj-explore"),
      title: "Explore",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [frame("frame-1", "Hero"), frame("frame-secret", "Sekret", { semantic_role: "private" })],
          ordered_root_ids: [parseId("frame-1"), parseId("frame-secret")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeProject(document: Document = makeDocument()) {
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const saved: Document[] = [];
  const session = {
    getNamedPoints: () => [],
    markDirty: (doc: Document) => saved.push(structuredClone(doc)),
    save: async () => ({ ok: true }),
    listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
  } as unknown as LocalProject["session"];
  const project: LocalProject = { opened: { projectId: "proj-explore" } as LocalProject["opened"], commands: store, session };
  return { store, project, saved };
}

/** A renderer that "draws" the document it is given: the PNG bytes depend on the page JSON. */
function fakeRenderer(): { loader: () => Promise<RustRenderer>; drawn: string[] } {
  const drawn: string[] = [];
  const renderer = {
    projectShapes(doc: Document, width: number, height: number) {
      const json = JSON.stringify(doc.manifest.pages[0]!.nodes.map((n) => n.paint));
      drawn.push(json);
      let h = 0;
      for (const ch of json) h = (h * 31 + ch.charCodeAt(0)) & 0xff;
      return { width, height, png: new Uint8Array([137, 80, 78, 71, h, json.length & 0xff]), nodes: [] };
    },
    dispose: vi.fn(),
  } as unknown as RustRenderer;
  return { loader: async () => renderer, drawn };
}

const variantOf = (prompt: string): number => Number(/Variant (\d) of/.exec(prompt)?.[1] ?? "0");
const paintOps = (frameId: string, shade: number) => [
  { kind: "SetStyle", id: { value: frameId }, paint: { kind: "solid", r: shade, g: 60, b: 90, a: 255 } },
];

function mount(project: LocalProject, loader: () => Promise<RustRenderer>) {
  return render(
    <MemoryRouter initialEntries={["/p/proj-explore/explore"]}>
      <LocalProjectContext.Provider value={project}>
        <Explore loadRenderer={loader} />
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
}

/** Shows the screen and gives the size of the whole request. */
async function sentTokens(project: LocalProject): Promise<number> {
  mount(project, fakeRenderer().loader);
  await screen.findByTestId("explore-sent-line");
  return (await prepareAiRequest({ profile: TEST_PROFILE, brief: "", document: project.commands.getDocument(), selectionIds: [] })).summary.budget.used;
}

async function generate(brief = "Przeprojektuj hero") {
  fireEvent.change(screen.getByLabelText("Opis zadania"), { target: { value: brief } });
  fireEvent.click(screen.getByTestId("explore-generate"));
}

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  resetFakeAi();
  setProviderRequestFlowEnabled(true);
});

describe("Explore UI: honest states", () => {
  it("without a profile shows the call to action to Settings and no generate form", () => {
    const { project } = makeProject();
    mount(project, fakeRenderer().loader);
    expect(screen.getByTestId("explore-no-provider")).toBeInTheDocument();
    expect(screen.getByTestId("explore-connections-link")).toHaveAttribute("href", "/settings/connections");
    expect(screen.queryByTestId("explore-generate")).toBeNull();
  });

  it("with a profile shows the setup, the provider, and exactly what will be sent (no private layer)", async () => {
    installFakeAi(() => ({ proposal_id: "x", summary: "", operations: [] }));
    const { project } = makeProject();
    mount(project, fakeRenderer().loader);
    expect(screen.getByTestId("explore-generate")).toBeDisabled();
    // One line says who gets it, where that is and how much; the rest is closed.
    const line = await screen.findByTestId("explore-sent-line");
    expect(line).toHaveTextContent("Model fake-model (to urządzenie) dostanie treść ramek: 1.");
    expect(screen.queryByTestId("ai-context-omitted")).toBeNull();
    expect(line.closest("details")).not.toHaveAttribute("open");
    const sent = screen.getByTestId("explore-sent");
    expect([...sent.children]).toEqual([line.closest("details")]);
    expect(screen.getByTestId("outbound-fake-local")).toHaveTextContent("127.0.0.1:65500");
    const summary = screen.getByTestId("explore-sent-context");
    expect(summary).toHaveTextContent("ramki: Hero");
    expect(summary).toHaveTextContent("pominięte warstwy prywatne i ukryte: 1");
    expect(screen.getByTestId("explore-sent-text").textContent).not.toContain("frame-secret");
    expect(screen.getByTestId("explore-sent-lenses")).toHaveTextContent("Zachowawczy, Wyrazisty, Spokojny");
    expect(screen.getByTestId("explore-permission")).toHaveTextContent("tylko propozycja");
    const scope = screen.getByLabelText("Zakres") as HTMLSelectElement;
    expect([...scope.options].map((o) => o.textContent)).toEqual(["Wszystkie publiczne ramki", "Hero"]);
  });

  it("the line says that part is left out; a request that cannot be sent says so outside the closed part", async () => {
    installFakeAi(() => ({ proposal_id: "x", summary: "", operations: [] }));
    const outside = (testId: string) => screen.getByTestId("explore-sent").contains(screen.getByTestId(testId)) && !screen.getByTestId("explore-sent-line").closest("details")!.contains(screen.getByTestId(testId));
    // One frame with enough layers that the last of them can stay out.
    const document = makeDocument();
    const page = document.manifest.pages[0]!;
    const rows = Array.from({ length: 12 }, (_, i) => frame(`row-${i}`, `Wiersz ${i}`, { parent_id: parseId("frame-1") }));
    page.nodes[0]!.children = rows.map((row) => row.id);
    page.nodes.push(...rows);
    const { project } = makeProject(document);
    const used = await sentTokens(project);
    act(() => void saveAiModelSettings(TEST_PROFILE, { contextTokens: used + 50 - 1, answerTokens: 50 }));
    // Before there is a command nothing follows from it, so nothing is said (seventh assessment).
    await waitFor(() => expect(screen.getByTestId("explore-sent-context")).toBeInTheDocument());
    expect(screen.queryByTestId("ai-context-omitted")).toBeNull();
    fireEvent.change(screen.getByLabelText("Opis zadania"), { target: { value: "x" } });
    // One sentence beside the line: how much and what to do. One frame goes, so fewer frames is no advice.
    const note = await screen.findByTestId("ai-context-omitted");
    expect(note.querySelector("summary")).toHaveTextContent(/^\d+ warstw[ay]? nie zmie(ści|szczą) się w całości w zapytaniu do modelu\. Zwiększ limit modelu w Połączeniach albo podziel ramkę\.$/);
    expect(outside("ai-context-omitted")).toBe(true);
    // The names are one press away, with the limit, not two numbers that seem to say that everything fits.
    expect(note.querySelector("details")).not.toHaveAttribute("open");
    expect(note).toHaveTextContent(/Wiersz \d+/);
    expect(note.textContent).toMatch(/Limit to około \d+ tokenów/);
    expect(note.textContent).not.toMatch(/\d+ z \d+/);

    act(() => void saveAiModelSettings(TEST_PROFILE, { contextTokens: 60, answerTokens: 50 }));
    await screen.findByTestId("ai-context-too-large");
    expect(outside("ai-context-too-large")).toBe(true);
    // Nothing goes then, so nothing says that a part does.
    expect(screen.queryByTestId("ai-context-omitted")).toBeNull();
  });

  it("a destination that is turned off is named outside the closed part", async () => {
    installFakeAi(() => ({ proposal_id: "x", summary: "", operations: [] }));
    setProviderRequestFlowEnabled(false);
    mount(makeProject().project, fakeRenderer().loader);
    const line = await screen.findByTestId("explore-sent-line");
    const notice = screen.getByTestId("outbound-fake-local");
    expect(notice).toHaveAttribute("data-allowed", "false");
    expect(line.closest("details")!.contains(notice)).toBe(false);
  });
});

describe("Explore UI: a 429/503 wait", () => {
  it("shows the wait on each running direction and cancel still ends the run", async () => {
    saveAiProfile(TEST_PROFILE);
    setAiProviderFactoryForTests(async (_profile, options) =>
      new FakeProvider((_input, signal) => {
        options.onBackoff?.({ status: 429, delayMs: 10_000, attempt: 1, maxRetries: 3 });
        return new Promise((_resolve, reject) => signal?.onCancel(() => reject(new ProviderError(ProviderErrorCode.REQUEST_CANCELLED))));
      }),
    );
    const { project } = makeProject();
    mount(project, fakeRenderer().loader);
    await generate();
    await waitFor(() => expect(screen.getByTestId("explore-backoff-direction-1")).toHaveTextContent("Ponowna próba 1 z 3"));
    expect(screen.getByTestId("explore-backoff-direction-1")).toHaveAttribute("role", "status");
    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    await screen.findByTestId("explore-cancelled");
  });
});

describe("Explore UI: generate, compare, apply, undo", () => {
  it("shows three real previews side by side with what differs; the document is untouched until apply; apply is one revision; undo restores", async () => {
    const provider = installFakeAi((req) => ({
      proposal_id: "p",
      summary: `Opis ${variantOf(req.prompt)}`,
      operations: paintOps("frame-1", 50 * variantOf(req.prompt)),
    }));
    const { store, project, saved } = makeProject();
    const renderer = fakeRenderer();
    mount(project, renderer.loader);
    await generate();

    const results = await screen.findByTestId("explore-results");
    expect(provider.calls).toHaveLength(3);
    for (const n of [1, 2, 3]) expect(within(results).getByTestId(`explore-card-direction-${n}`)).toBeInTheDocument();
    expect(store.getRevision()).toBe(1);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toEqual({ kind: "none" });

    // Real previews of the base and of every direction, each a different render.
    await waitFor(() => expect(screen.getAllByTestId("explore-preview-image")).toHaveLength(4));
    const sources = screen.getAllByTestId("explore-preview-image").map((img) => img.getAttribute("src"));
    expect(new Set(sources).size).toBe(4);
    expect(renderer.drawn).toHaveLength(4);
    expect(screen.getByTestId("explore-card-direction-2")).toHaveTextContent("Opis 2");
    // On the card: the picture, the words of the model, what changed, the choice. Tokens and operations are one press away.
    const more = within(screen.getByTestId("explore-card-direction-2")).getByText("Lista zmian i koszt").closest("details")!;
    expect(more).not.toHaveAttribute("open");
    expect(more).toHaveTextContent(/token/i);

    // What differs: one changed field, its value now and in each direction, a color with its swatch.
    const table = screen.getByTestId("explore-compare-table");
    const row = within(table).getByText("Hero").closest("tr")!;
    expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["brak", "#323C5A", "#643C5A", "#963C5A"]);
    expect(within(row).getByRole("rowheader")).toHaveTextContent("Hero wypełnienie");
    expect(within(row).getAllByTestId("change-swatch")).toHaveLength(3);
    expect(screen.getByTestId("explore-distinct")).toHaveTextContent("różnią się");
    expect(screen.getByTestId("explore-diff-direction-1")).toHaveTextContent(/^Tło ramki Hero: #323C5A \(wcześniej brak\)$/);

    // Nothing applies without a choice; the button is in sight from the start, says what it waits for, and is the only strong one.
    expect(screen.getByTestId("explore-apply")).toBeDisabled();
    expect(screen.getByTestId("explore-apply")).toHaveAccessibleDescription("Wybierz jeden kierunek, wtedy możesz go zastosować.");
    fireEvent.click(screen.getByTestId("explore-pick-direction-2"));
    expect(screen.getByTestId("explore-apply")).toBeEnabled();
    expect(results.querySelectorAll(".lh-button--primary")).toHaveLength(1);
    expect(screen.getByTestId("explore-card-direction-2")).toHaveAttribute("data-state", "picked");
    expect(store.getRevision()).toBe(1);

    fireEvent.click(screen.getByTestId("explore-apply"));
    const applied = await screen.findByTestId("explore-applied");
    expect(applied).toHaveTextContent("wersję 2");
    expect(store.getRevision()).toBe(2);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toEqual({ kind: "solid", r: 100, g: 60, b: 90, a: 255 });
    expect(saved).toHaveLength(1);
    expect(screen.queryByTestId("explore-results")).toBeNull();

    fireEvent.click(screen.getByTestId("explore-undo"));
    await waitFor(() => expect(store.getRevision()).toBe(3));
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toEqual({ kind: "none" });
    expect(screen.getByTestId("explore-notice")).toHaveTextContent("Cofnięto");
  });

  it("after a run the task is one line and the results come first; a card names its direction above the picture", async () => {
    installFakeAi((req) => ({ proposal_id: "p", summary: "", operations: paintOps("frame-1", 40 * variantOf(req.prompt)) }));
    mount(makeProject().project, fakeRenderer().loader);
    expect(screen.queryByTestId("explore-asked")).toBeNull();
    await generate("Przeprojektuj hero");
    await screen.findByTestId("explore-results");
    const asked = screen.getByTestId("explore-asked");
    expect(asked).toHaveTextContent("Przeprojektuj hero");
    expect(asked).toHaveTextContent("Wszystkie publiczne ramki · kierunki: 3");
    expect(screen.queryByRole("textbox", { name: "Opis zadania" })).toBeNull();
    // The focus was on the button that is gone now.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Porównanie kierunków" })).toHaveFocus());
    const card = screen.getByTestId("explore-card-direction-1");
    expect(within(card).getByRole("heading").compareDocumentPosition(card.querySelector(".lh-explore-preview")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // The parts of the page have a menu once there are parts.
    const menu = await screen.findByTestId("stage-subnav");
    expect(within(menu).getByRole("button", { current: "location" })).toHaveTextContent("Zadanie");
    expect(within(menu).getAllByRole("button").map((button) => button.textContent)).toEqual(["Zadanie", "Kierunki", "Co się różni", "Połącz zmiany"]);
    fireEvent.click(within(menu).getByRole("button", { name: "Co się różni" }));
    expect(screen.getByRole("heading", { name: "Co się różni" })).toHaveFocus();

    fireEvent.click(within(asked).getByRole("button", { name: "Zmień" }));
    expect(screen.getByRole("textbox", { name: "Opis zadania" })).toHaveFocus();
    expect(screen.queryByTestId("explore-asked")).toBeNull();
    expect(screen.getByTestId("explore-results")).toBeInTheDocument();
  });

  it("is operable by name and role: labelled form, grouped radios, named previews, captioned table", async () => {
    installFakeAi((req) => ({ proposal_id: "p", summary: "", operations: paintOps("frame-1", 40 * variantOf(req.prompt)) }));
    const { project } = makeProject();
    mount(project, fakeRenderer().loader);
    expect(screen.getByRole("heading", { level: 1, name: "Explore" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Opis zadania" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Zakres" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Liczba kierunków" })).toBeInTheDocument();
    await generate();
    await screen.findByTestId("explore-results");
    expect(screen.getByRole("region", { name: "Porównanie kierunków" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Kierunki do porównania" })).toBeInTheDocument();
    for (const n of [1, 2, 3]) {
      expect(screen.getByRole("radio", { name: `Wybierz kierunek ${n}` })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: `Odrzuć kierunek ${n}` })).toBeInTheDocument();
      expect(screen.getByRole("article", { name: new RegExp(`^Kierunek ${n}, `) })).toBeInTheDocument();
    }
    await waitFor(() => expect(screen.getAllByRole("img")).toHaveLength(4));
    for (const img of screen.getAllByRole("img")) expect(img).toHaveAccessibleName(/Podgląd/);
    const table = screen.getByRole("table", { name: /Elementy zmienione/ });
    // The element, its value now, and one column for each direction.
    expect(within(table).getAllByRole("columnheader")).toHaveLength(5);
    expect(within(table).getAllByRole("rowheader")).toHaveLength(1);
    // Keyboard: radios of one group; the button to apply follows the choice.
    const radios = within(screen.getByTestId("explore-results")).getAllByRole("radio");
    expect(new Set(radios.map((radio) => radio.getAttribute("name"))).size).toBe(1);
    expect(screen.getByRole("button", { name: "Zastosuj kierunek" })).toBeDisabled();
    // The document as it is is no choice among them: until one is chosen there is nothing to apply, and a choice can be
    // taken back, after which the focus stays with that direction.
    expect(radios).toHaveLength(3);
    for (const radio of radios) expect(radio).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Cofnij wybór" })).toBeNull();
    fireEvent.click(radios[1]!);
    expect(screen.getByRole("button", { name: "Zastosuj kierunek" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Cofnij wybór" }));
    expect(screen.getByRole("button", { name: "Zastosuj kierunek" })).toBeDisabled();
    for (const radio of radios) expect(radio).not.toBeChecked();
    expect(radios[1]).toHaveFocus();
  });

  it("one failing direction does not remove the others; its error keeps technical details collapsed", async () => {
    installFakeAi((req) => {
      if (variantOf(req.prompt) === 2) throw new ProviderError(ProviderErrorCode.ENDPOINT_UNREACHABLE);
      return { proposal_id: "p", summary: "ok", operations: paintOps("frame-1", 40 * variantOf(req.prompt)) };
    });
    const { project } = makeProject();
    mount(project, fakeRenderer().loader);
    await generate();
    await screen.findByTestId("explore-results");
    expect(screen.getByTestId("explore-partial")).toHaveTextContent("Gotowe kierunki: 2 z 3");
    const failed = screen.getByTestId("explore-card-direction-2");
    expect(failed).toHaveAttribute("data-state", "failed");
    expect(within(failed).getByTestId("explore-failure-direction-2")).toHaveAttribute("data-failure", "unreachable");
    const details = failed.querySelector("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(screen.getByTestId("explore-pick-direction-1")).toBeEnabled();
    expect(screen.getByTestId("explore-pick-direction-3")).toBeEnabled();
    expect(screen.queryByTestId("explore-pick-direction-2")).toBeNull();
  });

  it("when every direction fails the user gets an error, not cards of fake content", async () => {
    installFakeAi(() => {
      throw new ProviderError(ProviderErrorCode.ENDPOINT_UNREACHABLE);
    });
    const { project, store } = makeProject();
    mount(project, fakeRenderer().loader);
    await generate();
    expect(await screen.findByTestId("explore-all-failed")).toBeInTheDocument();
    expect(screen.queryByTestId("explore-apply")).toBeNull();
    expect(screen.queryByTestId("explore-compare")).toBeNull();
    expect(store.getRevision()).toBe(1);
  });

  it("a rejected batch (invalid operation) is shown as a failed direction", async () => {
    installFakeAi((req) => ({
      proposal_id: "p",
      summary: "",
      operations: variantOf(req.prompt) === 3 ? [{ kind: "DropEverything", id: { value: "frame-1" } }] : paintOps("frame-1", 30 * variantOf(req.prompt)),
    }));
    const { project } = makeProject();
    mount(project, fakeRenderer().loader);
    await generate();
    await screen.findByTestId("explore-results");
    expect(screen.getByTestId("explore-failure-direction-3")).toHaveAttribute("data-failure", "rejected");
  });

  it("cancel aborts the run, shows a cancelled state and leaves the document alone", async () => {
    const provider = installFakeAi(
      (_req, signal) =>
        new Promise((_resolve, reject) => {
          signal?.onCancel(() => reject(new ProviderError(ProviderErrorCode.REQUEST_CANCELLED)));
        }),
    );
    const { project, store } = makeProject();
    mount(project, fakeRenderer().loader);
    await generate();
    await screen.findByTestId("explore-running");
    await waitFor(() => expect(provider.calls).toHaveLength(3));
    expect(screen.getByTestId("explore-progress-summary")).toHaveTextContent("Gotowe: 0 z 3");
    fireEvent.click(screen.getByTestId("explore-cancel"));
    expect(await screen.findByTestId("explore-cancelled")).toBeInTheDocument();
    expect(screen.queryByTestId("explore-results")).toBeNull();
    expect(store.getRevision()).toBe(1);
    expect(screen.getByTestId("explore-generate")).toBeEnabled();
  });

  it("a document change after generation marks the directions stale and blocks apply", async () => {
    installFakeAi((req) => ({ proposal_id: "p", summary: "", operations: paintOps("frame-1", 40 * variantOf(req.prompt)) }));
    const { project, store } = makeProject();
    mount(project, fakeRenderer().loader);
    await generate();
    await screen.findByTestId("explore-results");
    fireEvent.click(screen.getByTestId("explore-pick-direction-1"));
    act(() => {
      store.applyBatch({ expected_revision: 1, operations: [{ kind: "SetStyle", id: parseId("frame-1"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 } }] });
    });
    const stale = await screen.findByTestId("explore-stale", undefined, { timeout: 3000 });
    expect(stale).toHaveTextContent("wersja 1 → 2");
    expect(screen.getByTestId("explore-apply")).toBeDisabled();
    expect(store.getRevision()).toBe(2);
  });

  it("discarding one direction keeps the others; discard all leaves the document unchanged", async () => {
    installFakeAi((req) => ({ proposal_id: "p", summary: "", operations: paintOps("frame-1", 40 * variantOf(req.prompt)) }));
    const { project, store } = makeProject();
    mount(project, fakeRenderer().loader);
    await generate();
    await screen.findByTestId("explore-results");
    fireEvent.click(screen.getByTestId("explore-pick-direction-1"));
    fireEvent.click(screen.getByTestId("explore-discard-direction-1"));
    expect(screen.getByTestId("explore-card-direction-1")).toHaveAttribute("data-state", "discarded");
    expect(screen.getByTestId("explore-apply")).toBeDisabled();
    expect(screen.getByTestId("explore-pick-direction-2")).toBeEnabled();
    fireEvent.click(screen.getByTestId("explore-discard-all"));
    expect(await screen.findByTestId("explore-discarded")).toBeInTheDocument();
    expect(store.getRevision()).toBe(1);
  });

  it("without a renderer the previews say so instead of showing a fake image", async () => {
    installFakeAi((req) => ({ proposal_id: "p", summary: "", operations: paintOps("frame-1", 40 * variantOf(req.prompt)) }));
    const { project } = makeProject();
    mount(project, async () => {
      throw new Error("no wasm");
    });
    await generate();
    await screen.findByTestId("explore-results");
    await waitFor(() => expect(document.querySelectorAll("[data-preview-reason='renderer-unavailable']").length).toBe(4));
    expect(screen.queryByTestId("explore-preview-image")).toBeNull();
  });

  it("a locked vault asks to unlock instead of failing silently", async () => {
    const provider = installFakeAi(() => ({ proposal_id: "p", summary: "", operations: [] }));
    // A profile that references a key while the vault has none: every direction reports key_missing/vault_locked.
    window.localStorage.setItem(
      "layouthero:preferences-v1",
      JSON.stringify({ aiProfiles: { profiles: [{ id: "k", name: "Z kluczem", endpoint: "http://127.0.0.1:65500/v1", model: "m", api: "openai-chat", keyRef: "sec-12345678" }], activeId: "k" } }),
    );
    const { project, store } = makeProject();
    mount(project, fakeRenderer().loader);
    await generate();
    await screen.findByTestId("explore-results");
    const failure = screen.getByTestId("explore-failure-direction-1");
    expect(["vault_locked", "key_missing"]).toContain(failure.getAttribute("data-failure"));
    // The provider is never reached without the key, and the document is untouched.
    expect(provider.calls).toHaveLength(0);
    expect(store.getRevision()).toBe(1);
  });
});

describe("Explore UI: retry one direction", () => {
  const failSecondOnce = () => {
    let failed = false;
    return installFakeAi((req) => {
      const n = variantOf(req.prompt);
      if (n === 2 && !failed) {
        failed = true;
        throw new ProviderError(ProviderErrorCode.ENDPOINT_UNREACHABLE, "down");
      }
      return { proposal_id: "p", summary: `Opis ${n}`, operations: paintOps("frame-1", 50 * n) };
    });
  };

  it("retries only the failed one, with the same lens, scope and base; the others stay", async () => {
    const provider = failSecondOnce();
    const { store, project } = makeProject();
    mount(project, fakeRenderer().loader);
    await generate();
    await screen.findByTestId("explore-results");
    const first = screen.getByTestId("explore-card-direction-1");
    expect(screen.getByTestId("explore-card-direction-2")).toHaveAttribute("data-state", "failed");

    fireEvent.click(screen.getByRole("button", { name: "Ponów kierunek 2" }));
    await waitFor(() => expect(screen.getByTestId("explore-card-direction-2")).toHaveAttribute("data-state", "ready"));
    expect(provider.calls).toHaveLength(4);
    const retried = provider.calls[3]!;
    expect(retried.prompt).toBe(provider.calls.slice(0, 3).find((call) => variantOf(call.prompt) === 2)!.prompt);
    expect(retried.context.revision).toBe(1);
    expect(screen.getByTestId("explore-card-direction-1")).toBe(first);
    expect(screen.getByTestId("explore-card-direction-2")).toHaveTextContent("Opis 2");
    expect(screen.getByTestId("explore-tokens-direction-2")).toHaveTextContent("szacunek");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("explore-card-direction-2")));
    expect(screen.getByTestId("explore-compare-table")).toHaveTextContent("Kierunek 2");
    expect(store.getRevision()).toBe(1);
  });

  it("a running retry can be cancelled; the card then says so and can be retried again", async () => {
    let second = 0;
    installFakeAi((req, signal) => {
      const n = variantOf(req.prompt);
      const output = { proposal_id: "p", summary: "", operations: paintOps("frame-1", 50 * n) };
      if (n !== 2) return output;
      second += 1;
      if (second === 1) throw new ProviderError(ProviderErrorCode.ENDPOINT_UNREACHABLE, "down");
      return new Promise((_resolve, reject) => {
        signal?.onCancel(() => reject(new ProviderError(ProviderErrorCode.REQUEST_CANCELLED)));
      });
    });
    const { project } = makeProject();
    mount(project, fakeRenderer().loader);
    await generate();
    await screen.findByTestId("explore-results");
    fireEvent.click(screen.getByTestId("explore-retry-direction-2"));
    await waitFor(() => expect(second).toBe(2));
    fireEvent.click(screen.getByTestId("explore-retry-cancel-direction-2"));
    await waitFor(() => expect(screen.getByTestId("explore-failure-direction-2")).toHaveAttribute("data-failure", "cancelled"));
    expect(screen.getByTestId("explore-retry-direction-2")).toBeEnabled();
    expect(screen.getByTestId("explore-card-direction-1")).toHaveAttribute("data-state", "ready");
  });

  it("does not retry once the document moved on; it says so and offers a new run", async () => {
    const provider = failSecondOnce();
    const { store, project } = makeProject();
    mount(project, fakeRenderer().loader);
    await generate();
    await screen.findByTestId("explore-results");
    act(() => {
      store.applyBatch({
        schema_version: "1",
        expected_revision: 1,
        operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { name: "Zmieniona" } }],
      } as never);
    });
    fireEvent.click(screen.getByTestId("explore-retry-direction-2"));
    expect(await screen.findByTestId("explore-retry-stale-direction-2")).toHaveTextContent("wersji 1");
    expect(screen.queryByTestId("explore-retry-direction-2")).toBeNull();
    expect(screen.getByTestId("explore-retry-regenerate-direction-2")).toBeEnabled();
    expect(provider.calls).toHaveLength(3);
  });
});

describe("Explore UI: merge changes of several directions", () => {
  // Directions 1 and 2 paint the hero differently; direction 3 renames it.
  const operations = (n: number) =>
    n === 3 ? [{ kind: "UpdateNode", id: { value: "frame-1" }, patch: { name: "Nowy hero" } }] : paintOps("frame-1", 50 * n);
  const tick = (direction: number, change: string) =>
    fireEvent.click(within(screen.getByTestId(`explore-merge-set-direction-${direction}`)).getByRole("checkbox", { name: new RegExp(change) }));

  async function open() {
    installFakeAi((req) => ({ proposal_id: "p", summary: "", operations: operations(variantOf(req.prompt)) }));
    const made = makeProject();
    mount(made.project, fakeRenderer().loader);
    await generate();
    await screen.findByTestId("explore-merge");
    return made;
  }

  it("needs an explicit choice for a conflict, previews the result and applies it as one undoable revision", async () => {
    const { store, saved } = await open();
    tick(3, "nazwa");
    tick(1, "wypełnienie");
    tick(2, "wypełnienie");
    const conflict = await screen.findByTestId("explore-merge-conflict");
    expect(screen.getByTestId("explore-merge-apply")).toBeDisabled();
    expect(screen.queryByTestId("explore-merge-preview")).toBeNull();
    expect(screen.getByTestId("explore-merge-status")).toHaveTextContent("Nierozstrzygnięte konflikty: 1");

    // Each side of the conflict shows what it would bring.
    expect(within(conflict).getAllByTestId("change-swatch").map((swatch) => swatch.style.background)).toEqual(["rgb(50, 60, 90)", "rgb(100, 60, 90)"]);
    expect(within(conflict).getByRole("radio", { name: /Kierunek 2.*#643C5A/ })).toBeInTheDocument();
    fireEvent.click(within(conflict).getByRole("radio", { name: /Kierunek 2/ }));
    await waitFor(() => expect(screen.getByTestId("explore-merge-apply")).toBeEnabled());
    expect(await within(screen.getByTestId("explore-merge-preview")).findByRole("img")).toBeInTheDocument();
    expect(screen.getByTestId("explore-merge-status")).toHaveTextContent("Zmiany: 2");
    expect(store.getRevision()).toBe(1);

    fireEvent.click(screen.getByTestId("explore-merge-apply"));
    expect(await screen.findByTestId("explore-applied")).toHaveTextContent("połączone zmiany jako wersję 2");
    expect(await within(screen.getByTestId("explore-applied-picture")).findByRole("img", { name: "Projekt po zastosowaniu zmian" })).toBeInTheDocument();
    const node = () => store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect([node().name, node().paint]).toEqual(["Nowy hero", { kind: "solid", r: 100, g: 60, b: 90, a: 255 }]);
    expect(saved).toHaveLength(1);

    fireEvent.click(screen.getByTestId("explore-undo"));
    await waitFor(() => expect(store.getRevision()).toBe(3));
    expect([node().name, node().paint]).toEqual(["Hero", { kind: "none" }]);
  });

  it("a moved document blocks the merge", async () => {
    const { store } = await open();
    tick(3, "nazwa");
    await waitFor(() => expect(screen.getByTestId("explore-merge-apply")).toBeEnabled());
    store.applyBatch({
      schema_version: "1",
      expected_revision: 1,
      operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { name: "Inna" } }],
    } as never);
    // The view has not seen the change yet: the merge itself must refuse.
    fireEvent.click(screen.getByTestId("explore-merge-apply"));
    expect(await screen.findByTestId("explore-notice")).toHaveTextContent("Dokument zmienił się");
    expect(store.getRevision()).toBe(2);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.name).toBe("Inna");
  });
});
