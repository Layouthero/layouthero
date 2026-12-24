// M4-02.03: Inspect panel in Deliver: pick a layer, read the exporter's CSS for it, copy it.
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DocumentStore, createOwnerActor, parseId } from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { buildExportBundle } from "../export/exportBundle";
import { makeInspectDocument } from "../test/exportDocFixture";
import { Deliver } from "./Deliver";
import { openDeliverPart } from "../test/deliverView.ts";

function makeProject(document = makeInspectDocument()): LocalProject {
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => ({ ok: true }),
    listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
  } as unknown as LocalProject["session"];
  return {
    opened: { projectId: "proj-inspect" } as LocalProject["opened"],
    commands: new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") }),
    session,
  };
}

async function open(document?: ReturnType<typeof makeInspectDocument>) {
  const project = makeProject(document);
  render(
    <LocalProjectContext.Provider value={project}>
      <Deliver />
    </LocalProjectContext.Provider>,
  );
  openDeliverPart("code");
  await screen.findByTestId("code-inspector");
  return project;
}

function pick(name: string) {
  const select = screen.getByTestId("code-layer-select") as HTMLSelectElement;
  const option = Array.from(select.options).find((o) => o.textContent === name)!;
  fireEvent.change(select, { target: { value: option.value } });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  Reflect.deleteProperty(document, "execCommand");
  vi.restoreAllMocks();
});

describe("Deliver Inspect panel: copyable CSS", () => {
  it("shows the exact rule that the exported stylesheet contains for the chosen layer", async () => {
    const project = await open();
    expect(screen.queryByTestId("inspect-css")).toBeNull();
    pick("Karta główna");
    const shown = screen.getByTestId("inspect-css-code").textContent ?? "";
    const built = await buildExportBundle(project.commands.getDocument(), project.session);
    if (!built.ok) throw new Error("export failed");
    const css = built.value.files.find((f) => f.kind === "css")!.text!;
    expect(shown.startsWith(".lh-frame-1 {")).toBe(true);
    expect(css).toContain(shown);
    expect(shown).toContain("width: 400px");
  });

  it("is operable by keyboard and named for assistive tech", async () => {
    await open();
    const select = screen.getByLabelText("Pokaż kod warstwy");
    expect(select.tagName).toBe("SELECT");
    pick("Karta główna");
    expect(screen.getByRole("region", { name: "CSS warstwy Karta główna" })).toHaveAttribute("tabindex", "0");
    const copy = screen.getByRole("button", { name: "Kopiuj CSS" });
    expect(copy.tagName).toBe("BUTTON");
    expect(screen.getByTestId("inspect-css-status")).toHaveAttribute("role", "status");
    expect(screen.getByTestId("inspect-css-source").textContent).toContain("właściwości warstwy");
  });

  it("calls a token by its name, not by its id", async () => {
    const document = makeInspectDocument();
    document.tokens.push({ id: parseId("tok-7f3a"), name: "tło/karta", kind: { kind: "color" }, value: { r: 255, g: 255, b: 255, a: 255 }, alias: null });
    document.manifest.pages[0]!.nodes[0]!.token_bindings = { fill: parseId("tok-7f3a") };
    await open(document);
    pick("Karta główna");
    expect(screen.getByTestId("inspect-css-source").textContent).toContain("tokeny: tło/karta");
    expect(screen.getByTestId("inspect-css-source").textContent).not.toContain("tok-7f3a");
  });

  it("asks for the layer once: the same choice marks its lines in the file and shows its rule", async () => {
    await open();
    expect(screen.getAllByRole("combobox").filter((field) => within(field).queryByRole("option", { name: "Karta główna" }))).toHaveLength(1);
    pick("Karta główna");
    expect(screen.getByTestId("code-viewer").querySelector('[data-hit="true"]')).not.toBeNull();
    expect(screen.getByRole("heading", { name: "CSS warstwy" })).toBeInTheDocument();
  });

  it("copies with the Clipboard API and confirms in a live region", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await open();
    pick("Karta główna");
    const shown = screen.getByTestId("inspect-css-code").textContent;
    fireEvent.click(screen.getByTestId("inspect-css-copy"));
    await waitFor(() => expect(screen.getByTestId("inspect-css-status").textContent).toContain("Skopiowano CSS warstwy Karta główna"));
    expect(writeText).toHaveBeenCalledWith(shown);
  });

  it("falls back to execCommand when the Clipboard API is missing", async () => {
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { configurable: true, value: exec });
    await open();
    pick("Karta główna");
    fireEvent.click(screen.getByTestId("inspect-css-copy"));
    await waitFor(() => expect(screen.getByTestId("inspect-css-status").textContent).toContain("Skopiowano"));
    expect(exec).toHaveBeenCalledWith("copy");
    expect(document.querySelector("textarea[aria-hidden]")).toBeNull();
  });

  it("says so when neither path works and the text stays selectable", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("denied"); } } });
    Object.defineProperty(document, "execCommand", { configurable: true, value: () => false });
    await open();
    pick("Karta główna");
    fireEvent.click(screen.getByTestId("inspect-css-copy"));
    await waitFor(() => expect(screen.getByTestId("inspect-css-status").textContent).toContain("Nie udało się skopiować"));
    expect(screen.getByTestId("inspect-css-status").className).toContain("lh-inspector-status--error");
    expect(screen.getByTestId("inspect-css-code").textContent).toContain(".lh-frame-1");
  });
});
