import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { resetLocaleCacheForTests, setLocale } from "../i18n/index.ts";
import { Deliver } from "./Deliver";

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
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
    ...overrides,
  };
}

function makeDocument(withPrivate: boolean): Document {
  const iso = "2026-12-19T12:00:00.000Z";
  const children: Node["id"][] = [parseId("text-1")];
  if (withPrivate) children.push(parseId("secret-text"), parseId("private-group"));
  const frame = makeNode({
    id: parseId("frame-1"),
    kind: "frame",
    name: "Frame 1",
    geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
    children,
  });
  const text = makeNode({
    id: parseId("text-1"),
    kind: "text",
    name: "Heading",
    parent_id: parseId("frame-1"),
    geometry: { x: 16, y: 16, width: 240, height: 40, rotation: 0 },
    text: { characters: "Deliver heading", font_size: 20, font_id: "inter-regular-4.0" },
  });
  const nodes: Node[] = [frame, text];
  if (withPrivate) {
    nodes.push(
      makeNode({
        id: parseId("secret-text"),
        kind: "text",
        name: "Secret heading",
        parent_id: parseId("frame-1"),
        semantic_role: "private",
        geometry: { x: 16, y: 80, width: 240, height: 40, rotation: 0 },
        text: { characters: "Top secret text", font_size: 20, font_id: "inter-regular-4.0" },
      }),
      makeNode({
        id: parseId("private-group"),
        kind: "frame",
        name: "Private group",
        parent_id: parseId("frame-1"),
        semantic_role: "confidential",
        geometry: { x: 16, y: 140, width: 100, height: 40, rotation: 0 },
        children: [parseId("inside-secret")],
      }),
      makeNode({
        id: parseId("inside-secret"),
        kind: "rect",
        name: "Inside secret",
        parent_id: parseId("private-group"),
        geometry: { x: 16, y: 140, width: 40, height: 20, rotation: 0 },
      }),
    );
  }
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-deliver-private"),
      project_id: parseId("proj-deliver-private"),
      title: "Deliver Private",
      created_at: iso,
      updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: [parseId("frame-1")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeProject(
  document: Document,
  listAssets: () => Promise<unknown> = async () => ({ ok: true, value: { assets: [], rejected: [] } }),
): LocalProject {
  const commands = new DocumentStore({ document: structuredClone(document), defaultActor: createOwnerActor("owner-1") });
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => ({ ok: true }),
    listAssets,
  } as unknown as LocalProject["session"];
  return {
    opened: { projectId: "proj-deliver-private" } as LocalProject["opened"],
    commands,
    session,
  };
}

function renderDeliver(project: LocalProject) {
  return render(
    <LocalProjectContext.Provider value={project}>
      <Deliver />
    </LocalProjectContext.Provider>,
  );
}

/** Every bundle download button except the .lhproj one, in the files view. */
function bundleButtonsExceptProject() {
  return Array.from(screen.getByTestId("export-files").querySelectorAll<HTMLButtonElement>("button[data-download]"))
    .filter((button) => !button.dataset.download!.endsWith(".lhproj"));
}

describe("Deliver page pager", () => {
  it("the next-page button shows only its arrow, no stray text", async () => {
    const document = makeDocument(false);
    const frame = makeNode({
      id: parseId("frame-2"),
      kind: "frame",
      name: "Frame 2",
      geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
    });
    document.manifest.pages.push({
      id: parseId("page-2"),
      name: "Page 2",
      nodes: [frame],
      ordered_root_ids: [parseId("frame-2")],
    });
    renderDeliver(makeProject(document));
    await screen.findByTestId("export-files");
    expect(screen.getByRole("button", { name: "Następna strona" }).textContent?.trim()).toBe("");
  });
});

/** The note of the files view: the one that stands after the facts (`deliver-inspect`), with the project-file sentence. */
function filesNote() {
  return screen.getByTestId("deliver-inspect").parentElement!.querySelector<HTMLElement>('[data-testid="private-layers"]')!;
}

describe("Deliver private layers in Export all and Assets", () => {
  it("leaves them and their names out until the switch of the note is on", async () => {
    const document = makeDocument(true);
    for (const node of document.manifest.pages[0]!.nodes) {
      if (node.id.value === "text-1" || node.id.value === "secret-text") node.export_settings = [{}];
    }
    renderDeliver(makeProject(document));
    await screen.findByTestId("export-files");
    const all = () => screen.getByTestId("export-all");
    const assets = () => screen.getByTestId("assets");
    expect(await within(all()).findByRole("button", { name: "Pokaż 1 plik", hidden: true })).toBeInTheDocument();
    await waitFor(() => expect(assets().textContent).toContain("Heading"));
    expect(assets().textContent).not.toContain("Secret heading");
    fireEvent.click(filesNote().querySelector('[data-testid="private-layers-include"]')!);
    expect(await within(all()).findByRole("button", { name: "Pokaż 2 pliki", hidden: true })).toBeInTheDocument();
    await waitFor(() => expect(assets().textContent).toContain("Secret heading"));
  });
});

describe("Deliver private layers note", () => {
  it("shows no note when nothing is private", async () => {
    renderDeliver(makeProject(makeDocument(false)));
    await screen.findByTestId("export-files");
    expect(screen.queryByTestId("private-layers")).not.toBeInTheDocument();
  });

  it("lists the left-out layers in Polish and flips the sentence with the choice", async () => {
    renderDeliver(makeProject(makeDocument(true)));
    const note = await waitFor(() => filesNote());
    expect(note.dataset.included).toBe("false");
    expect(note.textContent).toContain("Pominięto 2 warstwy oznaczone jako prywatne lub poufne.");
    expect(note.textContent).toContain("Secret heading");
    expect(note.textContent).toContain("Private group");
    expect(note.textContent).toContain("Page 1");
    expect(note.textContent).toContain("1 warstwa w środku");
    expect(note.textContent).toContain("Plik projektu LayoutHero zawsze zawiera cały projekt.");
    fireEvent.click(filesNote().querySelector('[data-testid="private-layers-include"]')!);
    await waitFor(() => expect(filesNote().dataset.included).toBe("true"));
    expect(filesNote().textContent).toContain(
      "W tych plikach są 2 warstwy oznaczone jako prywatne lub poufne.",
    );
  });

  it("says the same in English", async () => {
    setLocale("en");
    try {
      renderDeliver(makeProject(makeDocument(true)));
      const note = await waitFor(() => filesNote());
      expect(note.textContent).toContain("2 layers marked private or confidential are left out.");
      expect(note.textContent).toContain("The LayoutHero project file always holds the whole project.");
      fireEvent.click(note.querySelector('[data-testid="private-layers-include"]')!);
      await waitFor(() => expect(filesNote().dataset.included).toBe("true"));
      expect(filesNote().textContent).toContain(
        "2 layers marked private or confidential are in these files.",
      );
    } finally {
      localStorage.clear();
      resetLocaleCacheForTests();
    }
  });

  it("disables bundle downloads while a new choice is generating, and keeps them disabled after a failed run", async () => {
    // Until the gate closes, every read resolves at once; after that, reads hang until released.
    // (The page picture reads assets on its own, so only the gated reads are counted.)
    let gate = false;
    const hanging: Array<(value: unknown) => void> = [];
    const listAssets = vi.fn(() =>
      gate
        ? new Promise<unknown>((resolve) => hanging.push(resolve))
        : Promise.resolve({ ok: true, value: { assets: [], rejected: [] } }),
    );
    renderDeliver(makeProject(makeDocument(true), listAssets));
    await screen.findByTestId("export-files");
    gate = true;

    fireEvent.click(screen.getAllByTestId("private-layers-include")[0]!);
    // The new run is still going: no package of the other choice may be saved.
    await waitFor(() => expect(hanging.length).toBeGreaterThanOrEqual(1)); // the generate call is the first gated read
    const lhproj = screen
      .getByTestId("export-files")
      .querySelector<HTMLButtonElement>('button[data-download$=".lhproj"]')!;
    expect(lhproj.disabled).toBe(false);
    for (const button of bundleButtonsExceptProject()) expect(button.disabled).toBe(true);

    hanging[0]!({ ok: false, error: { code: "VALIDATION", message: "asset store unavailable" } });
    await screen.findByTestId("deliver-error");
    expect(lhproj.disabled).toBe(false);
    for (const button of bundleButtonsExceptProject()) expect(button.disabled).toBe(true);
  });

  it("drops the result of an overlapping run that finishes last", async () => {
    let gate = false;
    const hanging: Array<(value: unknown) => void> = [];
    const listAssets = vi.fn(() =>
      gate
        ? new Promise<unknown>((resolve) => hanging.push(resolve))
        : Promise.resolve({ ok: true, value: { assets: [], rejected: [] } }),
    );
    renderDeliver(makeProject(makeDocument(true), listAssets));
    await screen.findByTestId("export-files");
    gate = true;

    // Turn on, then off, before either run finishes.
    fireEvent.click(screen.getAllByTestId("private-layers-include")[0]!);
    fireEvent.click(screen.getAllByTestId("private-layers-include")[0]!);
    await waitFor(() => expect(hanging.length).toBeGreaterThanOrEqual(2)); // the two generate calls are the first two gated reads
    // The newer run (choice off) finishes first; the older one (choice on) then fails and must be dropped:
    // the bundle that stays is the one for the choice now shown, so downloads are enabled and no error shows.
    hanging[1]!({ ok: true, value: { assets: [], rejected: [] } });
    await waitFor(() => expect(bundleButtonsExceptProject()[0]?.disabled).toBe(false));
    hanging[0]!({ ok: false, error: { code: "VALIDATION", message: "asset store unavailable" } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId("deliver-error")).not.toBeInTheDocument();
    for (const button of bundleButtonsExceptProject()) expect(button.disabled).toBe(false);
  });
});
