import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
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
    ...(overrides.token_bindings !== undefined ? { token_bindings: overrides.token_bindings } : {}),
    ...overrides,
  };
}

function makeDeliverDocument(): Document {
  const iso = "2026-12-19T12:00:00.000Z";
  const frame = makeNode({
    id: parseId("frame-1"),
    kind: "frame",
    name: "Frame 1",
    geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
    children: [parseId("text-1")],
  });
  const text = makeNode({
    id: parseId("text-1"),
    kind: "text",
    name: "Heading",
    parent_id: parseId("frame-1"),
    geometry: { x: 16, y: 16, width: 240, height: 40, rotation: 0 },
    text: { characters: "Deliver heading", font_size: 20, font_id: "inter-regular-4.0" },
  });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-deliver-test"),
      project_id: parseId("proj-deliver-test"),
      title: "Deliver Test",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [frame, text],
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

function makeProject(
  document: Document,
  listAssets: () => Promise<{ ok: true; value: { assets: never[]; rejected: [] } } | { ok: false; error: { code: string; message: string } }>,
): LocalProject {
  const commands = new DocumentStore({
    document: structuredClone(document),
    defaultActor: createOwnerActor("owner-1"),
  });
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => ({ ok: true }),
    listAssets,
  } as unknown as LocalProject["session"];
  return {
    opened: { projectId: "proj-deliver-test" } as LocalProject["opened"],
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

const okAssets = async () => ({ ok: true as const, value: { assets: [] as never[], rejected: [] as [] } });

describe("Deliver export wiring (M4-02 / M4-03 / M4-06)", () => {
  it("generates HTML/CSS/TSX, handoff JSON and .lhproj files and downloads them locally", async () => {
    const originalCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const originalRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    const blobs: Blob[] = [];
    const revoked: string[] = [];
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: (blob: Blob) => {
        blobs.push(blob);
        return `blob:deliver-${blobs.length}`;
      },
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: (url: string) => {
        revoked.push(url);
      },
    });
    const clicks: HTMLAnchorElement[] = [];
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function () {
        clicks.push(this as HTMLAnchorElement);
      });

    const project = makeProject(makeDeliverDocument(), okAssets);
    const view = renderDeliver(project);
    try {
      await screen.findByTestId("export-files");
      expect(screen.getByTestId("deliver-status").textContent).toBe(
        "Eksport gotowy: wersja 1 · plików: 10",
      );
      const inspect = screen.getByTestId("deliver-inspect").textContent ?? "";
      expect(inspect).toContain("Deliver Test");
      expect(inspect).toContain("Wersja1");
      expect(inspect).toContain("Gotowe");
      expect(inspect).toContain("Zasoby0");

      const paths = Array.from(
        screen.getByTestId("export-files").querySelectorAll<HTMLElement>("[data-path]"),
      ).map((node) => node.dataset.path);
      // What people take away comes first, the single files after it.
      expect(paths).toEqual([
        "Deliver-Test-web-bundle.zip",
        "Deliver-Test-react-project.zip",
        "Deliver-Test-tailwind.zip",
        "Deliver-Test-handoff-rev1.json",
        "Deliver-Test.lhproj",
        "index.html",
        "index.css",
        "Document-doc-deliver-test.tsx",
        "Document-doc-deliver-test.react.css",
        "manifest.json",
      ]);
      expect(screen.getByTestId("export-file-lhproj")).toBeInTheDocument();
      // The text layer names Inter, and the exported files do not contain the font: exactly that is said.
      const findings = screen.getAllByTestId("deliver-diagnostic");
      expect(findings.map((item) => item.dataset.rule)).toEqual(["FONT_NOT_EMBEDDED"]);
      expect(findings[0]!.dataset.severity).toBe("info");

      fireEvent.click(
        screen.getByRole("button", { name: "Pobierz index.html" }),
      );
      expect(clicks).toHaveLength(1);
      expect(clicks[0]!.download).toBe("index.html");
      expect(clicks[0]!.href).toBe("blob:deliver-1");
      expect(blobs[0]).toBeInstanceOf(Blob);
      expect(blobs[0]!.type).toBe("text/html;charset=utf-8");
      expect(blobs[0]!.size).toBeGreaterThan(0);

      fireEvent.click(screen.getByRole("button", { name: "Pobierz Deliver-Test.lhproj" }));
      await waitFor(() => expect(clicks).toHaveLength(2));
      expect(clicks[1]!.download).toBe("Deliver-Test.lhproj");
      expect(blobs[1]).toBeInstanceOf(Blob);
      expect(blobs[1]!.type).toBe("application/octet-stream");
      expect(blobs[1]!.size).toBeGreaterThan(0);
      // Taken back at once, a download that has not begun yet would be lost (support/saveFile.test).
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(revoked).toEqual([]);

      // Download failure is reported without dropping the generated file list.
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        value: () => {
          throw new Error("blob URL blocked");
        },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Pobierz index.css" }),
      );
      await waitFor(() =>
        expect(screen.getByTestId("deliver-download-error").textContent).toContain(
          "Nie udało się pobrać pliku index.css: blob URL blocked",
        ),
      );
      expect(screen.getByTestId("export-files")).toBeInTheDocument();
    } finally {
      clickSpy.mockRestore();
      if (originalCreate) Object.defineProperty(URL, "createObjectURL", originalCreate);
      else Reflect.deleteProperty(URL, "createObjectURL");
      if (originalRevoke) Object.defineProperty(URL, "revokeObjectURL", originalRevoke);
      else Reflect.deleteProperty(URL, "revokeObjectURL");
      view.unmount();
    }
  });

  it("shows loading then reports an initial asset error with no files, and recovers on retry", async () => {
    let resolveAssets: ((value: unknown) => void) | undefined;
    const listAssets = vi
      .fn<() => Promise<unknown>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveAssets = resolve;
          }),
      )
      .mockResolvedValue({ ok: true, value: { assets: [], rejected: [] } });
    const project = makeProject(makeDeliverDocument(), listAssets as never);
    renderDeliver(project);

    expect(screen.getByTestId("deliver-loading")).toBeInTheDocument();
    expect(screen.getByTestId("export-empty").textContent).toContain("Generowanie plików eksportu");
    resolveAssets!({
      ok: false,
      error: { code: "VALIDATION", message: "asset store unavailable" },
    });
    await waitFor(() => expect(screen.getByTestId("deliver-error")).toBeInTheDocument());
    // The storage code is shown in Polish; the developer text is only inside the closed technical disclosure.
    expect(screen.getByTestId("deliver-error").textContent).toContain(
      "Nie udało się odczytać zasobów projektu: Nieprawidłowe dane projektu.",
    );
    expect(screen.getByTestId("deliver-error").querySelector("details")!.textContent).toContain("asset store unavailable");
    expect(screen.queryByTestId("export-files")).not.toBeInTheDocument();
    expect(screen.getByTestId("export-empty").textContent).toBe("Brak plików do pobrania.");

    fireEvent.click(screen.getByRole("button", { name: "Generuj eksport" }));
    await screen.findByTestId("export-files");
    expect(screen.queryByTestId("deliver-error")).not.toBeInTheDocument();
    expect(screen.getByTestId("deliver-status").textContent).toContain(
      "Eksport gotowy: wersja 1 · plików: 10",
    );
  });

  it("makes the files again after the project changed, and hands out no old ones meanwhile", async () => {
    const project = makeProject(makeDeliverDocument(), okAssets as never);
    renderDeliver(project);
    await screen.findByTestId("export-files");
    const downloads = () => [...screen.getByTestId("export-files").querySelectorAll<HTMLButtonElement>("button[data-download]")];
    expect(downloads().length).toBeGreaterThan(0);
    expect(downloads().every((button) => !button.disabled)).toBe(true);

    const changed = project.commands.applyBatch({ expected_revision: 1, operations: [{ kind: "UpdateNode", id: parseId("text-1"), patch: { name: "Renamed" } }] });
    expect(changed).toMatchObject({ ok: true });
    await waitFor(() => expect(downloads().every((button) => button.disabled)).toBe(true));
    expect(screen.getByTestId("deliver-status").textContent).not.toContain("Eksport gotowy");

    await waitFor(() => expect(screen.getByTestId("deliver-status").textContent).toContain("Eksport gotowy: wersja 2"), { timeout: 5000 });
    expect(downloads().every((button) => !button.disabled)).toBe(true);
  });

  it("makes the files once when the page opens", async () => {
    const listAssets = vi.fn(okAssets);
    renderDeliver(makeProject(makeDeliverDocument(), listAssets as never));
    await screen.findByTestId("export-files");
    const calls = listAssets.mock.calls.length;
    await new Promise((done) => setTimeout(done, 900));
    expect(listAssets.mock.calls.length).toBe(calls);
  });

  it("tries once for a changed project that cannot be exported, and leaves the older files for the taking", async () => {
    const listAssets = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ ok: true, value: { assets: [], rejected: [] } });
    const project = makeProject(makeDeliverDocument(), listAssets as never);
    renderDeliver(project);
    await screen.findByTestId("export-files");
    listAssets.mockResolvedValue({ ok: false, error: { code: "VALIDATION", message: "asset store unavailable" } });
    project.commands.applyBatch({ expected_revision: 1, operations: [{ kind: "UpdateNode", id: parseId("text-1"), patch: { name: "Renamed" } }] });
    await waitFor(() => expect(screen.getByTestId("deliver-error")).toBeInTheDocument(), { timeout: 5000 });
    const calls = listAssets.mock.calls.length;
    await new Promise((done) => setTimeout(done, 900));
    expect(listAssets.mock.calls.length).toBe(calls);
    expect([...screen.getByTestId("export-files").querySelectorAll<HTMLButtonElement>("button[data-download]")].every((button) => !button.disabled)).toBe(true);
  });

  it("keeps the last good bundle when regeneration fails", async () => {
    const listAssets = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ ok: true, value: { assets: [], rejected: [] } });
    const project = makeProject(makeDeliverDocument(), listAssets as never);
    renderDeliver(project);

    await screen.findByTestId("export-files");
    const pathsBefore = Array.from(
      screen.getByTestId("export-files").querySelectorAll<HTMLElement>("[data-path]"),
    ).map((node) => node.dataset.path);

    listAssets.mockResolvedValue({ ok: false, error: { code: "VALIDATION", message: "asset store unavailable" } });
    fireEvent.click(screen.getByRole("button", { name: "Odśwież pliki" }));
    await waitFor(() => expect(screen.getByTestId("deliver-error")).toBeInTheDocument());
    expect(screen.getByTestId("deliver-error").textContent).toContain("asset store unavailable");
    expect(screen.getByTestId("deliver-error").textContent).toContain(
      "Poprzedni poprawny zestaw plików pozostał dostępny.",
    );
    const pathsAfter = Array.from(
      screen.getByTestId("export-files").querySelectorAll<HTMLElement>("[data-path]"),
    ).map((node) => node.dataset.path);
    expect(pathsAfter).toEqual(pathsBefore);
    expect(screen.getByTestId("deliver-status").textContent).toContain(
      "Eksport gotowy: wersja 1 · plików: 10",
    );
  });
});

describe("prototype click links beside the web downloads", () => {
  const protoDoc = (links: Array<{ id: string; source: string; trigger?: string }>, extras: Partial<Node>[] = []): Document => {
    const document = makeDeliverDocument();
    const page = document.manifest.pages[0]!;
    const frame = page.nodes[0]!;
    const extraNodes = extras.map((over, index) => makeNode({
      id: parseId(`hot-${index + 1}`),
      kind: "rect",
      name: `Hot ${index + 1}`,
      parent_id: parseId("frame-1"),
      geometry: { x: 16, y: 60 + index * 24, width: 80, height: 20, rotation: 0 },
      ...over,
    }));
    frame.children = [...frame.children, ...extraNodes.map((node) => node.id)];
    page.nodes.push(...extraNodes);
    page.prototype = {
      links: links.map((link) => ({
        id: parseId(link.id),
        source_node_id: parseId(link.source),
        trigger: (link.trigger ?? "click") as "click",
        target_frame_id: parseId("frame-1"),
      })),
    };
    document.manifest.required_features = ["prototype.1"];
    return document;
  };

  it("says how many click links of the prototype are not on the website, and stays quiet at zero", async () => {
    const none = renderDeliver(makeProject(makeDeliverDocument(), okAssets));
    await screen.findByTestId("export-files");
    expect(screen.queryByTestId("deliver-prototype-off-site")).toBeNull();
    none.unmount();

    const three = protoDoc(
      [{ id: "l1", source: "hot-1" }, { id: "l2", source: "hot-2" }, { id: "l3", source: "hot-3" }],
      [{}, {}, {}],
    );
    const view = renderDeliver(makeProject(three, okAssets));
    await screen.findByTestId("export-files");
    expect(screen.getByTestId("deliver-prototype-off-site").textContent).toBe(
      "3 linki prototypu nie są w witrynie. Nadaj tym warstwom link, żeby tam trafiły.",
    );
    view.unmount();
  });

  it("does not count a prototype link on a layer that already has a site link, or on a private layer", async () => {
    const document = protoDoc(
      [
        { id: "l1", source: "hot-1" },
        { id: "l2", source: "hot-2" },
        { id: "l3", source: "hot-3" },
        { id: "l4", source: "hot-4", trigger: "hover" },
      ],
      [
        { link: { to: "https://example.org/" } },
        { semantic_role: "private" },
        {},
        {},
      ],
    );
    renderDeliver(makeProject(document, okAssets));
    await screen.findByTestId("export-files");
    expect(screen.getByTestId("deliver-prototype-off-site").textContent).toBe(
      "1 link prototypu nie jest w witrynie. Nadaj tej warstwie link, żeby tam trafił.",
    );
  });
});

