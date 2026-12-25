// V5-E02 (B009): a sample of a Google Fonts file before it is added. Only the ticked files are asked for, only
// after a click, and nothing of them is in the project until "Add to project".
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Document } from "@layouthero/core";
import { ProjectFontsDialog, type ProjectFontsDialogProps } from "./ProjectFontsDialog.tsx";

const fixture = (name: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(readFileSync(join(__dirname, "../../../../packages/core/src/__fixtures__/fonts", name)));

interface Face {
  family: string;
  weight: string;
}
/** The faces the page holds: jsdom has none of its own. */
let faces: Set<Face>;
let fetching: ReturnType<typeof vi.fn<(url: string) => Promise<Response>>>;
/** The page asks for its own engine with fetch too: only what goes to GitHub counts. */
const github = (url: unknown): boolean => String(url).startsWith("https://raw.githubusercontent.com/");
const asked = () => fetching.mock.calls.filter(([url]) => github(url));
const serve = (reply: () => Promise<Response>) => fetching.mockImplementation((url) => (github(url) ? reply() : Promise.resolve(new Response("", { status: 404 }))));
const answer = (name: string) => serve(async () => new Response(fixture(name)));

beforeEach(() => {
  faces = new Set();
  fetching = vi.fn<(url: string) => Promise<Response>>();
  answer("box-polish.ttf");
  vi.stubGlobal("fetch", fetching);
  vi.stubGlobal("FontFace", class {
    readonly family: string;
    readonly weight: string;
    constructor(family: string, _source: unknown, descriptors: { weight: string }) {
      this.family = family;
      this.weight = descriptors.weight;
    }
    async load() {
      return this;
    }
  });
  Object.defineProperty(document, "fonts", { configurable: true, value: { add: (face: Face) => faces.add(face), delete: (face: Face) => faces.delete(face) } });
});
afterEach(() => {
  // Closed while the page still has its faces.
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "fonts");
  window.localStorage.removeItem("layouthero:google-fonts-consent-v1");
});

async function openFamily(name: string, props: Partial<ProjectFontsDialogProps> = {}) {
  const onAdd = vi.fn(async () => null as string | null);
  const onChange = vi.fn<ProjectFontsDialogProps["onChange"]>(() => ({ ok: true }));
  const onClose = vi.fn();
  const view = render(
    <ProjectFontsDialog open onClose={onClose} document={{} as Document} sizes={{}} dropped={[]} onDroppedTaken={() => {}} onAdd={onAdd} onChange={onChange} {...props} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Google Fonts" }));
  fireEvent.change(await screen.findByLabelText("Szukaj po nazwie"), { target: { value: name } });
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${name}\\b`) }));
  return { onAdd, onClose, view };
}
const allow = () => fireEvent.click(screen.getByRole("button", { name: "Zezwól na pobieranie" }));
const show = () => screen.getByRole("button", { name: "Pokaż próbkę" });
const add = () => screen.getByRole("button", { name: "Dodaj do projektu" });
const lines = () => [...document.querySelectorAll<HTMLElement>(".lh-fonts-sample")];

describe("a sample of a file of Google Fonts", () => {
  it("asks for nothing before the click, and for one file only once for the sample and for adding it", async () => {
    const { onAdd } = await openFamily("Lato");
    expect(show()).toBeDisabled();
    fireEvent.mouseOver(screen.getByLabelText("Proste, grubość 700"));
    allow();
    fireEvent.click(screen.getByLabelText("Proste, grubość 700"));
    expect(asked()).toHaveLength(0);

    fireEvent.click(show());
    await waitFor(() => expect(lines()).toHaveLength(2));
    expect(asked()).toHaveLength(2);
    expect(lines().map((line) => line.textContent)).toEqual(["Zażółć gęślą jaźń.", "Zażółć gęślą jaźń."]);
    expect(lines()[0]!.style.fontFamily).toMatch(/^"LayoutHero font-[0-9a-f]{16}"/);
    expect(lines()[0]!.style.fontWeight).toBe("400");
    expect(screen.getByRole("list", { name: "Próbki" })).toHaveTextContent("Proste, grubość 700");
    // Looking at a sample again is no new request, and nothing is in the project yet.
    fireEvent.click(show());
    expect(asked()).toHaveLength(2);
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.click(add());
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
    expect(asked()).toHaveLength(2);
    expect(onAdd.mock.calls[0]).toEqual([expect.objectContaining({ font: expect.objectContaining({ family: "Lato", source: expect.objectContaining({ kind: "google_fonts" }) }) })]);
    expect(faces.size).toBe(0);
  });

  it("drops the file and takes its face off the page on the way back to the list, and on closing", async () => {
    const { onAdd, onClose } = await openFamily("Lato");
    allow();
    fireEvent.click(show());
    await waitFor(() => expect(faces.size).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "Wstecz" }));
    expect(faces.size).toBe(0);
    fireEvent.click(await screen.findByRole("button", { name: /^Lato\b/ }));
    expect(lines()).toHaveLength(0);
    fireEvent.click(show());
    await waitFor(() => expect(faces.size).toBe(1));
    expect(asked()).toHaveLength(2);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("leaves nothing behind of a download that was still on its way", async () => {
    let arrive: (response: Response) => void = () => {};
    serve(() => new Promise<Response>((resolve) => (arrive = resolve)));
    const { onAdd, view } = await openFamily("Lato");
    allow();
    fireEvent.click(show());
    fireEvent.click(screen.getByRole("button", { name: "Wstecz" }));
    await act(async () => arrive(new Response(fixture("box-polish.ttf"))));
    expect(faces.size).toBe(0);
    fireEvent.click(await screen.findByRole("button", { name: /^Lato\b/ }));
    expect(lines()).toHaveLength(0);
    expect(add()).toBeEnabled();

    fireEvent.click(show());
    view.unmount();
    await act(async () => arrive(new Response(fixture("box-polish.ttf"))));
    expect(faces.size).toBe(0);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("says in place of the sample why a file is refused, and does not ask for it again to add it", async () => {
    answer("box-restricted.ttf");
    const { onAdd } = await openFamily("Lato");
    allow();
    fireEvent.click(show());
    const list = await screen.findByRole("list", { name: "Próbki" });
    await waitFor(() => expect(list).toHaveTextContent("Ta czcionka nie pozwala na osadzanie"));
    expect(lines()).toHaveLength(0);
    expect(faces.size).toBe(0);
    fireEvent.click(add());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Lato-Regular.ttf: Ta czcionka nie pozwala na osadzanie"));
    expect(asked()).toHaveLength(1);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("asks again for a file that did not come", async () => {
    let tries = 0;
    serve(async () => (tries++ === 0 ? new Response("", { status: 500 }) : new Response(fixture("box-polish.ttf"))));
    await openFamily("Lato");
    allow();
    fireEvent.click(show());
    const list = await screen.findByRole("list", { name: "Próbki" });
    await waitFor(() => expect(list).toHaveTextContent("Plik nie dotarł"));
    fireEvent.click(show());
    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(asked()).toHaveLength(2);
  });

  it("writes the words of the chosen layer, the first 80 characters in one line, and names what the file lacks", async () => {
    answer("box-regular.ttf");
    await openFamily("Lato", { sampleText: `Zażółć\n  jaźń ${"a".repeat(100)}` });
    allow();
    fireEvent.click(show());
    await waitFor(() => expect(lines()).toHaveLength(1));
    const written = lines()[0]!.textContent!;
    expect(written.startsWith("Zażółć jaźń aaa")).toBe(true);
    expect([...written]).toHaveLength(80);
    expect(screen.getByRole("list", { name: "Próbki" })).toHaveTextContent("Ten plik nie ma polskich liter ż ó ł ć ź ń. Tutaj i na płótnie są pisane inną czcionką.");
  });

  it("shows a variable file at its default weight and at its boldest", async () => {
    answer("box-variable.ttf");
    await openFamily("Inconsolata");
    allow();
    fireEvent.click(show());
    await waitFor(() => expect(lines()).toHaveLength(2));
    expect(lines().map((line) => line.style.fontWeight)).toEqual(["400", "900"]);
    expect([...faces].map((face) => face.weight)).toEqual(["100 900"]);
    expect(asked()).toHaveLength(1);
  });

  it("names no writing systems for a family whose list holds none", async () => {
    await openFamily("Allkin");
    expect(document.querySelector("dialog, [role=dialog]")).not.toHaveTextContent("Systemy pisma");
    cleanup();
    await openFamily("Lato");
    expect(document.querySelector("dialog, [role=dialog]")).toHaveTextContent("Systemy pisma: cyrillic");
  });

  it("is off without a network", async () => {
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    try {
      await openFamily("Lato");
      allow();
      expect(show()).toBeDisabled();
      expect(asked()).toHaveLength(0);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
