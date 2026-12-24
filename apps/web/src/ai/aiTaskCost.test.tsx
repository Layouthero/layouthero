// AI04 on the real send path: one task, a paid answer that could not be used, a server error and a good
// answer, against prices a person typed. The prices are synthetic ("TEST"), no real price is in the repository.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import { AiAssistDock } from "./AiAssistDock.tsx";
import { AiModelSettingsEditor } from "./AiModelSettingsEditor.tsx";
import { aiModelSettings } from "./aiModelSettings.ts";
import { saveAiProfile } from "./aiProfiles.ts";
import { greenFrameOperations } from "./aiTest.fixture.ts";
import { startOpenAiStub, type OpenAiStub, type OpenAiStubOptions } from "../test/openaiStubServer.ts";

const doc = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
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
beforeEach(() => window.localStorage.clear());
afterEach(async () => {
  cleanup();
  await stub.close();
  window.localStorage.clear();
});
async function open(options: OpenAiStubOptions) {
  stub = await startOpenAiStub(options);
  saveAiProfile(stub.profile);
}
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function enterPrices(values: Record<string, string>) {
  const view = render(<AiModelSettingsEditor profile={stub.profile} />);
  type(/Ceny ważne od/, "2026-12-19");
  type(/Waluta/, "TEST");
  for (const [label, value] of Object.entries(values)) type(new RegExp(label), value);
  fireEvent.click(screen.getByRole("button", { name: "Zapisz ceny" }));
  return view;
}
function mountAndRun() {
  render(
    <MemoryRouter>
      <AiAssistDock document={doc()} selection={["frame-1"]} canEdit onClose={() => {}} loadRenderer={async () => { throw new Error("none"); }} />
    </MemoryRouter>,
  );
  type(/Polecenie dla asystenta/, "Zielona ramka");
  fireEvent.click(screen.getByRole("button", { name: "Uruchom asystenta" }));
}
const bill = () => {
  const table = screen.getByTestId("ai-task-cost");
  return Object.fromEntries([...table.querySelectorAll("tr[data-cost]")].map((row) => [(row as HTMLElement).dataset.cost, [...row.querySelectorAll("td")].map((cell) => cell.textContent)]));
};
const good = () => JSON.stringify({ summary: "ok", operations: greenFrameOperations(doc(), "frame-1") });

describe("cost of a task", () => {
  it("splits input, cache, output, tools and failed attempts over every attempt of the task", async () => {
    let answer = "no json here";
    await open({
      content: () => answer,
      usage: (index) => (index === 0 ? { prompt_tokens: 1_000_000, completion_tokens: 100_000, prompt_tokens_details: { cached_tokens: 200_000 } } : { prompt_tokens: 500_000, completion_tokens: 50_000, prompt_tokens_details: { cached_tokens: 0 } }),
    });
    enterPrices({ "^Wejście, za": "2", "podręcznej, za": "0.5", "^Wyjście, za": "8" }).unmount();
    mountAndRun();
    await screen.findByTestId("ai-dock-error");
    answer = good();
    fireEvent.click(screen.getByRole("button", { name: "Ponów to samo polecenie" }));
    await screen.findByTestId("ai-dock-proposal");
    // 800k at 2 + 500k at 2; 200k at 0.5; 150k at 8; the first attempt alone cost 1.6 + 0.1 + 0.8.
    expect(bill()).toEqual({
      input: ["1 300 000".replaceAll(" ", "\u00a0"), "2,6 TEST"],
      cached_input: ["200\u00a0000", "0,1 TEST"],
      output: ["150\u00a0000", "1,2 TEST"],
      tools: ["0", "0 TEST"],
      retries: ["", "2,5 TEST"],
      total: ["", "3,9 TEST"],
    });
    expect(screen.getByTestId("ai-task-cost").textContent).toContain("2026-12-19");
    expect(screen.getByTestId("ai-task-cost").textContent).toContain("(1 z 2)");
  });

  it("a server error without usage and a missing price stay unknown, never zero", async () => {
    await open({ content: good, status: (index) => (index === 0 ? 500 : 200), usage: () => ({ prompt_tokens: 1_000_000, completion_tokens: 1_000 }) });
    enterPrices({ "^Wejście, za": "2" }).unmount();
    mountAndRun();
    await screen.findByTestId("ai-dock-error");
    expect(bill().total).toEqual(["", "nieznany"]);
    fireEvent.click(screen.getByRole("button", { name: "Ponów to samo polecenie" }));
    await screen.findByTestId("ai-dock-proposal");
    expect(bill()).toMatchObject({ output: [expect.stringContaining("reszta niepodana"), "nieznany"], retries: ["", "nieznany"], total: ["", "nieznany (znana część: 2 TEST)"] });
    expect(screen.getByTestId("ai-task-cost").textContent).toContain("nie podał");
  });

  it("without prices the cost is unknown and says where to enter them; bad prices are not stored", async () => {
    await open({ content: good, usage: () => ({ prompt_tokens: 10, completion_tokens: 1 }) });
    const view = enterPrices({ "^Wejście, za": "-1" });
    expect(screen.getByRole("alert").textContent).toMatch(/Cen nie zapisano/);
    expect(aiModelSettings(stub.profile)).toEqual({});
    view.unmount();
    mountAndRun();
    await screen.findByTestId("ai-dock-proposal");
    expect(bill().total).toEqual(["", "nieznany"]);
    expect(screen.getByTestId("ai-task-cost").textContent).toMatch(/Brak cen tego modelu/);
  });
});
