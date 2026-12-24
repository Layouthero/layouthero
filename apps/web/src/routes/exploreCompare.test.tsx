// AI18 / X.16 in Explore over real HTTP: two stub servers get the same request, time and cost stay separate,
// every planned attempt is counted, and a recipe holds no secret.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { comparisonMetrics, freezeComparison, runComparison, type ComparisonTask } from "../ai/aiComparison.ts";
import { approveDecision } from "../ai/aiDecisions.ts";
import { AI_COMPARISONS_KEY } from "../ai/aiComparisonRecords.ts";
import { AiMemoryCard } from "../ai/AiProjectMemory.tsx";
import { AI_MEMORY_KEY, forgetAiProject } from "../ai/aiMemory.ts";
import { saveAiModelSettings } from "../ai/aiModelSettings.ts";
import { removeAiProfile, saveAiProfile, type SavedAiProfile } from "../ai/aiProfiles.ts";
import { AI_RECIPES_KEY, readAiRecipes, saveAiRecipe } from "../ai/aiRecipes.ts";
import { startOpenAiStub, type OpenAiStub, type OpenAiStubOptions } from "../test/openaiStubServer.ts";
import { Explore } from "./Explore";

const frame = (id: string, name: string, visible = true): Node => ({
  id: parseId(id), kind: "frame", name, parent_id: null, children: [], visible, locked: false,
  geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
});
const makeDocument = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{ id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("hero"), parseId("tajne")], nodes: [frame("hero", "Hero"), frame("tajne", "Ukryta ramka", false)] }],
  },
  tokens: [],
  components: [],
});
const answer = (r: number) => () => JSON.stringify({ summary: `czerwień ${r}`, operations: [{ kind: "SetStyle", id: { value: "hero" }, paint: { kind: "solid", r, g: 0, b: 0, a: 255 } }] });

const stubs: OpenAiStub[] = [];
async function model(id: string, r: number, options: OpenAiStubOptions = {}): Promise<{ stub: OpenAiStub; profile: SavedAiProfile }> {
  const stub = await startOpenAiStub({ content: answer(r), usage: () => ({ prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 0 } }), ...options });
  stubs.push(stub);
  const profile = { ...stub.profile, id, name: `Model ${id}` };
  saveAiProfile(profile);
  return { stub, profile };
}
const price = (profile: SavedAiProfile, input: number, currency: string) =>
  saveAiModelSettings(profile, { prices: { date: "2026-01-01", currency, rates: { input_per_million: input, cached_input_per_million: 0, output_per_million: input, tool_call: 0 } } });
const chats = (stub: OpenAiStub) => stub.requests.filter((entry) => entry.method === "POST").map((entry) => entry.body!);

beforeEach(() => window.localStorage.clear());
afterEach(async () => {
  cleanup();
  await Promise.all(stubs.splice(0).map((stub) => stub.close()));
  window.localStorage.clear();
});

function mount(document = makeDocument()) {
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const session = { getNamedPoints: () => [], markDirty: () => {}, save: async () => ({ ok: true }) } as unknown as LocalProject["session"];
  render(
    <MemoryRouter initialEntries={["/p/proj/explore"]}>
      <LocalProjectContext.Provider value={{ opened: { projectId: "proj" } as LocalProject["opened"], commands: store, session }}>
        <Explore loadRenderer={async () => { throw new Error("none"); }} />
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("radio", { name: "Dwa modele" }));
  return store;
}
const panel = () => within(screen.getByTestId("explore-models"));
const click = (name: string | RegExp) => fireEvent.click(panel().getByRole("button", { name }));
const task = (first: SavedAiProfile, second: SavedAiProfile, attempts = 1): ComparisonTask => ({ command: "Zmień tło", frameId: "hero", profiles: [first, second], attempts, answerTokens: 200, timeoutMs: 5_000 });
async function frozen(input: ComparisonTask) {
  const result = await freezeComparison(input, makeDocument());
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.value;
}

describe("the same command to two models", () => {
  it("sends the same request, shows separate cost, counts typed minutes only, and applies one undoable change", async () => {
    const a = await model("a", 100);
    const b = await model("b", 200);
    price(a.profile, 10, "EUR");
    price(b.profile, 20, "PLN");
    const store = mount();
    fireEvent.change(panel().getByLabelText("Opis zadania"), { target: { value: "Zmień tło" } });
    click("Uruchom porównanie");
    const cardA = within(await screen.findByTestId("compare-a-1"));
    const cardB = within(await screen.findByTestId("compare-b-1"));
    expect(chats(a.stub)).toHaveLength(1);
    const { model: _a, ...first } = chats(a.stub)[0]!;
    const { model: _b, ...second } = chats(b.stub)[0]!;
    expect(second).toEqual(first);
    expect(JSON.stringify(first)).not.toContain("tajne");

    const row = (id: string) => screen.getByTestId("compare-table").querySelector(`[data-model="${id}"]`)!.textContent!;
    await screen.findByText(/Czeka na Twoją decyzję: 2/);
    expect(row("a")).toContain("0 z 1");
    fireEvent.click(cardA.getByRole("radio", { name: "Nadaje się" }));
    // Accepted, but the minutes are not invented: it does not count yet.
    expect((cardA.getByLabelText("Ile minut zajęły Ci poprawki") as HTMLInputElement).value).toBe("");
    await screen.findByText(/Czeka na Twoją decyzję: 2/);
    fireEvent.change(cardA.getByLabelText("Ile minut zajęły Ci poprawki"), { target: { value: "4" } });
    fireEvent.click(cardB.getByRole("radio", { name: "Nie nadaje się" }));
    await vi.waitFor(() => expect(row("a")).toContain("1 z 1"));
    expect(row("a")).toMatch(/0,011 EUR4$/);
    expect(row("b")).toContain("0 z 1");
    expect(row("b")).toMatch(/——$/);
    expect(screen.getByTestId("compare-cost-b").textContent).toContain("0,022 PLN");
    expect(screen.getByText(/różnych walutach/)).toBeTruthy();

    expect(store.getRevision()).toBe(1);
    fireEvent.click(panel().getByRole("checkbox"));
    await panel().findByText(/Gotowe do połączenia/);
    fireEvent.click(panel().getByTestId("explore-merge-apply"));
    const applied = await screen.findByTestId("compare-applied");
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toMatchObject({ r: 100 });
    fireEvent.click(within(applied).getByRole("button"));
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toEqual({ kind: "none" });
  });

  it("keeps rejected answers, limits and attempts that never ran in the denominator; an unreported cost is unknown", async () => {
    const a = await model("a", 100, { content: () => "to nie jest JSON" });
    const b = await model("b", 200, { delayMs: 3_000, usage: () => undefined });
    price(b.profile, 20, "EUR");
    const setup = await frozen({ ...task(a.profile, b.profile, 2), timeoutMs: 700 });
    const controller = new AbortController();
    const outcome = await runComparison(setup, { signal: controller.signal, onStart: (_profile, number) => { if (number === 2) controller.abort(); } });
    expect(outcome.stopped).toBe("cancelled");
    const [rowA, rowB] = await comparisonMetrics(setup, outcome.attempts, {});
    expect(rowA).toMatchObject({ denominator: 2, accepted_count: 0, acceptance_rate: 0, status_counts: { rejected: 1, unfinished: 1 } });
    expect(rowB).toMatchObject({ denominator: 2, accepted_count: 0, status_counts: { limit_exceeded: 1, unfinished: 1 }, average_accepted_correction_minutes: null });
    expect(chats(b.stub)).toHaveLength(1);
    expect(rowB!.cost.total_cost).toBeNull();
  });

  it("uses the lower limit of the two models for both", async () => {
    const a = await model("a", 100);
    const b = await model("b", 200);
    saveAiModelSettings(b.profile, { contextTokens: 6_000, answerTokens: 150 });
    const outcome = await runComparison(await frozen(task(a.profile, b.profile)));
    expect(outcome.attempts.every((attempt) => attempt.result)).toBe(true);
    const limits = [a, b].map(({ stub }) => (chats(stub)[0] as unknown as { max_tokens: number }).max_tokens);
    expect(limits).toEqual([150, 150]);
    expect(chats(a.stub)[0]!.messages).toEqual(chats(b.stub)[0]!.messages);
  });

  it("stops when the request would no longer be the same, and refuses two kinds of server", async () => {
    const a = await model("a", 100);
    const b = await model("b", 200);
    const setup = await frozen(task(a.profile, b.profile));
    const outcome = await runComparison(setup, { onAttempt: () => void approveDecision({ document: setup.document, text: "The background stays white" }) });
    expect(outcome).toMatchObject({ stopped: "request_changed", attempts: [{ profileId: "a" }] });
    expect(b.stub.requests).toHaveLength(0);
    const { api: _api, ...other } = b.profile;
    expect(await freezeComparison(task(a.profile, other), makeDocument())).toEqual({ ok: false, different: true });
  });
});

describe("the last comparison after a reload", () => {
  const kept = () => JSON.parse(window.localStorage.getItem(AI_COMPARISONS_KEY) ?? "{}") as Record<string, { verdicts: Record<string, unknown>; plans: Array<{ price_table: { models: Array<{ rates: { input_per_million: number } }> } }> }>;
  const row = (id: string) => screen.getByTestId("compare-table").querySelector(`[data-model="${id}"]`)!.textContent!;
  /** One answer of each model, the first accepted with four minutes; then the page goes away. */
  async function compared() {
    const a = await model("a", 100);
    const b = await model("b", 200);
    price(a.profile, 10, "EUR");
    mount();
    fireEvent.change(panel().getByLabelText("Opis zadania"), { target: { value: "Zmień tło" } });
    click("Uruchom porównanie");
    await screen.findByTestId("compare-b-1");
    const first = within(await screen.findByTestId("compare-a-1"));
    fireEvent.click(first.getByRole("radio", { name: "Nadaje się" }));
    fireEvent.change(first.getByLabelText("Ile minut zajęły Ci poprawki"), { target: { value: "4" } });
    await vi.waitFor(() => expect(kept().proj?.verdicts).toEqual({ "a-1": { accepted: true, minutes: 4 } }));
    await vi.waitFor(() => expect(row("a")).toContain("1 z 1"));
    const table = screen.getByTestId("compare-table").textContent;
    cleanup();
    return { a, b, table };
  }

  it("shows the same times, costs and decisions, sends nothing, and the answer can still be applied", async () => {
    const { a, b, table } = await compared();
    const sent = a.stub.requests.length + b.stub.requests.length;
    const store = mount();
    const first = within(await screen.findByTestId("compare-a-1"));
    await vi.waitFor(() => expect(screen.getByTestId("compare-table").textContent).toBe(table));
    expect((first.getByLabelText("Ile minut zajęły Ci poprawki") as HTMLInputElement).value).toBe("4");
    expect(screen.queryByText(/Projekt zmienił się/)).toBeNull();
    expect(a.stub.requests.length + b.stub.requests.length).toBe(sent);
    fireEvent.click(panel().getByRole("checkbox"));
    await panel().findByText(/Gotowe do połączenia/);
    fireEvent.click(panel().getByTestId("explore-merge-apply"));
    await screen.findByTestId("compare-applied");
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toMatchObject({ r: 100 });
  });

  it("has a decision stored before anything else can happen", async () => {
    await compared();
    mount();
    fireEvent.click(within(await screen.findByTestId("compare-b-1")).getByRole("radio", { name: "Nie nadaje się" }));
    expect(kept().proj?.verdicts).toMatchObject({ "b-1": { accepted: false } });
  });

  it("is stored without address, key, prompt or hidden layers, and not in the project", async () => {
    const { a, b } = await compared();
    const stored = window.localStorage.getItem(AI_COMPARISONS_KEY)!;
    const prompt = chats(a.stub)[0]!.messages.at(-1)!.content;
    for (const secret of [a.stub.origin, b.stub.origin, new URL(a.stub.origin).host, "keyRef", "apiKey", "tajne", "Ukryta", prompt.slice(0, 40)]) expect(stored).not.toContain(secret);
    expect(JSON.stringify(mount().getDocument())).not.toContain("compar");
  });

  it("keeps times, costs and decisions when the project has changed, without pictures or merging", async () => {
    const { table } = await compared();
    const changed = makeDocument();
    changed.manifest.revision = 2;
    changed.manifest.pages[0]!.nodes[0]!.name = "Hero 2";
    mount(changed);
    await screen.findByText(/Projekt zmienił się od tego porównania \(wersja 1, teraz 2\)/);
    await vi.waitFor(() => expect(screen.getByTestId("compare-table").textContent).toBe(table));
    expect(within(screen.getByTestId("compare-a-1")).queryByText(/obraz|podgląd/i)).toBeNull();
    expect(panel().queryByTestId("explore-merge-apply")).toBeNull();
  });

  it("says that a comparison cut off by a reload did not end, and counts what never ran", async () => {
    await model("a", 100);
    await model("b", 200, { delayMs: 3_000 });
    mount();
    fireEvent.change(panel().getByLabelText("Opis zadania"), { target: { value: "Zmień tło" } });
    const models = panel().getAllByLabelText(/^Model nr \d$/);
    for (const [index, value] of [[1, ""], [0, "a"], [1, "b"]] as const) fireEvent.change(models[index]!, { target: { value } });
    click("Uruchom porównanie");
    await screen.findByTestId("compare-a-1");
    await vi.waitFor(() => expect(kept().proj).toBeTruthy());
    cleanup();
    mount();
    await screen.findByText(/przed końcem porównania/);
    expect(screen.queryByTestId("compare-b-1")).toBeNull();
    await vi.waitFor(() => expect(row("b")).toContain("nieukończone 1"));
  });

  it("goes with the project, with its AI memory and on request, and leaves other projects alone", async () => {
    await compared();
    const other = { ...kept(), other: kept().proj };
    const put = () => window.localStorage.setItem(AI_COMPARISONS_KEY, JSON.stringify(other));
    put();
    expect(forgetAiProject("proj")).toBe(true); // what a permanent delete of the project calls
    expect(Object.keys(kept())).toEqual(["other"]);

    put();
    window.localStorage.removeItem(AI_MEMORY_KEY);
    render(<AiMemoryCard />);
    const card = within(screen.getAllByTestId("ai-project-memory").find((entry) => entry.dataset.project === "proj")!);
    expect(card.getByText(/ostatnie porównanie dwóch modeli/)).toBeTruthy();
    fireEvent.click(card.getByRole("button", { name: /Wyczyść pamięć AI/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Wyczyść pamięć" }));
    expect(Object.keys(kept())).toEqual(["other"]);
    cleanup();

    put();
    mount();
    await screen.findByTestId("compare-a-1");
    click("Usuń to porównanie");
    expect(screen.queryByTestId("compare-results")).toBeNull();
    expect(Object.keys(kept())).toEqual(["other"]);
  });

  it("does not trust what is stored: a broken record is not shown, changed prices give no table", async () => {
    await compared();
    const record = kept().proj!;
    window.localStorage.setItem(AI_COMPARISONS_KEY, JSON.stringify({ proj: { ...record, verdicts: { "a-1": { accepted: "yes" } } } }));
    mount();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByTestId("compare-results")).toBeNull();
    cleanup();
    record.plans.find((plan) => plan.price_table.models.length > 0)!.price_table.models[0]!.rates.input_per_million = 1;
    window.localStorage.setItem(AI_COMPARISONS_KEY, JSON.stringify({ proj: record }));
    mount();
    await screen.findByTestId("compare-a-1");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByTestId("compare-table")).toBeNull();
  });

  it("says so when the browser refuses to store it", async () => {
    await model("a", 100);
    await model("b", 200);
    const set = Storage.prototype.setItem;
    const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === AI_COMPARISONS_KEY) throw new DOMException("full", "QuotaExceededError");
      set.call(this, key, value);
    });
    try {
      mount();
      fireEvent.change(panel().getByLabelText("Opis zadania"), { target: { value: "Zmień tło" } });
      click("Uruchom porównanie");
      await screen.findByTestId("compare-b-1");
      await screen.findByText(/Przeglądarka odmówiła zapisania/);
    } finally {
      refuse.mockRestore();
    }
  });
});

describe("recipes", () => {
  const recipe = { name: "Tło", command: "Zmień tło", profileIds: ["a", "b"] as [string, string], attempts: 2, answerTokens: 300, timeoutSeconds: 30 };

  it("is saved without address, key or layers, repeated, and deleted", async () => {
    const a = await model("a", 100);
    const b = await model("b", 200);
    mount();
    fireEvent.change(panel().getByLabelText("Opis zadania"), { target: { value: "Zmień tło" } });
    fireEvent.change(panel().getByLabelText("Nazwa przepisu"), { target: { value: "Tło" } });
    click("Zapisz jako przepis");
    const stored = window.localStorage.getItem(AI_RECIPES_KEY)!;
    expect(Object.keys(JSON.parse(stored)[0]).sort()).toEqual(["answerTokens", "attempts", "command", "id", "name", "profileIds", "timeoutSeconds"]);
    for (const secret of [a.stub.origin, b.stub.origin, "hero", "tajne", "keyRef"]) expect(stored).not.toContain(secret);

    fireEvent.change(panel().getByLabelText("Opis zadania"), { target: { value: "inne" } });
    click("Użyj przepisu Tło");
    click("Uruchom porównanie");
    await screen.findByTestId("compare-a-1");
    await screen.findByTestId("compare-b-1");
    expect(chats(a.stub)[0]!.messages.at(-1)!.content).toContain("Zmień tło");
    // The journal of the runs has no recipe and no layer that is hidden.
    expect(window.localStorage.getItem(AI_MEMORY_KEY)).not.toContain("tajne");
    click("Usuń przepis Tło");
    expect(window.localStorage.getItem(AI_RECIPES_KEY)).toBeNull();
  });

  it("refuses a text with a key and drops fields it does not know", () => {
    expect(saveAiRecipe({ ...recipe, command: "Użyj sk-fake0000000000000000" })).toEqual({ ok: false, reason: "secret" });
    expect(saveAiRecipe({ ...recipe, apiKey: "x", endpoint: "http://127.0.0.1:1" } as typeof recipe).ok).toBe(true);
    expect(window.localStorage.getItem(AI_RECIPES_KEY)).not.toMatch(/apiKey|endpoint/);
    window.localStorage.setItem(AI_RECIPES_KEY, JSON.stringify([{ id: "x" }, 1]));
    expect(readAiRecipes()).toEqual([]);
  });

  it("does not run with a profile that was removed", async () => {
    await model("a", 100);
    await model("b", 200);
    saveAiRecipe(recipe);
    mount();
    removeAiProfile("b");
    await panel().findByText(/model usunięty/);
    click("Użyj przepisu Tło");
    expect((panel().getByRole("button", { name: "Uruchom porównanie" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
