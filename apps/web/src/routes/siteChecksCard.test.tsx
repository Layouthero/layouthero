import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../i18n/index.ts";
import { SITE_CHECK_RULES } from "@layouthero/export";
import { en } from "../i18n/en.ts";
import { pl } from "../i18n/pl.ts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { SiteChecksCard } from "./SiteChecksCard";

function makeNode(overrides: Partial<Node> & Pick<Node, "id" | "kind" | "name" | "geometry">): Node {
  return {
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [10000, 10000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    ...overrides,
  };
}

const geo = (x = 0, y = 0, width = 200, height = 40) => ({ x, y, width, height, rotation: 0 });

function documentOf(nodes: Node[], opts: { language?: string } = {}): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-checks"),
      project_id: parseId("proj-checks"),
      title: "Checks",
      created_at: "2026-12-19T12:00:00.000Z",
      updated_at: "2026-12-19T12:00:00.000Z",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.filter((n) => n.parent_id === null).map((n) => n.id) }],
      active_branch: null,
      revision: 1,
      ...(opts.language ? { language: opts.language } : {}),
    },
    tokens: [],
    components: [],
  };
}

function faultyDocument(): Document {
  const title = makeNode({ id: parseId("title"), kind: "text", name: "Title", geometry: geo(), text: { characters: "Hello", font_size: 20, font_id: "inter-regular-4.0" }, element: { tag: "h1" } });
  const bare = makeNode({ id: parseId("bare-pic"), kind: "image", name: "Bare picture", geometry: geo(0, 60) });
  const button = makeNode({ id: parseId("bare-button"), kind: "frame", name: "Bare button", geometry: geo(0, 120), element: { tag: "button" } });
  const link = makeNode({ id: parseId("word-link"), kind: "text", name: "Word link", geometry: geo(0, 180), text: { characters: "Read more", font_size: 16, font_id: "inter-regular-4.0" }, element: { tag: "a" } });
  return documentOf([title, bare, button, link]);
}

function rowByRule(rule: string) {
  return screen.getAllByTestId("site-check-row").find((r) => r.dataset.rule === rule)!;
}

function openFix(row: HTMLElement) {
  fireEvent.click(within(row).getByTestId("site-check-fix-toggle"));
}

function makeProject(document: Document): LocalProject {
  const commands = new DocumentStore({ document: structuredClone(document), defaultActor: createOwnerActor("owner-1") });
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => ({ ok: true }),
    listAssets: async () => ({ ok: true as const, value: { assets: [] as never[], rejected: [] as [] } }),
  } as unknown as LocalProject["session"];
  return { opened: { projectId: "proj-checks" } as LocalProject["opened"], commands, session };
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}{location.search}</output>;
}

function renderCard(project: LocalProject, document: Document) {
  return render(
    <MemoryRouter initialEntries={["/p/proj-checks/deliver"]}>
      <LocalProjectContext.Provider value={project}>
        <SiteChecksCard project={project} document={document} />
        <LocationProbe />
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
}

describe("SiteChecksCard", () => {
  beforeEach(() => setLocale("en"));
  it("summarises counts, groups rows by check and shows the sentence, page and layer by name", async () => {
    renderCard(makeProject(faultyDocument()), faultyDocument());
    await waitFor(() => expect(screen.getByTestId("site-checks-summary")).toBeInTheDocument());
    expect(screen.getByTestId("site-checks-summary").textContent).toContain("2 errors");
    expect(screen.getByTestId("site-checks-summary").textContent).toContain("2 notes");
    const rows = screen.getAllByTestId("site-check-row");
    expect(rows.map((row) => row.dataset.rule)).toEqual(
      expect.arrayContaining(["IMAGE_MISSING_ALT", "CONTROL_MISSING_NAME", "LINK_NO_ADDRESS", "LANGUAGE_NOT_CHOSEN"]),
    );
    const pictureRow = rows.find((row) => row.dataset.rule === "IMAGE_MISSING_ALT")!;
    expect(pictureRow.textContent).toContain("Bare picture");
    expect(pictureRow.textContent).toContain("Page 1");
    expect(pictureRow.textContent).not.toContain("bare-pic");
    const linkRow = rows.find((row) => row.dataset.rule === "LINK_NO_ADDRESS")!;
    expect(linkRow.dataset.level).toBe("note");
    expect(linkRow.textContent).toContain("links get addresses later");
  });

  it("keeps the list closed at first and opens it on demand", async () => {
    renderCard(makeProject(faultyDocument()), faultyDocument());
    const toggle = await screen.findByTestId("site-checks-toggle");
    const list = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle.textContent).toBe("Show the list");
    expect(list).toHaveAttribute("hidden");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle.textContent).toBe("Hide the list");
    expect(list).not.toHaveAttribute("hidden");
    expect(within(list).getAllByTestId("site-check-row").length).toBeGreaterThan(0);
    fireEvent.click(toggle);
    expect(list).toHaveAttribute("hidden");
  });

  it("Show opens Design at the layer and remembers the row to return to", async () => {
    renderCard(makeProject(faultyDocument()), faultyDocument());
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    const row = screen.getAllByTestId("site-check-row").find((r) => r.dataset.rule === "IMAGE_MISSING_ALT")!;
    fireEvent.click(row.querySelector('[data-testid="site-check-show"]')!);
    expect(screen.getByTestId("location").textContent).toContain("/design/page-1?node=bare-pic");
    expect(screen.getByTestId("location").textContent).toContain("from=checks");
  });

  it("opens the list at the row when the person comes back from Design", async () => {
    const first = renderCard(makeProject(faultyDocument()), faultyDocument());
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    fireEvent.click(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-show"));
    first.unmount();
    renderCard(makeProject(faultyDocument()), faultyDocument());
    await waitFor(() => expect(document.activeElement).toBe(rowByRule("IMAGE_MISSING_ALT")));
    expect(screen.getByTestId("site-checks-toggle")).toHaveAttribute("aria-expanded", "true");
  });

  it("dismisses with a reason through quality_reviews and brings it back", async () => {
    const project = makeProject(faultyDocument());
    const view = renderCard(project, faultyDocument());
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    const row = screen.getAllByTestId("site-check-row").find((r) => r.dataset.rule === "IMAGE_MISSING_ALT")!;
    fireEvent.click(row.querySelector('[data-testid="site-check-dismiss"]')!);
    fireEvent.click(screen.getByTestId("site-check-dismiss-confirm"));
    // The card counts from the live document, so feed it the store's new snapshot.
    view.rerender(
      <MemoryRouter initialEntries={["/p/proj-checks/deliver"]}>
        <LocalProjectContext.Provider value={project}>
          <SiteChecksCard project={project} document={project.commands.getSnapshot()} />
          <LocationProbe />
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByTestId("site-checks-dismissed")).toBeInTheDocument());
    expect(project.commands.getSnapshot().quality_reviews).toHaveLength(1);
    expect(screen.getByTestId("site-checks-dismissed").textContent).toContain("Bare picture");
    fireEvent.click(screen.getByTestId("site-check-restore"));
    view.rerender(
      <MemoryRouter initialEntries={["/p/proj-checks/deliver"]}>
        <LocalProjectContext.Provider value={project}>
          <SiteChecksCard project={project} document={project.commands.getSnapshot()} />
          <LocationProbe />
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.queryByTestId("site-checks-dismissed")).not.toBeInTheDocument());
    expect(project.commands.getSnapshot().quality_reviews ?? []).toHaveLength(0);
  });

  it("disables Apply until there is something to write, for pictures and names alike", async () => {
    renderCard(makeProject(faultyDocument()), faultyDocument());
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("IMAGE_MISSING_ALT"));
    const pictureApply = within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-apply");
    expect(pictureApply).toBeDisabled();
    fireEvent.change(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-alt"), { target: { value: "   " } });
    expect(pictureApply).toBeDisabled();
    fireEvent.click(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-decorative"));
    expect(pictureApply).toBeEnabled();
    fireEvent.click(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-decorative"));
    fireEvent.change(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-alt"), { target: { value: "A lake" } });
    expect(pictureApply).toBeEnabled();
    openFix(rowByRule("CONTROL_MISSING_NAME"));
    const nameApply = within(rowByRule("CONTROL_MISSING_NAME")).getByTestId("site-check-fix-apply");
    expect(nameApply).toBeDisabled();
    fireEvent.change(within(rowByRule("CONTROL_MISSING_NAME")).getByTestId("site-check-fix-name"), { target: { value: "Open" } });
    expect(nameApply).toBeEnabled();
    openFix(rowByRule("LANGUAGE_NOT_CHOSEN"));
    expect(within(rowByRule("LANGUAGE_NOT_CHOSEN")).getByTestId("site-check-fix-apply")).toBeEnabled();
  });

  it("opens one Fix form at a time, closes it with Dismiss and Escape, and moves focus after Apply", async () => {
    const project = makeProject(faultyDocument());
    const view = renderCard(project, faultyDocument());
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    const pictureRow = rowByRule("IMAGE_MISSING_ALT");
    const pictureToggle = within(pictureRow).getByTestId("site-check-fix-toggle");
    expect(pictureToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(pictureRow).queryByTestId("site-check-fix-alt")).not.toBeInTheDocument();
    fireEvent.click(pictureToggle);
    expect(pictureToggle).toHaveAttribute("aria-expanded", "true");
    expect(within(pictureRow).getByTestId("site-check-fix-alt")).toBeInTheDocument();
    // Opening another Fix closes the first.
    const buttonRow = rowByRule("CONTROL_MISSING_NAME");
    fireEvent.click(within(buttonRow).getByTestId("site-check-fix-toggle"));
    expect(within(pictureRow).queryByTestId("site-check-fix-alt")).not.toBeInTheDocument();
    expect(within(buttonRow).getByTestId("site-check-fix-name")).toBeInTheDocument();
    // Dismiss closes the Fix form, and Fix closes Dismiss.
    fireEvent.click(within(buttonRow).getByTestId("site-check-dismiss"));
    expect(within(buttonRow).queryByTestId("site-check-fix-name")).not.toBeInTheDocument();
    expect(screen.getByTestId("site-check-dismiss-form")).toBeInTheDocument();
    fireEvent.click(within(buttonRow).getByTestId("site-check-fix-toggle"));
    expect(screen.queryByTestId("site-check-dismiss-form")).not.toBeInTheDocument();
    // Escape closes the form and gives the focus back to its button.
    const nameInput = within(buttonRow).getByTestId("site-check-fix-name");
    fireEvent.change(nameInput, { target: { value: "Open" } });
    fireEvent.keyDown(nameInput, { key: "Escape" });
    expect(within(buttonRow).queryByTestId("site-check-fix-name")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(within(buttonRow).getByTestId("site-check-fix-toggle"));
    // After a successful Apply the focus goes to the next row.
    fireEvent.click(pictureToggle);
    fireEvent.change(within(pictureRow).getByTestId("site-check-fix-alt"), { target: { value: "A lake at dawn" } });
    fireEvent.click(within(pictureRow).getByTestId("site-check-fix-apply"));
    view.rerender(
      <MemoryRouter initialEntries={["/p/proj-checks/deliver"]}>
        <LocalProjectContext.Provider value={project}>
          <SiteChecksCard project={project} document={project.commands.getSnapshot()} />
          <LocationProbe />
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(document.activeElement).toBe(rowByRule("CONTROL_MISSING_NAME")));
  });

  /** The card again with the document as the store holds it now, as the page does after a change. */
  const again = (view: ReturnType<typeof renderCard>, project: LocalProject) => view.rerender(
    <MemoryRouter initialEntries={["/p/proj-checks/deliver"]}>
      <LocalProjectContext.Provider value={project}>
        <SiteChecksCard project={project} document={project.commands.getSnapshot()} />
        <LocationProbe />
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
  const pictures = () => documentOf(["One", "Two", "Three"].map((name, i) => makeNode({ id: parseId(name), kind: "image", name, geometry: geo(0, i * 50) })), { language: "en" });
  const pictureRows = () => screen.queryAllByTestId("site-check-row").filter((row) => row.dataset.rule === "IMAGE_MISSING_ALT");
  const dismissRow = async (view: ReturnType<typeof renderCard>, project: LocalProject, row: HTMLElement) => {
    fireEvent.click(within(row).getByTestId("site-check-dismiss"));
    fireEvent.click(within(row).getByTestId("site-check-dismiss-confirm"));
    again(view, project);
  };

  it("has a name and a sentence for every rule it can list, in both languages", () => {
    const missing = SITE_CHECK_RULES.flatMap((rule) =>
      [`siteChecks.check.${rule}`, `siteChecks.sentence.${rule}`].flatMap((key) =>
        ([["en", en], ["pl", pl]] as const).filter(([, words]) => !(key in words)).map(([language]) => `${language} ${key}`)));
    expect(missing).toEqual([]);
  });

  it("counts what it lists and names the dismissed apart", async () => {
    const project = makeProject(pictures());
    const view = renderCard(project, pictures());
    await waitFor(() => expect(pictureRows()).toHaveLength(3));
    const summary = () => screen.getByTestId("site-checks-summary").textContent;
    expect(summary()).toContain("3 errors");
    expect(summary()).not.toContain("dismissed");
    await dismissRow(view, project, pictureRows()[0]!);
    await waitFor(() => expect(summary()).toContain("2 errors"));
    expect(summary()).toContain("Dismissed: 1.");
  });

  it("keeps the keyboard by the list after Dismiss and Restore: next row, row before, heading", async () => {
    const project = makeProject(pictures());
    const view = renderCard(project, pictures());
    await waitFor(() => expect(pictureRows()).toHaveLength(3));
    const named = (name: string) => pictureRows().find((row) => row.textContent!.includes(name))!;
    await dismissRow(view, project, named("Two"));
    await waitFor(() => expect(document.activeElement).toBe(named("Three")));
    await dismissRow(view, project, named("Three"));
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByTestId("site-check-row").filter((row) => !row.textContent!.includes("Three")).at(-1)));
    const gone = () => screen.getAllByTestId("site-check-row-dismissed");
    fireEvent.click(within(gone()[0]!).getByTestId("site-check-restore"));
    again(view, project);
    await waitFor(() => expect(document.activeElement).toBe(gone()[0]));
    fireEvent.click(within(gone()[0]!).getByTestId("site-check-restore"));
    again(view, project);
    await waitFor(() => expect(pictureRows()).toHaveLength(3));
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.testid).toBe("site-check-row"));
  });

  it("goes to the heading when the last finding is dismissed", async () => {
    const one = () => documentOf([
      makeNode({ id: parseId("title"), kind: "text", name: "Title", geometry: geo(), text: { characters: "Hello", font_size: 20, font_id: "inter-regular-4.0" }, element: { tag: "h1" } }),
      makeNode({ id: parseId("only"), kind: "image", name: "Only", geometry: geo(0, 60) }),
    ], { language: "en" });
    const project = makeProject(one());
    const view = renderCard(project, one());
    await waitFor(() => expect(pictureRows()).toHaveLength(1));
    await dismissRow(view, project, pictureRows()[0]!);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Site checks" })));
  });

  it("closes the dismiss form with Escape, from its button and from inside, and passes the key to nothing behind", async () => {
    let behind = 0;
    const view = renderCard(makeProject(faultyDocument()), faultyDocument());
    view.container.parentElement!.addEventListener("keydown", (event) => { if (event.key === "Escape") behind += 1; });
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    const row = rowByRule("IMAGE_MISSING_ALT");
    const button = within(row).getByTestId("site-check-dismiss");
    for (const from of [() => button, () => row.querySelector("select")!]) {
      fireEvent.click(button);
      expect(screen.getByTestId("site-check-dismiss-form")).toBeInTheDocument();
      fireEvent.keyDown(from(), { key: "Escape" });
      expect(screen.queryByTestId("site-check-dismiss-form")).not.toBeInTheDocument();
      await waitFor(() => expect(document.activeElement).toBe(button));
    }
    openFix(row);
    fireEvent.keyDown(within(row).getByTestId("site-check-fix-alt"), { key: "Escape" });
    expect(behind).toBe(0);
  });

  it("applies a fix with Enter in its field", async () => {
    const project = makeProject(faultyDocument());
    renderCard(project, faultyDocument());
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("IMAGE_MISSING_ALT"));
    const field = within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-alt");
    fireEvent.change(field, { target: { value: "A lake" } });
    fireEvent.keyDown(field, { key: "Enter" });
    const stored = () => project.commands.getSnapshot().manifest.pages[0]!.nodes.find((node) => node.id.value === "bare-pic")!.accessibility;
    expect(stored()).toEqual({ alt: "A lake" });
  });

  it("offers the language the inspector guesses", async () => {
    const polish = () => documentOf([makeNode({ id: parseId("t"), kind: "text", name: "Title", geometry: geo(), text: { characters: "Zażółć gęślą jaźń i więcej się nie da", font_size: 20, font_id: "inter-regular-4.0" }, element: { tag: "h1" } })]);
    const project = makeProject(polish());
    renderCard(project, polish());
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("LANGUAGE_NOT_CHOSEN"));
    expect(within(rowByRule("LANGUAGE_NOT_CHOSEN")).getByTestId("site-check-fix-language")).toHaveValue("pl");
  });

  it("shows 50 rows per check, then Show all", async () => {
    const nodes = Array.from({ length: 55 }, (_, i) =>
      makeNode({ id: parseId(`pic-${i}`), kind: "image", name: `Picture ${i}`, geometry: geo(0, i * 50) }));
    renderCard(makeProject(documentOf(nodes, { language: "en" })), documentOf(nodes, { language: "en" }));
    const pictureRows = () => screen.getAllByTestId("site-check-row").filter((row) => row.dataset.rule === "IMAGE_MISSING_ALT");
    await waitFor(() => expect(pictureRows()).toHaveLength(50));
    fireEvent.click(screen.getByTestId("site-checks-show-all"));
    expect(pictureRows()).toHaveLength(55);
  });

  it("fixes a picture with alt text, and undoes it in one step", async () => {
    const project = makeProject(faultyDocument());
    const view = renderCard(project, faultyDocument());
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("IMAGE_MISSING_ALT"));
    fireEvent.change(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-alt"), { target: { value: "A lake at dawn" } });
    fireEvent.click(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-apply"));
    expect(project.commands.getSnapshot().manifest.pages[0]!.nodes.find((n) => n.id.value === "bare-pic")!.accessibility).toMatchObject({ alt: "A lake at dawn" });
    expect(project.commands.undo().ok).toBe(true);
    expect(project.commands.getSnapshot().manifest.pages[0]!.nodes.find((n) => n.id.value === "bare-pic")!.accessibility).toBeUndefined();
    void view;
  });

  it("shows a refused fix in the row in plain words, and clears it on the next success", async () => {
    const locked = makeNode({ id: parseId("bare-pic"), kind: "image", name: "Bare picture", geometry: geo(0, 60), locked: true });
    const doc = documentOf([locked], { language: "en" });
    const project = makeProject(doc);
    const view = renderCard(project, doc);
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    fireEvent.click(screen.getByTestId("site-checks-toggle"));
    const row = rowByRule("IMAGE_MISSING_ALT");
    openFix(row);
    fireEvent.change(within(row).getByTestId("site-check-fix-alt"), { target: { value: "A lake at dawn" } });
    fireEvent.click(within(row).getByTestId("site-check-fix-apply"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The layer is locked. Unlock it to change it.");
    expect(alert.textContent).not.toContain("Node bare-pic is locked");
    expect(project.commands.getSnapshot().manifest.pages[0]!.nodes[0]!.accessibility).toBeUndefined();
    // Unlock through the store, then the same fix succeeds and the reason goes away.
    const unlocked = project.commands.applyBatch({
      expected_revision: project.commands.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId("bare-pic"), patch: { locked: false } }],
      actor: createOwnerActor("owner-1"),
    });
    expect(unlocked.ok).toBe(true);
    view.rerender(
      <MemoryRouter initialEntries={["/p/proj-checks/deliver"]}>
        <LocalProjectContext.Provider value={project}>
          <SiteChecksCard project={project} document={project.commands.getSnapshot()} />
          <LocationProbe />
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    fireEvent.change(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-alt"), { target: { value: "A lake at dawn" } });
    fireEvent.click(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-apply"));
    expect(project.commands.getSnapshot().manifest.pages[0]!.nodes[0]!.accessibility).toMatchObject({ alt: "A lake at dawn" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("marks a picture decorative instead of giving it alt text", async () => {
    const project = makeProject(faultyDocument());
    renderCard(project, faultyDocument());
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("IMAGE_MISSING_ALT"));
    fireEvent.click(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-decorative"));
    fireEvent.click(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-apply"));
    expect(project.commands.getSnapshot().manifest.pages[0]!.nodes.find((n) => n.id.value === "bare-pic")!.accessibility).toEqual({ decorative: true });
  });

  it("gives a bare button a name, and the language fix chooses a language", async () => {
    const project = makeProject(faultyDocument());
    renderCard(project, faultyDocument());
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("CONTROL_MISSING_NAME"));
    fireEvent.change(within(rowByRule("CONTROL_MISSING_NAME")).getByTestId("site-check-fix-name"), { target: { value: "Open" } });
    fireEvent.click(within(rowByRule("CONTROL_MISSING_NAME")).getByTestId("site-check-fix-apply"));
    expect(project.commands.getSnapshot().manifest.pages[0]!.nodes.find((n) => n.id.value === "bare-button")!.accessibility).toMatchObject({ label: "Open" });
    openFix(rowByRule("LANGUAGE_NOT_CHOSEN"));
    fireEvent.change(within(rowByRule("LANGUAGE_NOT_CHOSEN")).getByTestId("site-check-fix-language"), { target: { value: "pl" } });
    fireEvent.click(within(rowByRule("LANGUAGE_NOT_CHOSEN")).getByTestId("site-check-fix-apply"));
    expect(project.commands.getSnapshot().manifest.pages[0]!.language).toBe("pl");
  });

  it("fixes a skipped heading level, and copies a fix to the same layer on other screens", async () => {
    const h1 = makeNode({ id: parseId("h1"), kind: "text", name: "Top", geometry: geo(), text: { characters: "Top", font_size: 24, font_id: "inter-regular-4.0" }, element: { tag: "h1" } });
    const h4 = makeNode({ id: parseId("h4"), kind: "text", name: "Deep", geometry: geo(0, 60), text: { characters: "Deep", font_size: 16, font_id: "inter-regular-4.0" }, element: { tag: "h4" } });
    const doc = documentOf([h1, h4], { language: "en" });
    const project = makeProject(doc);
    const first = renderCard(project, doc);
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("HEADING_SKIPPED_LEVEL"));
    fireEvent.change(within(rowByRule("HEADING_SKIPPED_LEVEL")).getByTestId("site-check-fix-level"), { target: { value: "h2" } });
    fireEvent.click(within(rowByRule("HEADING_SKIPPED_LEVEL")).getByTestId("site-check-fix-apply"));
    expect(project.commands.getSnapshot().manifest.pages[0]!.nodes.find((n) => n.id.value === "h4")!.element).toMatchObject({ tag: "h2" });

    const picA = makeNode({ id: parseId("pic-a"), kind: "image", name: "Hero", geometry: geo() });
    const picB = makeNode({ id: parseId("pic-b"), kind: "image", name: "Hero", geometry: geo() });
    const twoPages: Document = {
      ...documentOf([picA], { language: "en" }),
      manifest: {
        ...documentOf([picA], { language: "en" }).manifest,
        pages: [
          { id: parseId("page-a"), name: "Screen / Desktop", nodes: [picA], ordered_root_ids: [picA.id] },
          { id: parseId("page-b"), name: "Screen / Phone", nodes: [picB], ordered_root_ids: [picB.id] },
        ],
      },
    };
    first.unmount();
    const project2 = makeProject(twoPages);
    renderCard(project2, twoPages);
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("IMAGE_MISSING_ALT"));
    await waitFor(() => expect(screen.getAllByTestId("site-check-fix-copy")).toHaveLength(1));
    fireEvent.change(screen.getAllByTestId("site-check-fix-alt")[0]!, { target: { value: "Hero picture" } });
    fireEvent.click(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-copy"));
    fireEvent.click(within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-apply"));
    const pages = project2.commands.getSnapshot().manifest.pages;
    expect(pages[0]!.nodes[0]!.accessibility).toMatchObject({ alt: "Hero picture" });
    expect(pages[1]!.nodes[0]!.accessibility).toMatchObject({ alt: "Hero picture" });
    expect(project2.commands.undo().ok).toBe(true);
    expect(project2.commands.getSnapshot().manifest.pages[0]!.nodes[0]!.accessibility).toBeUndefined();
  });

  it("says how many other layers a copy changes, and hides the choice for a private layer", async () => {
    const heroA = makeNode({ id: parseId("hero-a"), kind: "image", name: "Hero", geometry: geo() });
    const heroB = makeNode({ id: parseId("hero-b"), kind: "image", name: "Hero", geometry: geo() });
    const heroC = makeNode({ id: parseId("hero-c"), kind: "image", name: "Hero", geometry: geo() });
    const doc: Document = {
      ...documentOf([heroA], { language: "en" }),
      manifest: {
        ...documentOf([heroA], { language: "en" }).manifest,
        pages: [
          { id: parseId("page-a"), name: "Screen / Desktop", nodes: [heroA], ordered_root_ids: [heroA.id] },
          { id: parseId("page-b"), name: "Screen / Phone", nodes: [heroB, heroC], ordered_root_ids: [heroB.id, heroC.id] },
        ],
      },
    };
    const firstRender = renderCard(makeProject(doc), doc);
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("IMAGE_MISSING_ALT"));
    const copy = within(rowByRule("IMAGE_MISSING_ALT")).getByTestId("site-check-fix-copy");
    expect(copy.closest("label")?.textContent).toContain("Also on 2 layers named “Hero” on other pages");
    firstRender.unmount();

    const secretA = makeNode({ id: parseId("secret-a"), kind: "image", name: "Secret hero", geometry: geo(), semantic_role: "private" });
    const secretB = makeNode({ id: parseId("secret-b"), kind: "image", name: "Secret hero", geometry: geo() });
    const privateDoc: Document = {
      ...documentOf([secretA], { language: "en" }),
      manifest: {
        ...documentOf([secretA], { language: "en" }).manifest,
        pages: [
          { id: parseId("page-a"), name: "Screen / Desktop", nodes: [secretA], ordered_root_ids: [secretA.id] },
          { id: parseId("page-b"), name: "Screen / Phone", nodes: [secretB], ordered_root_ids: [secretB.id] },
        ],
      },
    };
    renderCard(makeProject(privateDoc), privateDoc);
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    const privateRow = rowByRule("IMAGE_MISSING_ALT");
    expect(privateRow.textContent).not.toContain("Secret hero");
    expect(privateRow.textContent).toContain("“Private layer” is a picture");
    expect(privateRow.innerHTML).not.toContain("secret-a\"");
    expect(within(privateRow).getByTestId("site-check-dismiss").getAttribute("aria-label")).not.toContain("secret");
    openFix(privateRow);
    expect(within(privateRow).queryByTestId("site-check-fix-copy")).not.toBeInTheDocument();
    expect(privateRow.textContent).not.toContain("Secret hero");
  });

  it("starts a skipped heading one level below where it jumps from, and a second h1 at h2", async () => {
    const h1 = makeNode({ id: parseId("h1"), kind: "text", name: "Top", geometry: geo(), text: { characters: "Top", font_size: 24, font_id: "inter-regular-4.0" }, element: { tag: "h1" } });
    const h2 = makeNode({ id: parseId("h2"), kind: "text", name: "Mid", geometry: geo(0, 60), text: { characters: "Mid", font_size: 18, font_id: "inter-regular-4.0" }, element: { tag: "h2" } });
    const h4 = makeNode({ id: parseId("h4"), kind: "text", name: "Deep", geometry: geo(0, 120), text: { characters: "Deep", font_size: 16, font_id: "inter-regular-4.0" }, element: { tag: "h4" } });
    const doc = documentOf([h1, h2, h4], { language: "en" });
    const skippedRender = renderCard(makeProject(doc), doc);
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("HEADING_SKIPPED_LEVEL"));
    expect(within(rowByRule("HEADING_SKIPPED_LEVEL")).getByTestId("site-check-fix-level")).toHaveValue("h3");
    skippedRender.unmount();

    const second = makeNode({ id: parseId("h1-b"), kind: "text", name: "Second", geometry: geo(0, 60), text: { characters: "Second", font_size: 24, font_id: "inter-regular-4.0" }, element: { tag: "h1" } });
    const twoH1 = documentOf([h1, second], { language: "en" });
    renderCard(makeProject(twoH1), twoH1);
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("HEADING_MULTIPLE_H1"));
    expect(within(rowByRule("HEADING_MULTIPLE_H1")).getByTestId("site-check-fix-level")).toHaveValue("h2");
  });

  describe("with the engine's boxes", () => {
    /** An engine that puts every layer at the corner and as large as the file says, at every width. */
    const engine = (over: Record<string, { width: number }> = {}): RustRenderer => ({
      projectShapes: (document: Document) => ({
        nodes: document.manifest.pages[0]!.nodes.map((node) => ({ id: node.id.value, x: 0, y: 0, width: over[node.id.value]?.width ?? node.geometry.width, height: node.geometry.height })),
      }),
      dispose: () => undefined,
    }) as unknown as RustRenderer;
    const column = (language: string | undefined, ...names: string[]) => documentOf([
      makeNode({ id: parseId("card"), kind: "frame", name: "Moss bowl card", geometry: geo(0, 0, 200, 200), children: names.map((name) => parseId(name)), layout: { kind: "column", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }),
      ...names.map((name) => makeNode({ id: parseId(name), kind: "text", name, parent_id: parseId("card"), geometry: geo(900, 0, 100, 20), text: { characters: name, font_size: 16, font_id: "inter-regular-4.0" } })),
    ], language ? { language } : {});
    const card = (project: LocalProject, document: Document, loadRenderer: () => Promise<RustRenderer>) => (
      <MemoryRouter><LocalProjectContext.Provider value={project}><SiteChecksCard project={project} document={document} loadRenderer={loadRenderer} /></LocalProjectContext.Provider></MemoryRouter>
    );
    const cut = () => screen.queryAllByTestId("site-check-row").filter((row) => row.dataset.rule === "TEXT_CLIPPED");

    it("waits for the boxes, then lists what is cut and names the layer around it", async () => {
      let ready!: (renderer: RustRenderer) => void;
      const doc = column("en", "short", "long");
      render(card(makeProject(doc), doc, () => new Promise((resolve) => { ready = resolve; })));
      await waitFor(() => expect(ready).toBeDefined());
      expect(screen.getByTestId("site-checks-loading")).toBeInTheDocument();
      ready(engine({ long: { width: 340 } }));
      await waitFor(() => expect(cut()).toHaveLength(1));
      expect(cut()[0]!.textContent).toContain("Layer: long, in Moss bowl card");
    });

    it("says nothing about cut text when the engine cannot be loaded", async () => {
      const doc = column("en", "short");
      render(card(makeProject(doc), doc, () => Promise.reject(new Error("no engine"))));
      await screen.findByTestId("site-checks-summary");
      expect(cut()).toHaveLength(0);
    });

    it("keeps the known cut text while the boxes after a change are on their way, without a gap in the list", async () => {
      const first = column(undefined, "short", "long");
      const project = makeProject(first);
      const waiting: Array<(renderer: RustRenderer) => void> = [];
      const load = () => new Promise<RustRenderer>((resolve) => { waiting.push(resolve); });
      const view = render(card(project, first, load));
      await waitFor(() => expect(waiting).toHaveLength(1));
      waiting[0]!(engine({ long: { width: 340 }, short: { width: 300 } }));
      await waitFor(() => expect(cut()).toHaveLength(2));
      // The language is chosen and one of the two layers is gone.
      view.rerender(card(project, column("en", "long"), load));
      await waitFor(() => expect(waiting).toHaveLength(2));
      expect(cut()).toHaveLength(1);
      expect(screen.queryAllByTestId("site-check-row").some((row) => row.dataset.rule === "LANGUAGE_NOT_CHOSEN")).toBe(false);
      waiting[1]!(engine());
      await waitFor(() => expect(cut()).toHaveLength(0));
    });

    it("still knows the row to return to when the boxes arrive after Show was pressed", async () => {
      const first = column(undefined, "long");
      const project = makeProject(first);
      const waiting: Array<(renderer: RustRenderer) => void> = [];
      const load = () => new Promise<RustRenderer>((resolve) => { waiting.push(resolve); });
      const view = render(card(project, first, load));
      await waitFor(() => expect(waiting).toHaveLength(1));
      waiting[0]!(engine({ long: { width: 340 } }));
      await waitFor(() => expect(cut()).toHaveLength(1));
      const changed = column(undefined, "long", "short");
      view.rerender(card(project, changed, load));
      await waitFor(() => expect(waiting).toHaveLength(2));
      fireEvent.click(within(cut()[0]!).getByTestId("site-check-show"));
      // Design is still on its way, and this list has its boxes.
      waiting[1]!(engine({ long: { width: 340 }, short: { width: 340 } }));
      await waitFor(() => expect(cut()).toHaveLength(2));
      view.unmount();
      render(card(project, changed, async () => engine({ long: { width: 340 } })));
      await waitFor(() => expect(document.activeElement).toBe(cut()[0]));
    });

    it("leaves the boxes of an older document aside", async () => {
      const waiting: Array<(renderer: RustRenderer) => void> = [];
      const load = () => new Promise<RustRenderer>((resolve) => { waiting.push(resolve); });
      const project = makeProject(column("en", "long"));
      const view = render(card(project, column("en", "long"), load));
      await waitFor(() => expect(waiting).toHaveLength(1));
      view.rerender(card(project, column("en", "long"), load));
      await waitFor(() => expect(waiting).toHaveLength(2));
      waiting[1]!(engine());
      await screen.findByTestId("site-checks-summary");
      waiting[0]!(engine({ long: { width: 340 } }));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(cut()).toHaveLength(0);
    });
  });

  it("does not call a layer without a name private", async () => {
    const doc = documentOf([makeNode({ id: parseId("pic"), kind: "image", name: "", geometry: geo() })], { language: "en" });
    renderCard(makeProject(doc), doc);
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    expect(rowByRule("IMAGE_MISSING_ALT").textContent).toContain("“unnamed layer” is a picture");
    expect(rowByRule("IMAGE_MISSING_ALT").textContent).toContain("Layer: unnamed layer");
  });

  it("names the languages in the fix, with the code after the name", async () => {
    renderCard(makeProject(faultyDocument()), faultyDocument());
    await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
    openFix(rowByRule("LANGUAGE_NOT_CHOSEN"));
    const options = within(rowByRule("LANGUAGE_NOT_CHOSEN")).getByTestId("site-check-fix-language").querySelectorAll("option");
    expect(options[0]?.textContent).toBe("English (en)");
    expect(options[1]?.textContent).toBe("Polish (pl)");
    expect(options[0]?.value).toBe("en");
  });

  it("keeps working when sessionStorage throws, and gives a reopened form a fresh state", async () => {
    const blocked = {
      getItem: () => { throw new DOMException("blocked", "SecurityError"); },
      setItem: () => { throw new DOMException("blocked", "SecurityError"); },
      removeItem: () => { throw new DOMException("blocked", "SecurityError"); },
      clear: () => undefined,
      key: () => null,
      length: 0,
    };
    vi.stubGlobal("sessionStorage", blocked);
    try {
      renderCard(makeProject(faultyDocument()), faultyDocument());
      await waitFor(() => expect(screen.getAllByTestId("site-check-row").length).toBeGreaterThan(0));
      const pictureRow = rowByRule("IMAGE_MISSING_ALT");
      openFix(pictureRow);
      fireEvent.change(within(pictureRow).getByTestId("site-check-fix-alt"), { target: { value: "A lake" } });
      // Show must not throw when the return key cannot be stored.
      fireEvent.click(within(pictureRow).getByTestId("site-check-show"));
      expect(screen.getByTestId("location").textContent).toContain("/design/page-1?node=bare-pic");
      // A reopened form starts empty: the typed words belonged to the previous opening.
      openFix(rowByRule("CONTROL_MISSING_NAME"));
      openFix(pictureRow);
      expect(within(pictureRow).getByTestId("site-check-fix-alt")).toHaveValue("");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("checks 5,000 layers under 200 ms", async () => {
    const nodes: Node[] = [];
    for (let i = 0; i < 500; i += 1) {
      const frame = makeNode({ id: parseId(`frame-${i}`), kind: "frame", name: `Frame ${i}`, geometry: geo(0, i * 50), children: Array.from({ length: 9 }, (_, j) => parseId(`cell-${i}-${j}`)) });
      nodes.push(frame);
      for (let j = 0; j < 9; j += 1) {
        nodes.push(makeNode({ id: parseId(`cell-${i}-${j}`), kind: "text", name: `Cell ${i}-${j}`, parent_id: frame.id, geometry: geo(0, 0, 100, 20), text: { characters: `Cell ${j}`, font_size: 16, font_id: "inter-regular-4.0" } }));
      }
    }
    const doc = documentOf(nodes, { language: "en" });
    renderCard(makeProject(doc), doc);
    await waitFor(() => expect(screen.getByTestId("site-checks-card").dataset.checksMs).toBeDefined());
    expect(Number(screen.getByTestId("site-checks-card").dataset.checksMs)).toBeLessThan(200);
  });
});
