// AI12 in Explore over real HTTP: two tasks share one budget that is settled against reported use, a field
// both changed waits for a decision, and the document changes once, undoably.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, addRequirement, createEmptyBrief, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { saveAiProfile } from "../ai/aiProfiles.ts";
import { runAiTasks, taskReservation } from "../ai/aiTasks.ts";
import { startOpenAiStub, type OpenAiStub, type OpenAiStubOptions } from "../test/openaiStubServer.ts";
import { Explore } from "./Explore";

const frame = (id: string, name: string): Node => ({
  id: parseId(id), kind: "frame", name, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
});
const makeDocument = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{ id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("hero"), parseId("footer")], nodes: [frame("hero", "Hero"), frame("footer", "Stopka")] }],
  },
  tokens: [],
  components: [],
});
const brief = addRequirement(createEmptyBrief("b"), { id: "req-1", title: "Stopka", priority: "must", acceptance: "Jest stopka" });
function mount(withBrief = false, document = makeDocument()) {
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const session = { getNamedPoints: () => [], markDirty: () => {}, save: async () => ({ ok: true }), ...(withBrief ? { loadBrief: async () => ({ ok: true, value: { brief } }) } : {}) } as unknown as LocalProject["session"];
  render(
    <MemoryRouter initialEntries={["/p/proj/explore"]}>
      <LocalProjectContext.Provider value={{ opened: { projectId: "proj" } as LocalProject["opened"], commands: store, session }}>
        <Explore loadRenderer={async () => { throw new Error("none"); }} />
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("radio", { name: "Kilka zadań naraz" }));
  return store;
}

const paint = (id: string, r: number) => ({ kind: "SetStyle", id: { value: id }, paint: { kind: "solid", r, g: 0, b: 0, a: 255 } });
let stub: OpenAiStub;
async function open(options: OpenAiStubOptions = {}) {
  stub = await startOpenAiStub({
    content: (body) => {
      const second = body.messages.at(-1)!.content.startsWith("Drugie");
      return JSON.stringify({ summary: "ok", operations: [paint("hero", second ? 200 : 100), ...(second ? [{ kind: "UpdateNode", id: { value: "hero" }, patch: { name: "Baner" } }] : [])] });
    },
    ...options,
  });
  saveAiProfile(stub.profile);
}
beforeEach(() => window.localStorage.clear());
afterEach(async () => {
  cleanup();
  await stub.close();
  window.localStorage.clear();
});
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function fill(budget: number, commands = ["Pierwsze", "Drugie"], frames = ["hero", "hero"]) {
  commands.forEach((command, index) => type(`Polecenie ${index + 1}`, command));
  frames.forEach((id, index) => type(`Ramka ${index + 1}`, id));
  type("Wspólny budżet (tokeny)", String(budget));
  type("Najdłuższa odpowiedź na zadanie (tokeny)", "100");
  fireEvent.click(screen.getByRole("button", { name: "Uruchom zadania" }));
}
const posts = () => stub.requests.filter((entry) => entry.method === "POST");
const paintOf = (store: DocumentStore) => store.getDocument().manifest.pages[0]!.nodes[0]!.paint;

describe("several tasks at once", () => {
  it("distinguishes frames by page and position when their names match", async () => {
    await open();
    const document = makeDocument();
    const first = document.manifest.pages[0]!;
    first.name = "Start";
    first.nodes[1]!.name = "Hero";
    document.manifest.pages.push({
      id: parseId("page-2"), name: "Sklep",
      nodes: [frame("private-frame-id", "Hero")],
      ordered_root_ids: [parseId("private-frame-id")],
    });
    mount(false, document);
    const select = screen.getByRole("combobox", { name: "Ramka 1" });
    const options = within(select).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Hero (Start, ramka 1)", "Hero (Start, ramka 2)", "Hero (Sklep, ramka 1)",
    ]);
    expect(options.map((option) => option.getAttribute("value"))).toEqual(["hero", "footer", "private-frame-id"]);
  });

  it("tells frames without a name on a page without a name apart by their places", async () => {
    await open();
    const document = makeDocument();
    const page = document.manifest.pages[0]!;
    page.name = "";
    for (const node of page.nodes) node.name = "";
    mount(false, document);
    const options = within(screen.getByRole("combobox", { name: "Ramka 1" })).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["Warstwa bez nazwy (Strona 1, ramka 1)", "Warstwa bez nazwy (Strona 1, ramka 2)"]);
  });

  it("shows the settled budget, needs a decision about the same field and applies one undoable change", async () => {
    await open({ usage: () => ({ prompt_tokens: 50, completion_tokens: 10 }) });
    const store = mount();
    fill(100_000);
    const budget = await screen.findByTestId("tasks-budget");
    expect(budget.textContent).toMatch(/Policzone z budżetu: 120 z 100/);
    expect(posts().every((entry) => (entry.body as unknown as { max_tokens: number }).max_tokens === 100)).toBe(true);

    const conflict = await screen.findByTestId("explore-merge-conflict");
    const apply = screen.getByTestId("explore-merge-apply") as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    expect(store.getRevision()).toBe(1);
    fireEvent.click(within(conflict).getByRole("radio", { name: /Zadanie 1: Hero/ }));
    await screen.findByText(/Gotowe do połączenia/);
    fireEvent.click(apply);
    const applied = await screen.findByTestId("tasks-applied");
    expect(store.getRevision()).toBe(2);
    expect(paintOf(store)).toMatchObject({ r: 100 });
    // The other task's change of another field is kept.
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.name).toBe("Baner");
    fireEvent.click(within(applied).getByRole("button"));
    expect(paintOf(store)).toEqual({ kind: "none" });
  });

  it("starts nothing the budget cannot cover; use that is not reported counts in full", async () => {
    await open();
    const document = makeDocument();
    const task = { id: "a", command: "Pierwsze", frameId: "hero" };
    const reserve = (await taskReservation(stub.profile, document, task, 100))!;
    const one = reserve.input + reserve.output;
    const outcome = await runAiTasks({ profile: stub.profile, document, tasks: [task, { ...task, id: "b" }], budgetTokens: 2 * one - 1, answerTokens: 100 });
    if (!outcome.ok) throw new Error(outcome.failure.message);
    expect(posts()).toHaveLength(1);
    expect(outcome.value.tasks.map((entry) => entry.failure?.kind ?? null)).toEqual([null, "shared_budget_exceeded"]);
    expect(outcome.value.report.budget).toMatchObject({ approved_total: one, all_within_limit: true });
  });

  it("a refused request costs nothing, so the waiting task runs", async () => {
    await open({ status: (index) => (index === 0 ? 401 : 200) });
    const document = makeDocument();
    const task = { id: "a", command: "Pierwsze", frameId: "hero" };
    const reserve = (await taskReservation(stub.profile, document, task, 100))!;
    const outcome = await runAiTasks({ profile: stub.profile, document, tasks: [task, { ...task, id: "b" }], budgetTokens: reserve.input + reserve.output, answerTokens: 100 });
    if (!outcome.ok) throw new Error(outcome.failure.message);
    expect(outcome.value.tasks.map((entry) => entry.failure?.kind ?? null)).toEqual(["auth_failed", null]);
  });

  it("refuses an answer that changes another frame", async () => {
    await open();
    const outcome = await runAiTasks({ profile: stub.profile, document: makeDocument(), tasks: [{ id: "a", command: "Pierwsze", frameId: "footer" }, { id: "b", command: "Pierwsze", frameId: "hero" }], budgetTokens: 1e6, answerTokens: 100 });
    if (!outcome.ok) throw new Error(outcome.failure.message);
    expect(outcome.value.tasks.map((entry) => entry.failure?.kind ?? null)).toEqual(["outside_area", null]);
  });

  it("checks every command against the brief before the first one is sent", async () => {
    await open();
    mount(true);
    fill(100_000, ["Pierwsze", "Usuń stopkę: Stopka"]);
    const conflict = await screen.findByTestId("ai-brief-request");
    expect(conflict).toHaveTextContent("Stopka");
    expect(conflict).not.toHaveTextContent("req-1");
    expect(stub.requests).toHaveLength(0);
  });
});
