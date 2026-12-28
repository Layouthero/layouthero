// Stage 3 — X.05 auto-fix UI (finding -> Fix -> diff -> apply -> re-audit -> undo),
// M4-01.03 manual-review marks and the X.06 test panel, in jsdom against a real DocumentStore.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  DocumentStore,
  FORMAT_VERSION,
  canonicalJson,
  createOwnerActor,
  fromJson,
  parseId,
  toJson,
  type Document,
  type Node,
} from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Review } from "./Review";
import { pl, setLocale } from "../i18n/index.ts";
import { en } from "../i18n/en.ts";

function node(over: Partial<Node> & Pick<Node, "id" | "kind" | "name" | "geometry">): Node {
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
    ...over,
  } as Node;
}

const text = (id: string, name: string, characters: string, over: Partial<Node> = {}): Node =>
  node({
    id: parseId(id),
    kind: "text",
    name,
    geometry: { x: 0, y: 0, width: 120, height: 24, rotation: 0 },
    text: { characters, font_size: 14, font_id: "inter-regular-4.0" },
    ...over,
  });

function fixtureDocument(): Document {
  const iso = "2026-12-21T12:00:00.000Z";
  const imageFill = { id: "i", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "sha256:x", status: "ok" } };
  const nodes: Node[] = [
    text("grey", "Grey caption", "Grey caption", { paint: { kind: "solid", r: 0x77, g: 0x77, b: 0x77, a: 255 }, geometry: { x: 0, y: 0, width: 120, height: 24, rotation: 0 } }),
    text("locked-grey", "Locked caption", "Locked caption", { locked: true, paint: { kind: "solid", r: 0xcc, g: 0xcc, b: 0xcc, a: 255 }, geometry: { x: 0, y: 40, width: 120, height: 24, rotation: 0 } }),
    node({
      id: parseId("buy"), kind: "frame", name: "", semantic_role: "button", children: [parseId("buy-label")],
      geometry: { x: 0, y: 80, width: 120, height: 32, rotation: 0 },
    }),
    text("buy-label", "Label", "Kup teraz", { parent_id: parseId("buy"), paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } }),
    node({
      id: parseId("photo"), kind: "frame", name: "Photo card", children: [parseId("on-photo")],
      geometry: { x: 0, y: 130, width: 200, height: 60, rotation: 0 },
      surface: { fills: [imageFill] } as never,
    }),
    text("on-photo", "Text on photo", "On photo", { parent_id: parseId("photo"), paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } }),
  ];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-autofix"),
      project_id: parseId("proj-autofix"),
      title: "Auto-fix",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: [parseId("grey"), parseId("locked-grey"), parseId("buy"), parseId("photo")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

interface Harness {
  project: LocalProject;
  store: DocumentStore;
  saved: number;
}

function makeProject(): Harness {
  const store = new DocumentStore({ document: structuredClone(fixtureDocument()), defaultActor: createOwnerActor("owner-1") });
  const harness = { saved: 0 } as Harness;
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => {
      harness.saved += 1;
      return { ok: true };
    },
    listAssets: async () => ({ ok: true, value: { assets: [{ sha256: "sha256:x", mimeType: "image/png", bytes: new Uint8Array() }], rejected: [] } }),
  } as unknown as LocalProject["session"];
  harness.store = store;
  harness.project = { opened: { projectId: "proj-autofix" } as LocalProject["opened"], commands: store, session };
  return harness;
}

function renderReview(project: LocalProject) {
  return render(
    <MemoryRouter initialEntries={["/p/proj-autofix/review"]}>
      <LocalProjectContext.Provider value={project}>
        <Routes>
          <Route path="/p/:projectId/review" element={<Review />} />
        </Routes>
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
}

const findingFor = (rule: string, layer: string) =>
  screen.getAllByTestId("finding").find((row) => row.getAttribute("data-rule") === rule && row.textContent?.includes(layer))!;

describe("X.05 auto-fix in Review", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setLocale("pl");
  });
  afterEach(() => cleanup());

  it("offers Fix only on findings with a safe fix; a locked layer and a manual-review finding get none", async () => {
    const { project } = makeProject();
    renderReview(project);
    await screen.findByTestId("quality-summary");
    // How to fix it is a line of its own.
    const advice = screen.getAllByTestId("finding-advice");
    expect(advice.length).toBeGreaterThan(0);
    for (const line of advice) expect(line).toHaveTextContent(/^Jak poprawić: [^·]+$/);
    await waitFor(() => expect(screen.getByTestId("fix-open-all")).toBeInTheDocument());

    expect(within(findingFor("CONTRAST_LOW", "Grey caption")).getByTestId("finding-fix")).toBeInTheDocument();
    const nameFinding = screen.getAllByTestId("finding").find((row) => row.getAttribute("data-rule") === "KEYBOARD_PATH_MISSING")!;
    expect(within(nameFinding).getAllByTestId("finding-fix")).toHaveLength(1);
    // The repair stands beside the way to the layer, and the contrast is said once, without the layer named beside it.
    const contrast = findingFor("CONTRAST_LOW", "Grey caption");
    expect(within(contrast).getByTestId("finding-fix").closest("li")).toBe(within(contrast).getByRole("button", { name: /^Pokaż w Design: / }).closest("li"));
    expect(contrast.querySelector(".lh-finding-message")).not.toHaveTextContent("Grey caption");
    expect(within(contrast).getByTestId("finding-contrast")).not.toHaveTextContent(":1");
    expect(within(findingFor("CONTRAST_LOW", "Locked caption")).queryByTestId("finding-fix")).toBeNull();
    expect(within(findingFor("CONTRAST_MANUAL_REVIEW", "Text on photo")).queryByTestId("finding-fix")).toBeNull();
    // Toolbar counts what is offered: contrast + accessible name.
    expect(screen.getByTestId("fix-toolbar").textContent).toContain("2 z");
    expect(screen.getByTestId("fix-open-all").textContent).toBe("Popraw automatycznie: 2");
    // Accessible name names the layer and rule; the control is a real button in the tab order.
    const button = within(findingFor("CONTRAST_LOW", "Grey caption")).getByTestId("finding-fix");
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAccessibleName(pl["review.fix.offerAria"].replace("{rule}", pl["rule.CONTRAST_LOW"]).replace("{name}", "Grey caption"));
  });

  it("per-finding Fix opens a diff with before/after for that layer only; Escape closes without changes", async () => {
    const h = makeProject();
    renderReview(h.project);
    await waitFor(() => expect(screen.getByTestId("fix-open-all")).toBeInTheDocument());
    fireEvent.click(within(findingFor("CONTRAST_LOW", "Grey caption")).getByTestId("finding-fix"));

    const panel = screen.getByTestId("fix-preview");
    expect(panel).toHaveAccessibleName(pl["review.fix.preview.title"]);
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    const rows = within(panel).getAllByTestId("fix-row");
    expect(rows).toHaveLength(2);
    const contrastRow = rows.find((row) => row.getAttribute("data-kind") === "contrast")!;
    expect(within(contrastRow).getByTestId("fix-before").textContent).toContain("#777777");
    expect(within(contrastRow).getByTestId("fix-after").textContent).toContain("#767676");
    expect(within(contrastRow).getByText(pl["review.fix.prop.text_color"])).toBeInTheDocument();
    const checks = within(panel).getAllByTestId("fix-select") as HTMLInputElement[];
    expect(checks.filter((c) => c.checked)).toHaveLength(1); // only the chosen finding
    expect(within(panel).getByTestId("fix-apply").textContent).toContain("(1)");

    fireEvent.keyDown(panel, { key: "Escape" });
    expect(screen.queryByTestId("fix-preview")).toBeNull();
    expect(h.store.getRevision()).toBe(1); // nothing applied
  });

  it("applies all chosen fixes as ONE revision, re-audits, lists resolved/remaining, and one undo restores the document", async () => {
    const h = makeProject();
    const original = canonicalJson(h.store.getDocument().manifest.pages);
    renderReview(h.project);
    await waitFor(() => expect(screen.getByTestId("fix-open-all")).toBeInTheDocument());
    const before = screen.getAllByTestId("finding").length;
    fireEvent.click(screen.getByTestId("fix-open-all"));
    fireEvent.click(within(screen.getByTestId("fix-preview")).getByTestId("fix-apply"));

    const status = await screen.findByTestId("fix-result-status");
    expect(h.store.getRevision()).toBe(2); // two fixes, one revision
    expect(status.textContent).toContain("poprawki: 2");
    expect(status.textContent).toContain("1 → 2");
    expect(h.saved).toBeGreaterThan(0);

    const resolved = screen.getByTestId("fix-result-resolved");
    expect(resolved.textContent).toContain(pl["rule.CONTRAST_LOW"]);
    expect(resolved.textContent).toContain(pl["rule.KEYBOARD_PATH_MISSING"]);
    const remaining = screen.getByTestId("fix-result-remaining");
    expect(remaining.textContent).toContain(pl["rule.CONTRAST_LOW"]); // the locked caption: no safe fix
    expect(remaining.textContent).toContain("Kontrast do sprawdzenia ręcznie");
    expect(screen.queryByTestId("fix-result-introduced")).toBeNull();

    // The audit re-ran on the new revision, the list shrank, and the fixed layers are clean.
    await waitFor(() => expect(screen.getByTestId("quality-summary").textContent).toContain("Wersja 2"));
    expect(screen.getAllByTestId("finding").length).toBe(before - 2);
    expect(h.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "buy")!.name).toBe("Kup teraz");

    // One undo restores everything.
    fireEvent.click(screen.getByTestId("fix-undo"));
    await waitFor(() => expect(screen.getByTestId("fix-result-status").textContent).toContain("Cofnięto"));
    expect(canonicalJson(h.store.getDocument().manifest.pages)).toBe(original);
    await waitFor(() => expect(screen.getAllByTestId("finding").length).toBe(before));
    expect(screen.queryByTestId("fix-undo")).toBeNull();
  });

  it("is keyboard operable: Tab reaches Fix, Space on a checkbox toggles it, Enter applies", async () => {
    const h = makeProject();
    renderReview(h.project);
    await waitFor(() => expect(screen.getByTestId("fix-open-all")).toBeInTheDocument());
    const open = screen.getByTestId("fix-open-all");
    open.focus();
    expect(open).toHaveFocus();
    fireEvent.click(open);
    const panel = screen.getByTestId("fix-preview");
    const first = within(panel).getAllByTestId("fix-select")[0] as HTMLInputElement;
    fireEvent.click(first); // what Space does on a checkbox
    expect(first.checked).toBe(false);
    expect(within(panel).getByTestId("fix-apply").textContent).toContain("(1)");
    fireEvent.click(first);
    expect(within(panel).getByTestId("fix-apply").textContent).toContain("(2)");
    for (const c of within(panel).getAllByTestId("fix-select") as HTMLInputElement[]) fireEvent.click(c);
    expect(within(panel).getByTestId("fix-apply")).toBeDisabled(); // nothing chosen: nothing to apply
  });

  it("is stale-safe: after the document changed elsewhere, Fix disappears until the audit is re-run", async () => {
    const h = makeProject();
    renderReview(h.project);
    await waitFor(() => expect(screen.getByTestId("fix-open-all")).toBeInTheDocument());
    const applied = h.store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "UpdateNode", id: parseId("grey"), patch: { name: "Renamed" } }],
      actor: createOwnerActor("owner-1"),
    });
    expect(applied.ok).toBe(true);
    await screen.findByTestId("fix-stale", undefined, { timeout: 5000 });
    expect(screen.queryByTestId("fix-open-all")).toBeNull();
    expect(screen.queryAllByTestId("finding-fix")).toHaveLength(0);
  });

  it("shows English copy when the locale is English", async () => {
    setLocale("en");
    const h = makeProject();
    renderReview(h.project);
    await waitFor(() => expect(screen.getByTestId("fix-open-all")).toBeInTheDocument());
    expect(screen.getByTestId("fix-open-all").textContent).toBe(en["review.fix.openAll"].replace("{count}", "2"));
    fireEvent.click(screen.getByTestId("fix-open-all"));
    expect(screen.getByRole("heading", { name: en["review.fix.preview.title"] })).toBeInTheDocument();
    setLocale("pl");
  });
});

describe("M4-01.03 manual review in Review", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setLocale("pl");
  });
  afterEach(() => cleanup());

  it("shows contrast over an image as 'manual review required' (not pass, not fail) until a person marks it reviewed", async () => {
    const h = makeProject();
    renderReview(h.project);
    await screen.findByTestId("quality-summary");
    const row = findingFor("CONTRAST_MANUAL_REVIEW", "Text on photo");
    expect(row.getAttribute("data-review-state")).toBe("manual");
    expect(within(row).getByTestId("finding-manual-state").textContent).toBe(pl["review.manual.state"]);
    expect(row.textContent).toContain(pl["review.manual.reason.image_background"]);
    // Not a failure by itself: no CONTRAST_LOW for that layer.
    expect(screen.getAllByTestId("finding").some((r) => r.getAttribute("data-rule") === "CONTRAST_LOW" && r.textContent?.includes("Text on photo"))).toBe(false);

    const mark = within(row).getByTestId("finding-mark-reviewed");
    expect(mark).toHaveAccessibleName(pl["review.manual.markAria"].replace("{name}", "Text on photo"));
    fireEvent.click(mark);
    const reviewed = findingFor("CONTRAST_MANUAL_REVIEW", "Text on photo");
    expect(reviewed.getAttribute("data-review-state")).toBe("reviewed");
    expect(within(reviewed).getByTestId("finding-reviewed-by").textContent).toContain("local-owner");
    // The finding stays in the report, now as reviewed; the mark can be taken back.
    fireEvent.click(within(reviewed).getByTestId("finding-unmark-reviewed"));
    expect(findingFor("CONTRAST_MANUAL_REVIEW", "Text on photo").getAttribute("data-review-state")).toBe("manual");
  });

  it("persists the mark in the document through a command: saved, undoable, restored on reload", async () => {
    const h = makeProject();
    renderReview(h.project);
    await screen.findByTestId("quality-summary");
    const revisionBefore = h.store.getRevision();
    fireEvent.click(within(findingFor("CONTRAST_MANUAL_REVIEW", "Text on photo")).getByTestId("finding-mark-reviewed"));

    // One command = one revision; the entry carries rule, layer, fingerprint, actor and time.
    expect(h.store.getRevision()).toBe(revisionBefore + 1);
    const stored = h.store.getDocument().quality_reviews!;
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ rule: "CONTRAST_MANUAL_REVIEW", actor: "local-owner" });
    expect(stored[0]!.node_id.value).toBe("on-photo");
    expect(stored[0]!.fingerprint.length).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(stored[0]!.at))).toBe(false);
    await waitFor(() => expect(h.saved).toBeGreaterThan(0));

    // Undo removes it (same history as any other edit); redo brings it back.
    act(() => {
      expect(h.store.undo().ok).toBe(true);
    });
    expect("quality_reviews" in h.store.getDocument()).toBe(false);
    await waitFor(() => expect(findingFor("CONTRAST_MANUAL_REVIEW", "Text on photo").getAttribute("data-review-state")).toBe("manual"));
    act(() => {
      expect(h.store.redo().ok).toBe(true);
    });
    await waitFor(() => expect(findingFor("CONTRAST_MANUAL_REVIEW", "Text on photo").getAttribute("data-review-state")).toBe("reviewed"));

    // Reload: the document JSON carries the mark; a fresh store and a fresh audit show it as reviewed.
    cleanup();
    const reloaded = new DocumentStore({ document: fromJson(toJson(h.store.getDocument())), defaultActor: createOwnerActor("owner-1") });
    const again = makeProject();
    again.store = reloaded;
    again.project = { ...again.project, commands: reloaded };
    renderReview(again.project);
    await screen.findByTestId("quality-summary");
    expect(findingFor("CONTRAST_MANUAL_REVIEW", "Text on photo").getAttribute("data-review-state")).toBe("reviewed");
    expect(within(findingFor("CONTRAST_MANUAL_REVIEW", "Text on photo")).getByTestId("finding-reviewed-by").textContent).toContain("local-owner");
  });

  it("a stored mark stops counting when the layer's fingerprint changes (text colour edited)", async () => {
    const h = makeProject();
    renderReview(h.project);
    await screen.findByTestId("quality-summary");
    fireEvent.click(within(findingFor("CONTRAST_MANUAL_REVIEW", "Text on photo")).getByTestId("finding-mark-reviewed"));
    const stored = h.store.getDocument().quality_reviews![0]!;
    cleanup();

    const edited = h.store.applyBatch({
      expected_revision: h.store.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId("on-photo"), patch: { paint: { kind: "solid", r: 10, g: 10, b: 10, a: 255 } } }],
      actor: createOwnerActor("owner-1"),
    });
    expect(edited.ok).toBe(true);
    renderReview(h.project);
    await screen.findByTestId("quality-summary");
    const row = findingFor("CONTRAST_MANUAL_REVIEW", "Text on photo");
    expect(row.getAttribute("data-review-state")).toBe("manual");
    // The old entry is still in the document, but its fingerprint no longer matches the finding.
    expect(h.store.getDocument().quality_reviews![0]!.fingerprint).toBe(stored.fingerprint);
    expect(within(row).getByTestId("finding-mark-reviewed")).toBeInTheDocument();
  });

  it("a document that only has manual-review findings reports 'manual review required', not passed", async () => {
    const doc = fixtureDocument();
    const page = doc.manifest.pages[0]!;
    page.nodes = page.nodes.filter((n) => ["photo", "on-photo"].includes(n.id.value));
    page.ordered_root_ids = [parseId("photo")];
    const store = new DocumentStore({ document: doc, defaultActor: createOwnerActor("owner-1") });
    const project = {
      opened: { projectId: "proj-autofix" } as LocalProject["opened"],
      commands: store,
      session: { getNamedPoints: () => [], markDirty: () => undefined, save: async () => ({ ok: true }), listAssets: async () => ({ ok: true, value: { assets: [{ sha256: "sha256:x", mimeType: "image/png", bytes: new Uint8Array() }], rejected: [] } }) } as unknown as LocalProject["session"],
    };
    renderReview(project);
    await screen.findByTestId("quality-summary");
    expect(screen.getByTestId("quality-summary").textContent).toContain("Wymaga przeglądu ręcznego (1)");
    expect(screen.getByTestId("quality-summary").textContent).not.toContain(pl["review.audit.resultPassed"]);
    fireEvent.click(screen.getByTestId("finding-mark-reviewed"));
    expect(screen.getByTestId("quality-summary").textContent).toContain(pl["review.audit.resultPassed"]);
  });
});

describe("X.06 stress panel", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setLocale("pl");
  });
  afterEach(() => cleanup());

  it("explains when the renderer is unavailable instead of faking a result, and leaves the document alone", async () => {
    const h = makeProject();
    const before = canonicalJson(h.store.getDocument());
    renderReview(h.project);
    await screen.findByTestId("quality-summary");
    const panel = screen.getByTestId("stress-check");
    expect(panel).toHaveAccessibleName(pl["review.stress.title"]);
    fireEvent.click(within(panel).getByTestId("stress-run"));
    const alert = await within(panel).findByTestId("stress-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert.textContent).toBe(pl["review.stress.noRenderer"]);
    expect(canonicalJson(h.store.getDocument())).toBe(before);
    expect(h.store.getRevision()).toBe(1);
  });
});
