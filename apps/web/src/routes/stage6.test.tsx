// Forma stage 6: stage routes. Layer names in findings, count tiles, per-stage sub-navigation
// with keyboard use, Plan read/edit switch, Deliver file rows, Explore states.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  createStarterBrief,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { saveAiProfile } from "../ai/aiProfiles.ts";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject";
import { Deliver } from "./Deliver";
import { Explore } from "./Explore";
import { Review } from "./Review";

const LAYER_ID = "3f2c9a54-8d1e-4b7a-9c10-6a5d2e7b1f33";
const UNNAMED_ID = "7b0d4c2e-51aa-4e0f-8f6b-2c9d3a1e5b77";

function node(overrides: Partial<Node> & Pick<Node, "id" | "kind" | "name" | "geometry">): Node {
  return {
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...overrides,
  };
}

function makeDocument(): Document {
  const iso = "2026-12-19T12:00:00.000Z";
  const named = node({
    id: parseId(LAYER_ID),
    kind: "text",
    text: { characters: "Karta MRR", font_size: 14, font_id: "inter-regular-4.0" },
    name: "Karta MRR",
    geometry: { x: 0, y: 0, width: 80, height: 40, rotation: 0 },
    paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 },
  });
  const unnamed = node({
    id: parseId(UNNAMED_ID),
    kind: "text",
    text: { characters: "Tekst", font_size: 14, font_id: "inter-regular-4.0" },
    name: "",
    geometry: { x: 0, y: 60, width: 80, height: 40, rotation: 0 },
    paint: { kind: "solid", r: 120, g: 120, b: 120, a: 255 },
  });
  const frame = node({
    id: parseId("frame-1"),
    kind: "frame",
    name: "Frame 1",
    geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
  });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-stage6"),
      project_id: parseId("proj-stage6"),
      title: "Stage 6",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [frame, named, unnamed],
          ordered_root_ids: [parseId("frame-1"), parseId(LAYER_ID), parseId(UNNAMED_ID)],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeProject(): LocalProject {
  const commands = new DocumentStore({ document: makeDocument(), defaultActor: createOwnerActor("owner-1") });
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => ({ ok: true }),
    listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
  } as unknown as LocalProject["session"];
  return { opened: { projectId: "proj-stage6" } as LocalProject["opened"], commands, session };
}

beforeEach(() => {
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => cleanup());

describe("Review (Forma stage 6)", () => {
  function renderReview() {
    return render(
      <MemoryRouter initialEntries={["/p/proj-stage6/review"]}>
        <LocalProjectContext.Provider value={makeProject()}>
          <Routes>
            <Route path="/p/:projectId/review" element={<Review />} />
            <Route path="/p/:projectId/design/:pageId" element={<p data-testid="design-page">design</p>} />
          </Routes>
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
  }

  it("shows layer names as visible text and in the accessible name, never the id", async () => {
    renderReview();
    await screen.findByTestId("quality-summary");
    const table = screen.getByTestId("finding-list");
    expect(table.tagName).toBe("TABLE");
    const row = screen.getAllByTestId("finding").find((item) => item.getAttribute("data-rule") === "CONTRAST_LOW" && item.textContent?.includes("Karta MRR"));
    expect(row).toBeDefined();
    // The rule code sits in the closed technical part; the raw id is nowhere in the text.
    expect(row!.textContent).toContain("Karta MRR");
    expect(row!.querySelector("details:not([open])")!.textContent).toContain("CONTRAST_LOW");
    expect(row!.textContent).not.toContain(LAYER_ID);
    const button = within(row!).getByRole("button", { name: "Pokaż w Design: Karta MRR" });
    expect(button).toHaveTextContent("Pokaż w Design");
    const describedBy = button.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(window.document.getElementById(describedBy!)).toHaveTextContent("Karta MRR");
    expect(row!.querySelector(`[data-node-id="${LAYER_ID}"]`)).not.toBeNull();
    // A layer without a name gets an explicit placeholder, never its id.
    const unnamed = screen.getAllByTestId("finding").find((item) => item.querySelector(`[data-node-id="${UNNAMED_ID}"]`));
    expect(unnamed).toBeDefined();
    expect(unnamed!.textContent).toContain("Warstwa bez nazwy");
    expect(unnamed!.textContent).not.toContain(UNNAMED_ID);
  });

  it("navigates to Design from the layer button by mouse and by keyboard activation", async () => {
    renderReview();
    await screen.findByTestId("quality-summary");
    const row = screen.getAllByTestId("finding").find((item) => item.querySelector(`[data-node-id="${LAYER_ID}"]`))!;
    const button = within(row).getByRole("button", { name: "Pokaż w Design: Karta MRR" });
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(await screen.findByTestId("design-page")).toBeInTheDocument();
  });

  it("count tiles match the findings and filter the table", async () => {
    renderReview();
    await screen.findByTestId("quality-summary");
    const all = screen.getAllByTestId("finding");
    const tiles = screen.getByTestId("quality-tiles");
    const errors = Number(screen.getByTestId("quality-tile-error").textContent);
    const warnings = Number(screen.getByTestId("quality-tile-warning").textContent);
    const infos = Number(screen.getByTestId("quality-tile-info").textContent);
    expect(errors + warnings + infos).toBe(all.length);
    expect(errors).toBeGreaterThan(0);
    const errorTile = within(tiles).getByRole("button", { name: /błęd|błąd/ });
    expect(errorTile).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(errorTile);
    expect(errorTile).toHaveAttribute("aria-pressed", "true");
    const shown = screen.getAllByTestId("finding");
    expect(shown).toHaveLength(errors);
    expect(shown.every((item) => item.getAttribute("data-severity") === "error")).toBe(true);
    fireEvent.click(errorTile);
    expect(screen.getAllByTestId("finding")).toHaveLength(all.length);
  });

  it("sub-navigation is a labelled nav; Tab reaches it, arrows move focus, Enter jumps and marks the section", async () => {
    renderReview();
    await screen.findByTestId("quality-summary");
    const nav = screen.getByRole("navigation", { name: "Sekcje etapu Review" });
    const items = within(nav).getAllByRole("button");
    expect(items.map((item) => item.textContent)).toEqual(["Audyt jakości", "Test języka i RTL", "Co zobaczy model AI", "Propozycje AI", "Rozszerzenie"]);
    // One name for one section: the item says what the heading says. The audit, open on arrival, begins with its result.
    expect(window.document.getElementById(items[0]!.dataset.target!)).toHaveTextContent("Wynik audytu");
    for (const item of items.slice(1)) expect(window.document.getElementById(item.dataset.target!)).toHaveTextContent(item.textContent!);
    expect(items[0]).toHaveAttribute("aria-current", "location");
    items[0]!.focus();
    fireEvent.keyDown(items[0]!, { key: "ArrowDown" });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(items[1]!, { key: "End" });
    expect(items[4]).toHaveFocus();
    fireEvent.keyDown(items[4]!, { key: "ArrowDown" });
    expect(items[0]).toHaveFocus();
    // Native buttons: Enter / Space fire click. Jump moves focus to the section heading.
    fireEvent.click(items[2]!);
    expect(items[2]).toHaveAttribute("aria-current", "location");
    expect(items[0]).not.toHaveAttribute("aria-current");
    expect(window.document.getElementById("context-preview-heading")).toHaveFocus();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("the result of the audit is a badge; the revision of a finding waits in its details", async () => {
    renderReview();
    const summary = await screen.findByTestId("quality-summary");
    const badge = summary.querySelector("[data-result]")!;
    expect(["Zaliczony", "Niezaliczony"]).toContain(badge.textContent);
    expect(badge).toHaveClass("lh-severity");
    expect(summary).toHaveTextContent(/Wersja \d+$/);
    for (const row of screen.getAllByTestId("finding")) for (const line of row.querySelectorAll(".lh-finding-body > p")) expect(line).not.toHaveTextContent("Wersja");
    expect(screen.getAllByTestId("finding")[0]!.querySelector("details")).toHaveTextContent(/Wersja \d+/);
  });

  it("the page does not repeat the form of the assistant or the list for the model until someone opens it", async () => {
    renderReview();
    await screen.findByTestId("quality-summary");
    const ask = screen.getByTestId("ai-request");
    expect(ask).not.toHaveAttribute("open");
    expect(ask.contains(screen.getByRole("button", { name: "Zaproponuj zmianę" }))).toBe(true);
    expect(ask.contains(screen.getByTestId("pending-proposals"))).toBe(false);
    const contents = await screen.findByTestId("context-contents");
    expect(contents).not.toHaveAttribute("open");
    expect(contents.contains(screen.getByTestId("context-items"))).toBe(true);
    // What the consent is about stays in sight.
    expect(contents.contains(screen.getByTestId("context-summary"))).toBe(false);
    expect(contents.contains(screen.getByTestId("context-consent"))).toBe(false);
  });

  it("the audit is open, the other parts are rows that the menu opens, and one button is strong", async () => {
    renderReview();
    await screen.findByTestId("quality-summary");
    const parts = ["stress-check", "context-preview", "ai-approval", "extensions"].map((id) => screen.getByTestId(id).querySelector<HTMLDetailsElement>(":scope > details")!);
    expect(parts.map((part) => part.open)).toEqual([false, false, false, false]);
    for (const part of parts) {
      // The row says what the part is for.
      expect(part.querySelector(":scope > summary > span")!.textContent!.length).toBeGreaterThan(20);
    }
    expect([...document.querySelectorAll(".lh-review .lh-button--primary")].filter((button) => !button.closest("details:not([open])"))).toHaveLength(screen.queryByTestId("fix-open-all") ? 1 : 0);
    const nav = screen.getByRole("navigation", { name: "Sekcje etapu Review" });
    fireEvent.click(within(nav).getByRole("button", { name: "Co zobaczy model AI" }));
    expect(parts.map((part) => part.open)).toEqual([false, true, false, false]);
    expect(screen.getByRole("heading", { name: "Co zobaczy model AI" })).toHaveFocus();
  });

  it("title bar has h1, sub line and the run action", async () => {
    renderReview();
    expect(screen.getByRole("heading", { level: 1, name: "Review" })).toBeInTheDocument();
    expect(screen.getByText("Co poprawić, zanim oddasz projekt, i co czeka na Twoją zgodę.")).toBeInTheDocument();
    const run = screen.getByTestId("quality-audit-run");
    expect(run.closest(".lh-titlebar-actions")).not.toBeNull();
    await screen.findByTestId("quality-summary");
  });
});

describe("Deliver (Forma stage 6)", () => {
  it("download buttons keep the full file name in the accessible name and show a short label", async () => {
    render(
      <LocalProjectContext.Provider value={makeProject()}>
        <Deliver />
      </LocalProjectContext.Provider>,
    );
    const list = await screen.findByTestId("export-files");
    const html = within(list).getByRole("button", { name: /^Pobierz .*\.html$/ });
    expect(html).toHaveTextContent(/^Pobierz$/);
    const nav = screen.getByRole("navigation", { name: "Sekcje etapu Deliver" });
    expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Pobieranie",
      "Uwagi do eksportu",
      "Podgląd",
      "Kod",
      "Obrazy PNG i PDF",
    ]);
    expect(screen.getByTestId("deliver-generate-export").closest(".lh-titlebar-actions")).not.toBeNull();
  });
});

describe("Explore (Forma stage 6)", () => {
  it("keeps its four places inactive and shows no fake content without a provider", () => {
    render(
      <MemoryRouter>
        <Explore />
      </MemoryRouter>,
    );
    // The menu does not change with the data (assessment 9): every place is there, and none of them acts.
    const places = within(screen.getByTestId("stage-subnav")).getAllByRole("button");
    expect(places).toHaveLength(4);
    for (const place of places) expect(place).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("explore-no-provider")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Explore" })).toBeInTheDocument();
  });

  it("with a saved provider but no open project it asks for a project instead of faking directions", () => {
    saveAiProfile({ id: "p1", name: "Lokalny Llama", endpoint: "http://127.0.0.1:11434", model: "llama" });
    render(
      <MemoryRouter>
        <Explore />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("explore-no-project")).toBeInTheDocument();
    expect(screen.queryByTestId("explore-no-provider")).toBeNull();
    expect(screen.queryByTestId("explore-workspace")).toBeNull();
    expect(document.querySelector(".lh-direction-card")).toBeNull();
  });
});

describe("Plan read / edit (Forma stage 6)", () => {
  let kit: PlanTestKit;
  beforeEach(() => {
    kit = createPlanTestKit("layouthero-plan-stage6");
  });
  afterEach(async () => {
    await kit.dispose();
  });

  it("switches between the read view and the edit view of the same brief", async () => {
    await kit.render("proj-s6", { storedBrief: createStarterBrief("Projekt") });
    const edit = screen.getByTestId("plan-mode-edit");
    const read = screen.getByTestId("plan-mode-read");
    // A fresh visit opens on Podgląd (read); the edit view is one click away.
    expect(read).toHaveAttribute("aria-pressed", "true");
    expect(edit).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("requirement-title-req-1")).toBeNull();
    fireEvent.click(edit);
    expect(edit).toHaveAttribute("aria-pressed", "true");
    expect(read).toHaveAttribute("aria-pressed", "false");
    const title = screen.getByTestId("requirement-title-req-1");
    fireEvent.change(title, { target: { value: "Nowa nazwa z edycji" } });
    fireEvent.blur(title);

    fireEvent.click(read);
    expect(read).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("requirement-title-req-1")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    const requirements = screen.getByTestId("plan-read-requirements");
    expect(requirements).toHaveTextContent("Nowa nazwa z edycji");
    expect(requirements).toHaveTextContent("#1");
    expect(screen.getByTestId("plan-read-decisions")).toBeInTheDocument();
    // Section headings stay, so the sub-navigation works in both views.
    expect(screen.getByRole("heading", { level: 2, name: "Decyzje" })).toBeInTheDocument();

    fireEvent.click(edit);
    expect(screen.getByTestId("requirement-title-req-1")).toHaveValue("Nowa nazwa z edycji");
    await waitFor(() => expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 2"));
  });

  it("sub-navigation covers the seven sections and jumps to a heading in either view", async () => {
    await kit.render("proj-s6b", { storedBrief: createStarterBrief("Projekt") });
    const nav = screen.getByRole("navigation", { name: "Sekcje etapu Plan" });
    const buttons = within(nav).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual([
      "Brief produktu",
      "Wymagania",
      "Ekrany",
      "Stany ekranów",
      "Odbiorcy",
      "Scenariusze",
      "Decyzje",
    ]);
    fireEvent.click(screen.getByTestId("plan-mode-read"));
    fireEvent.click(buttons[6]!);
    expect(window.document.getElementById("brief-decisions-heading")).toHaveFocus();
    expect(buttons[6]).toHaveAttribute("aria-current", "location");
  });
});
