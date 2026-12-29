// The installed fonts of the computer, with a stand-in for `window.queryLocalFonts`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi, afterEach } from "vitest";
import type { Document, ProjectFont } from "@layouthero/core";
import { ProjectFontsDialog, type ProjectFontsDialogProps } from "./ProjectFontsDialog.tsx";
import { setLocale } from "../i18n/index.ts";

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(join(__dirname, "../../../../packages/core/src/__fixtures__/fonts", name)));

interface LocalFontStub {
  family: string;
  style: string;
  fullName: string;
  postscriptName: string;
  blob(): Promise<Blob>;
}

const localFont = (bytes: Uint8Array, family: string, style: string, postscriptName: string, blob?: () => Promise<Blob>): LocalFontStub => ({
  family,
  style,
  fullName: `${family} ${style}`,
  postscriptName,
  blob: blob ?? (async () => new Blob([bytes.slice()], { type: "font/ttf" })),
});

/** A collection of two faces, built the way the core test builds one: shared tables stored once. */
function buildCollection(): Uint8Array {
  const parse = (bytes: Uint8Array) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tables: { tag: string; data: Uint8Array }[] = [];
    for (let i = 0; i < view.getUint16(4); i += 1) {
      const record = 12 + i * 16;
      const offset = view.getUint32(record + 8);
      const length = view.getUint32(record + 12);
      tables.push({ tag: String.fromCharCode(...bytes.subarray(record, record + 4)), data: bytes.subarray(offset, offset + length) });
    }
    return tables;
  };
  const checksum = (data: Uint8Array): number => {
    let sum = 0;
    for (let at = 0; at < data.length; at += 4) sum = (sum + (((data[at] ?? 0) << 24) | ((data[at + 1] ?? 0) << 16) | ((data[at + 2] ?? 0) << 8) | (data[at + 3] ?? 0))) >>> 0;
    return sum >>> 0;
  };
  const align4 = (v: number): number => (v + 3) & ~3;
  const faces = [fixture("box-regular.ttf"), fixture("box-bold.ttf")].map((bytes) => {
    const tables = parse(bytes).map((entry) => ({ ...entry, data: entry.tag === "head" ? entry.data.slice() : entry.data }));
    new DataView(tables.find((entry) => entry.tag === "head")!.data.buffer).setUint32(8, 0);
    return tables;
  });
  const unique: { tag: string; data: Uint8Array }[] = [];
  const placed = faces.map((tables) =>
    tables.map((entry) => {
      const key = `${entry.tag}\n${[...entry.data].join(",")}`;
      let index = unique.findIndex((candidate) => `${candidate.tag}\n${[...candidate.data].join(",")}` === key);
      if (index < 0) {
        unique.push(entry);
        index = unique.length - 1;
      }
      return index;
    }),
  );
  let cursor = align4(12 + 8 + faces.reduce((total, tables) => total + 12 + 16 * tables.length, 0));
  const offsets = unique.map((entry) => {
    const at = cursor;
    cursor = align4(cursor + entry.data.length);
    return at;
  });
  const out = new Uint8Array(cursor);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode("ttcf"), 0);
  view.setUint32(4, 0x00010000);
  view.setUint32(8, faces.length);
  let fontOffset = 20;
  faces.forEach((tables, faceIndex) => {
    view.setUint32(12 + 4 * faceIndex, fontOffset);
    view.setUint32(fontOffset, 0x00010000);
    view.setUint16(fontOffset + 4, tables.length);
    tables.forEach((entry, index) => {
      const record = fontOffset + 12 + 16 * index;
      out.set([...entry.tag].map((character) => character.charCodeAt(0)), record);
      view.setUint32(record + 4, checksum(unique[placed[faceIndex]![index]!]!.data));
      view.setUint32(record + 8, offsets[placed[faceIndex]![index]!]!);
      view.setUint32(record + 12, unique[placed[faceIndex]![index]!]!.data.length);
    });
    fontOffset += 12 + 16 * tables.length;
  });
  unique.forEach((entry, index) => out.set(entry.data, offsets[index]!));
  return out;
}

function setup(props: Partial<ProjectFontsDialogProps> = {}) {
  const onAdd = vi.fn(async () => null as string | null);
  const onChange = vi.fn<ProjectFontsDialogProps["onChange"]>(() => ({ ok: true }));
  const onClose = vi.fn();
  render(
    <ProjectFontsDialog open onClose={onClose} document={{} as Document} sizes={{}} dropped={[]} onDroppedTaken={() => {}} onAdd={onAdd} onChange={onChange} {...props} />,
  );
  return { onAdd, onChange, onClose };
}

const openInstalled = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Czcionki zainstalowane" }));
  return screen.findByTestId("project-fonts");
};

afterEach(() => {
  // @ts-expect-error the stand-in is not in the type of the window
  delete window.queryLocalFonts;
  vi.unstubAllGlobals();
  setLocale("pl");
});

describe("the installed fonts of the computer", () => {
  it("says when the browser gives no access, with a way to a file", async () => {
    setup();
    await openInstalled();
    expect(await screen.findByText(/nie daje dostępu do zainstalowanych czcionek/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dodaj plik czcionki" })).toBeInTheDocument();
  });

  it("says the same when the permission is refused", async () => {
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    });
    setup();
    await openInstalled();
    expect(await screen.findByText(/nie może czytać czcionek tego komputera/)).toBeInTheDocument();
  });

  /** What `navigator.permissions` answers about the fonts; undefined: this browser does not know the name. */
  const permission = (state?: PermissionState) =>
    vi.stubGlobal("navigator", {
      language: "pl",
      permissions: { query: state ? async () => ({ state }) : async () => Promise.reject(new TypeError("unknown name")) },
    });

  it.each([["denied"], ["prompt"], [undefined]] as const)("does not call an empty list a computer without fonts when the permission is %s", async (state) => {
    permission(state);
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => []);
    setup();
    await openInstalled();
    expect(await screen.findByText(/nie może czytać czcionek tego komputera/)).toBeInTheDocument();
    expect(screen.queryByText(/Nie znaleziono zainstalowanych czcionek/)).toBeNull();
    expect(screen.getByRole("button", { name: "Dodaj plik czcionki" })).toBeInTheDocument();
  });

  it("opens the file chooser from the window without access, and takes the file it gives", async () => {
    const { onAdd } = setup();
    await openInstalled();
    const input = screen.getByTestId("project-font-input");
    const click = vi.spyOn(input as HTMLInputElement, "click");
    fireEvent.click(await screen.findByRole("button", { name: "Dodaj plik czcionki" }));
    expect(click).toHaveBeenCalledTimes(1);
    // The chooser belongs to the element that was pressed, so it has to be the one that is still there.
    expect(screen.getByTestId("project-font-input")).toBe(input);
    fireEvent.change(input, { target: { files: [new File([fixture("box-regular.ttf").slice()], "box-regular.ttf")] } });
    fireEvent.click(await screen.findByRole("button", { name: "Dodaj do projektu" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
  });

  it("tells two styles of one weight apart and adds both, each where it can be used", async () => {
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => [
      localFont(fixture("box-bold.ttf"), "Box Sans", "Bold", "BoxSans-Bold"),
      localFont(fixture("box-bold.ttf"), "Box Sans", "Condensed Bold", "BoxSans-CondensedBold"),
    ]);
    const { onAdd } = setup();
    await openInstalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    expect(screen.getByLabelText("Bold · Proste, grubość 700")).toBeChecked();
    expect(screen.getByLabelText("Condensed Bold · Proste, grubość 700")).toBeChecked();
    fireEvent.change(screen.getByLabelText("Licencja"), { target: { value: "OFL-1.1" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj do projektu" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
    expect((onAdd.mock.calls as unknown as [{ font: ProjectFont }][]).map(([made]) => made.font.family)).toEqual(["Box Sans", "Box Sans Condensed"]);
  });

  it("tells the styles of two makers under one family name apart, and adds each of them", async () => {
    // One file for each: the same letters with other bytes at the end.
    const bold = (extra: number): Uint8Array => new Uint8Array([...fixture("box-bold.ttf"), ...new Uint8Array(extra)]);
    const from = (extra: number, fullName: string, postscriptName: string): LocalFontStub => ({ ...localFont(bold(extra), "Box Sans", "Bold", postscriptName), fullName });
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => [from(0, "Box Sans Bold", "BoxSans-Bold"), from(4, "Box Sans Bold BT", "BoxSansBT-Bold"), from(8, "Box Sans Bold", "BoxSansBold")]);
    const added: ProjectFont[] = [];
    const Project: React.FC = () => {
      const [fonts, setFonts] = React.useState<ProjectFont[]>([]);
      const onAdd = async (made: { font: ProjectFont }) => {
        added.push(made.font);
        setFonts((now) => [...now, made.font]);
        await new Promise((done) => setTimeout(done, 0));
        return null;
      };
      return <ProjectFontsDialog open onClose={() => {}} document={{ fonts } as unknown as Document} sizes={{}} dropped={[]} onDroppedTaken={() => {}} onAdd={onAdd} onChange={() => ({ ok: true })} />;
    };
    render(<Project />);
    await openInstalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    for (const name of ["BoxSans-Bold", "BoxSansBT-Bold", "BoxSansBold"]) expect(screen.getByLabelText(`Bold (${name}) · Proste, grubość 700`)).toBeChecked();
    fireEvent.change(screen.getByLabelText("Licencja"), { target: { value: "OFL-1.1" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj do projektu" }));
    await waitFor(() => expect(added).toHaveLength(3));
    expect(added.map((font) => [font.family, font.name])).toEqual([
      ["Box Sans", "BoxSans-Bold.ttf"],
      ["Box Sans Bold", "Box Sans Bold BT.ttf"],
      ["BoxSansBold", "BoxSansBold.ttf"],
    ]);
    // Each is known as added now, by itself.
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    for (const name of ["BoxSans-Bold", "BoxSansBT-Bold", "BoxSansBold"]) expect(screen.getByLabelText(`Bold (${name}) · Proste, grubość 700 (jest w projekcie)`)).toBeDisabled();
  });

  it("knows the one that was added from its namesake that was not", async () => {
    const existing: ProjectFont = { sha256: "ab".repeat(32), family: "Box Sans", name: "BoxSans-Bold.ttf", weight: 700, license: "not stated", source: { kind: "file" } };
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => ["BoxSans-Bold", "BoxSansBold"].map((name) => localFont(fixture("box-bold.ttf"), "Box Sans", "Bold", name)));
    setup({ document: { fonts: [existing] } as unknown as Document });
    await openInstalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    expect(screen.getByLabelText("Bold (BoxSans-Bold) · Proste, grubość 700 (jest w projekcie)")).toBeDisabled();
    expect(screen.getByLabelText("Bold (BoxSansBold) · Proste, grubość 700")).toBeChecked();
  });

  it("gives a style whose weight is taken a family of its own", async () => {
    const regular: ProjectFont = { sha256: "ab".repeat(32), family: "Box Sans", name: "Box Sans Regular.ttf", weight: 400, license: "not stated", source: { kind: "file" } };
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () =>
      ["Regular", "Book"].map((style) => localFont(fixture("box-regular.ttf"), "Box Sans", style, `BoxSans-${style}`)),
    );
    const { onAdd } = setup({ document: { fonts: [regular] } as unknown as Document });
    await openInstalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    expect(screen.getByLabelText("Regular · Proste, grubość 400 (jest w projekcie)")).toBeDisabled();
    expect(screen.getByLabelText("Book · Proste, grubość 400")).toBeChecked();
    fireEvent.change(screen.getByLabelText("Licencja"), { target: { value: "OFL-1.1" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj do projektu" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ font: expect.objectContaining({ family: "Box Sans Book", weight: 400 }) }));
  });

  it("gives the plain style its weight in the family before Book, whatever the order of the list", async () => {
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () =>
      ["Book", "Bold", "Roman"].map((style) => localFont(fixture("box-regular.ttf"), "Box Sans", style, `BoxSans-${style}`)),
    );
    const { onAdd } = setup();
    await openInstalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    fireEvent.change(screen.getByLabelText("Licencja"), { target: { value: "OFL-1.1" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj do projektu" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(3));
    expect((onAdd.mock.calls as unknown as [{ font: ProjectFont }][]).map(([made]) => made.font.name)).toEqual([
      "Box Sans Roman.ttf",
      "Box Sans Book.ttf",
      "Box Sans Bold.ttf",
    ]);
  });

  it("says when no installed font comes back although it may read them, with a way to a file", async () => {
    permission("granted");
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => []);
    setup();
    await openInstalled();
    expect(await screen.findByText(/Nie znaleziono zainstalowanych czcionek/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dodaj plik czcionki" })).toBeInTheDocument();
  });

  it("lists two thousand families without listing them all at once", async () => {
    const fonts: LocalFontStub[] = Array.from({ length: 2000 }, (_, index) =>
      localFont(fixture("box-regular.ttf"), `Family ${String(index).padStart(4, "0")}`, "Regular", `Family${index}-Regular`),
    );
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => fonts);
    setup();
    await openInstalled();
    expect(await screen.findByText(/Pokazane: 50 z 2000/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Szukaj po nazwie"), { target: { value: "Family 1999" } });
    expect(await screen.findByRole("button", { name: /^Family 1999\b/ })).toBeInTheDocument();
  });

  it("takes a face out of a collection by its PostScript name", async () => {
    const ttc = buildCollection();
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => [
      localFont(ttc, "Box Sans", "Bold", "BoxSans-Bold", async () => new Blob([ttc.slice()], { type: "font/ttc" })),
    ]);
    const { onAdd } = setup();
    await openInstalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    expect(await screen.findByText(/nie pozwalać na przekazywanie dalej/)).toBeInTheDocument();
    const add = screen.getByRole("button", { name: "Dodaj do projektu" });
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Licencja"), { target: { value: "OFL-1.1" } });
    expect(add).toBeEnabled();
    fireEvent.click(add);
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ font: expect.objectContaining({ family: "Box Sans", weight: 700, license: "OFL-1.1", source: { kind: "file" } }) }),
    );
  });

  it("adds the good styles and lists the refused one by name", async () => {
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => [
      localFont(fixture("box-regular.ttf"), "Box Sans", "Regular", "BoxSans-Regular"),
      localFont(fixture("box-restricted.ttf"), "Box Sans", "Bold", "BoxSans-Bold"),
      localFont(fixture("box-bold.ttf"), "Box Sans", "Black", "BoxSans-Black"),
    ]);
    const { onAdd } = setup();
    await openInstalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    fireEvent.change(screen.getByLabelText("Licencja"), { target: { value: "OFL-1.1" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj do projektu" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Bold.*nie pozwala na osadzanie/);
  });

  it("goes on after a style that cannot be read, and says which one", async () => {
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => [
      localFont(fixture("box-regular.ttf"), "Box Sans", "Regular", "BoxSans-Regular", async () => Promise.reject(new Error("gone"))),
      localFont(fixture("box-bold.ttf"), "Box Sans", "Bold", "BoxSans-Bold"),
    ]);
    const { onAdd } = setup();
    await openInstalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    fireEvent.change(screen.getByLabelText("Licencja"), { target: { value: "OFL-1.1" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj do projektu" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Regular: Nie udało się odczytać pliku.");
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Dodaj do projektu" })).toBeEnabled();
  });

  it("writes the sample in the family itself", async () => {
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => [localFont(fixture("box-regular.ttf"), "Box Sans", "Regular", "BoxSans-Regular")]);
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private readonly seen: (entries: { isIntersecting: boolean }[]) => void) {}
        observe() {
          this.seen([{ isIntersecting: true }]);
        }
        disconnect() {}
      },
    );
    setup();
    await openInstalled();
    await screen.findByRole("button", { name: /^Box Sans\b/ });
    await waitFor(() => expect(screen.getByText("Zażółć gęślą jaźń.").style.fontFamily).toBe('"Box Sans"'));
  });

  it("tells the slanted style from the upright one of the same weight", async () => {
    const stored = (family: string, weight: number): ProjectFont => ({ sha256: "ab".repeat(32), family, name: "box.ttf", weight, license: "not stated", source: { kind: "file" } });
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () =>
      ["Regular", "Italic", "Bold", "Bold Italic"].map((style) => localFont(fixture("box-regular.ttf"), "Box Sans", style, `BoxSans-${style.replace(" ", "")}`)),
    );
    setup({ document: { fonts: [stored("Box Sans", 700), stored("Box Sans Italic", 400)] } as unknown as Document });
    await openInstalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    expect(screen.getByLabelText("Regular · Proste, grubość 400")).toBeEnabled();
    expect(screen.getByLabelText("Italic · Kursywa, grubość 400 (jest w projekcie)")).toBeDisabled();
    expect(screen.getByLabelText("Bold · Proste, grubość 700 (jest w projekcie)")).toBeDisabled();
    expect(screen.getByLabelText("Bold Italic · Kursywa, grubość 700")).toBeEnabled();
  });

  it("adds nothing when the window is closed while files are read", async () => {
    let release: ((blob: Blob) => void) | undefined;
    const pendingBlob = new Promise<Blob>((resolve) => {
      release = resolve;
    });
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => [
      localFont(fixture("box-regular.ttf"), "Box Sans", "Regular", "BoxSans-Regular", () => pendingBlob),
    ]);
    const { onAdd } = setup();
    await openInstalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    fireEvent.click(screen.getByLabelText("Regular · Proste, grubość 400"));
    fireEvent.change(screen.getByLabelText("Licencja"), { target: { value: "OFL-1.1" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj do projektu" }));
    fireEvent.keyDown(document, { key: "Escape" });
    release!(new Blob([fixture("box-regular.ttf").slice()]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("asks for the list only once when the button is pressed twice", async () => {
    const query = vi.fn(() => new Promise<LocalFontStub[]>(() => {}));
    // @ts-expect-error stand-in
    window.queryLocalFonts = query;
    setup();
    const button = screen.getByRole("button", { name: "Czcionki zainstalowane" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(query).toHaveBeenCalledTimes(1));
  });

  it("marks a style the project already has and does not offer it twice", async () => {
    const existing: ProjectFont = { sha256: "ab".repeat(32), family: "Box Sans", name: "box.ttf", weight: 400, license: "not stated", source: { kind: "file" } };
    // @ts-expect-error stand-in
    window.queryLocalFonts = vi.fn(async () => [localFont(fixture("box-regular.ttf"), "Box Sans", "Regular", "BoxSans-Regular")]);
    setup({ document: { fonts: [existing] } as unknown as Document });
    await openInstalled();
    fireEvent.click(await screen.findByRole("button", { name: /^Box Sans\b/ }));
    const box = screen.getByLabelText("Regular · Proste, grubość 400 (jest w projekcie)");
    expect(box).toBeDisabled();
    expect(box).toBeChecked();
  });
});
