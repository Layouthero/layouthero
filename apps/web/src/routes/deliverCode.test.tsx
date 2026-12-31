// D40: Deliver shows the generated code (same files as the download) with a file switcher,
// layer → code jump, copy, a line cap with "Show all", and keyboard access.
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DocumentStore, createOwnerActor } from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { buildExportBundle } from "../export/exportBundle";
import { projectFileName } from "../export/fileName";
import { makeInspectDocument } from "../test/exportDocFixture";
import { CODE_LINE_CAP, DeliverCodeInspector } from "./DeliverCodeInspector";
import { Deliver } from "./Deliver";
import { openDeliverPart } from "../test/deliverView.ts";

function makeProject(extra = 0): LocalProject {
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => ({ ok: true }),
    listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
  } as unknown as LocalProject["session"];
  return {
    opened: { projectId: "proj-inspect" } as LocalProject["opened"],
    commands: new DocumentStore({ document: makeInspectDocument(extra), defaultActor: createOwnerActor("owner-1") }),
    session,
  };
}

async function renderDeliver(project: LocalProject) {
  render(
    <LocalProjectContext.Provider value={project}>
      <Deliver />
    </LocalProjectContext.Provider>,
  );
  openDeliverPart("code");
  return screen.findByTestId("code-inspector");
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  vi.restoreAllMocks();
});

describe("D40 Deliver code inspection", () => {
  it("shows the exact text of the exported HTML, CSS and React files and switches between them", async () => {
    const project = makeProject();
    const built = await buildExportBundle(project.commands.getDocument(), project.session);
    if (!built.ok) throw new Error("export failed");
    const codeFiles = built.value.files.filter((file) => ["html", "css", "tsx"].includes(file.kind));
    expect(codeFiles).toHaveLength(4);

    await renderDeliver(project);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(codeFiles.map((file) => file.label ?? file.path));
    for (const file of codeFiles) {
      fireEvent.click(screen.getByRole("tab", { name: file.label ?? file.path }));
      expect(screen.getByTestId("code-viewer")).toHaveAttribute("data-path", file.path);
      const shown = Array.from(screen.getByTestId("code-viewer").querySelectorAll(".lh-code-text"))
        .map((row) => (row.textContent ?? "").replace(/\n$/, ""))
        .join("\n");
      expect(shown).toBe(file.text);
    }
    fireEvent.click(screen.getByTestId("code-tab-tsx"));
    expect(screen.getByTestId("code-viewer").querySelectorAll("[data-color=word], [data-color=tag]").length).toBeGreaterThan(5);
    expect(screen.getByTestId("code-scroll").tagName).toBe("DIV");
    expect(screen.getByTestId("code-scroll")).toHaveAttribute("tabindex", "0");
  });

  it("the React file has the name of the page on its tab and keeps its own name for the download", async () => {
    const project = makeProject();
    await renderDeliver(project);
    const page = project.commands.getDocument().manifest.pages[0]!.name;
    const tab = screen.getByTestId("code-tab-tsx");
    expect(tab.textContent).toBe(`${projectFileName(page)}.tsx`);
    expect(tab.title).toMatch(/^Document-.+\.tsx$/);
    expect(screen.getByRole("button", { name: `Pobierz ${tab.title}`, hidden: true })).toBeInTheDocument();
    // The name is whole on the tab; the row of tabs scrolls when there is no room.
    expect(tab.children).toHaveLength(0);
  });

  it("is keyboard accessible: roving tabs with arrows/Home/End and a focusable scroll region", async () => {
    await renderDeliver(makeProject());
    const [first, second, , last] = screen.getAllByRole("tab");
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(first).toHaveAttribute("tabindex", "0");
    expect(second).toHaveAttribute("tabindex", "-1");
    first!.focus();
    fireEvent.keyDown(first!, { key: "ArrowRight" });
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(second!, { key: "End" });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last!, { key: "ArrowRight" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first!, { key: "ArrowLeft" });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last!, { key: "Home" });
    expect(first).toHaveFocus();
    expect(screen.getByRole("region", { name: /Kod pliku/ })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("button", { name: "Kopiuj kod" })).toBeInTheDocument();
    expect(screen.getByLabelText("Pokaż kod warstwy")).toBeInTheDocument();
  });

  it("jumps from a selected layer to its generated code and marks the lines", async () => {
    await renderDeliver(makeProject());
    const select = screen.getByTestId("code-layer-select");
    fireEvent.change(select, { target: { value: "node-1" } });
    const viewer = screen.getByTestId("code-viewer");
    const hits = viewer.querySelectorAll('[data-hit="true"]');
    expect(hits.length).toBeGreaterThan(0);
    const marked = Array.from(viewer.querySelectorAll("mark[data-code-hit]")).map((mark) => mark.textContent);
    expect(marked.length).toBeGreaterThan(0);
    expect(marked.every((text) => /^(lh-id-node-1|lh-node-1)$/.test(text ?? ""))).toBe(true);
    expect(screen.getByTestId("code-status").textContent).toContain("Nagłówek");

    // The open file keeps the selection while the layer lives there; the React file uses its component name.
    fireEvent.click(screen.getByTestId("code-tab-tsx"));
    expect(screen.getByTestId("code-viewer").querySelectorAll("mark[data-code-hit]")[0]?.textContent).toBe("LHnode_1");
    // node-10 is not mistaken for node-1.
    fireEvent.change(select, { target: { value: "node-10" } });
    expect(screen.getByTestId("code-viewer").querySelectorAll("mark[data-code-hit]")[0]?.textContent).toBe("LHnode_10");
  });

  it("switches to the first file that contains the layer when the open file does not, and says so for an absent layer", () => {
    const file = (kind: "html" | "css" | "tsx", path: string, text: string) => ({ path, kind, mimeType: "text/plain", size: text.length, text });
    render(
      <DeliverCodeInspector
        files={[
          file("html", "index.html", "<p>bez klas</p>"),
          file("css", "styles.css", ".lh-a {\n}"),
          file("tsx", "App.tsx", "export const LHa = 1;"),
        ]}
        layers={[
          { id: "a", name: "Warstwa A" },
          { id: "b", name: "Warstwa B" },
        ]}
      />,
    );
    expect(screen.getByTestId("code-viewer")).toHaveAttribute("data-path", "index.html");
    fireEvent.change(screen.getByTestId("code-layer-select"), { target: { value: "a" } });
    expect(screen.getByTestId("code-viewer")).toHaveAttribute("data-path", "styles.css");
    expect(screen.getByRole("tab", { name: "styles.css" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("code-viewer").querySelector('[data-hit="true"] mark')?.textContent).toBe("lh-a");
    fireEvent.change(screen.getByTestId("code-layer-select"), { target: { value: "b" } });
    expect(screen.getByTestId("code-status").textContent).toBe("Warstwa „Warstwa B” nie występuje w wygenerowanym kodzie.");
    expect(screen.getByTestId("code-viewer").querySelector('[data-hit="true"]')).toBeNull();
  });

  it("copies the whole open file to the clipboard with Polish status, and reports a failure", async () => {
    const writeText = vi.fn(async () => undefined);
    stubClipboard(writeText);
    const project = makeProject();
    await renderDeliver(project);
    const path = screen.getByTestId("code-viewer").getAttribute("data-path")!;
    const built = await buildExportBundle(project.commands.getDocument(), project.session);
    if (!built.ok) throw new Error("export failed");
    const expected = built.value.files.find((file) => file.path === path)!.text;
    await act(async () => {
      fireEvent.click(screen.getByTestId("code-copy"));
    });
    expect(writeText).toHaveBeenCalledWith(expected);
    await waitFor(() => expect(screen.getByTestId("code-status").textContent).toBe(`Skopiowano plik ${screen.getByRole("tab", { selected: true }).textContent} do schowka.`));

    stubClipboard(async () => {
      throw new Error("denied");
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("code-copy"));
    });
    const alert = await screen.findByTestId("code-copy-error");
    expect(alert.textContent).toContain("Nie udało się skopiować do schowka");
  });

  it("caps a large file, shows the rest on 'Show all', and copies the whole file either way", async () => {
    const writeText = vi.fn(async () => undefined);
    stubClipboard(writeText);
    const project = makeProject(80);
    await renderDeliver(project);
    fireEvent.click(screen.getByRole("tab", { name: "index.css" }));
    const viewer = screen.getByTestId("code-viewer");
    const built = await buildExportBundle(project.commands.getDocument(), project.session);
    if (!built.ok) throw new Error("export failed");
    const fullText = built.value.files.find((file) => file.path === viewer.getAttribute("data-path"))!.text!;
    const total = fullText.split("\n").length;
    expect(total).toBeGreaterThan(CODE_LINE_CAP);
    expect(viewer.querySelectorAll(".lh-code-line")).toHaveLength(CODE_LINE_CAP);
    expect(screen.getByTestId("code-capped").textContent).toBe(`Pokazano pierwsze ${CODE_LINE_CAP} linii.`);
    // How many there are is said once, over the code.
    expect(screen.getByTestId("code-status").textContent).toBe(`Linii: ${total}`);

    await act(async () => {
      fireEvent.click(screen.getByTestId("code-copy"));
    });
    expect(writeText).toHaveBeenCalledWith(fullText);

    // A layer whose code is beyond the cap opens the rest by itself and is highlighted.
    fireEvent.change(screen.getByTestId("code-layer-select"), { target: { value: "extra-79" } });
    expect(screen.queryByTestId("code-capped")).not.toBeInTheDocument();
    expect(screen.getByTestId("code-viewer").querySelectorAll('[data-hit="true"]').length).toBeGreaterThan(0);

    fireEvent.change(screen.getByTestId("code-layer-select"), { target: { value: "" } });
    expect(screen.getByTestId("code-viewer").querySelectorAll(".lh-code-line")).toHaveLength(total);
  });

  it("'Show all' is a real button that reveals every line", async () => {
    await renderDeliver(makeProject(80));
    fireEvent.click(screen.getByRole("tab", { name: "index.css" }));
    const button = within(screen.getByTestId("code-viewer")).getByRole("button", { name: /Pokaż całość/ });
    fireEvent.click(button);
    expect(screen.queryByTestId("code-capped")).not.toBeInTheDocument();
    expect(screen.getByTestId("code-viewer").querySelectorAll(".lh-code-line").length).toBeGreaterThan(CODE_LINE_CAP);
  });
});
