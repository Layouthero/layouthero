// V5-E02: the dialog of project fonts, with the file checks behind it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import type { Document, ProjectFont } from "@layouthero/core";
import { ProjectFontsDialog, type ProjectFontsDialogProps } from "./ProjectFontsDialog.tsx";
import { setLocale } from "../i18n/index.ts";

const file = (name: string): File => {
  const bytes = new Uint8Array(readFileSync(join(__dirname, "../../../../packages/core/src/__fixtures__/fonts", name)));
  return Object.assign(new File([bytes], name), { arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer });
};
const empty = {} as Document;
const box: ProjectFont = { sha256: "ab".repeat(32), family: "Box Sans", name: "box.ttf", weight: 700, license: "not stated", source: { kind: "file" } };

function setup(props: Partial<ProjectFontsDialogProps> = {}) {
  const onAdd = vi.fn(async () => null as string | null);
  const onChange = vi.fn<ProjectFontsDialogProps["onChange"]>(() => ({ ok: true }));
  render(
    <ProjectFontsDialog open onClose={() => {}} document={empty} sizes={{}} dropped={[]} onDroppedTaken={() => {}} onAdd={onAdd} onChange={onChange} {...props} />,
  );
  const pick = (...names: string[]) => fireEvent.change(screen.getByTestId("project-font-input"), { target: { files: names.map(file) } });
  return { onAdd, onChange, pick };
}

describe("the dialog of project fonts", () => {
  it("asks for the licence, says which Polish letters are missing and adds the file", async () => {
    const { onAdd, pick } = setup();
    pick("box-regular.ttf");
    await screen.findByRole("button", { name: "Dodaj do projektu" });
    expect(screen.getByRole("status")).toHaveTextContent("nie ma polskich liter Ą Ć Ę");
    fireEvent.change(screen.getByLabelText("Licencja"), { target: { value: " OFL-1.1 " } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj do projektu" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ font: expect.objectContaining({ family: "Box Sans", license: "OFL-1.1" }) }));
  });

  it("does not warn about Polish letters in the English interface", async () => {
    setLocale("en");
    try {
      const { pick } = setup();
      pick("box-regular.ttf");
      await screen.findByRole("button", { name: "Add to project" });
      expect(screen.queryByRole("status")).toBeNull();
    } finally {
      setLocale("pl");
    }
  });

  it("stores 'not stated' for an empty licence", async () => {
    const { onAdd, pick } = setup();
    pick("box-polish.ttf");
    fireEvent.click(await screen.findByRole("button", { name: "Dodaj do projektu" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ font: expect.objectContaining({ license: "not stated" }) })));
  });

  it("says why a file is not taken, each file by its name", async () => {
    setup({ dropped: [file("box-restricted.ttf")] });
    expect(await screen.findByRole("alert")).toHaveTextContent("box-restricted.ttf: Ta czcionka nie pozwala na osadzanie");
  });

  it("does not call a file damaged that the browser could not read", async () => {
    const gone = Object.assign(file("box-polish.ttf"), { arrayBuffer: () => Promise.reject(new DOMException("The I/O read operation failed.", "NotReadableError")) });
    setup({ dropped: [gone] });
    expect(await screen.findByRole("alert")).toHaveTextContent("box-polish.ttf: Nie udało się odczytać pliku. Dodaj go jeszcze raz.");
  });

  it("lists the fonts, and names what uses one that was not removed", () => {
    const onChange = vi.fn<ProjectFontsDialogProps["onChange"]>(() => ({
      ok: false, message: "Czcionka jest w użyciu.", uses: { layers: [{ id: "t", name: "Tytuł" }], styles: [] },
    }));
    setup({ document: { fonts: [box] } as unknown as Document, onChange });
    expect(screen.getByRole("list", { name: "Czcionki projektu" })).toHaveTextContent("Box Sans");
    fireEvent.click(screen.getByRole("button", { name: "Usuń czcionkę Box Sans, grubość 700" }));
    expect(onChange).toHaveBeenCalledWith({ kind: "RemoveProjectFont", sha256: box.sha256 });
    expect(screen.getByRole("alert")).toHaveTextContent("Czcionka Box Sans zostaje, bo jest w użyciu. Warstwy: Tytuł.");
  });

  it("changes the licence of a listed font when the field is left", () => {
    const { onChange } = setup({ document: { fonts: [box] } as unknown as Document });
    const field = screen.getByLabelText("Licencja");
    fireEvent.blur(field);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "Bought" } });
    fireEvent.blur(field);
    expect(onChange).toHaveBeenCalledWith({ kind: "SetProjectFontLicense", sha256: box.sha256, license: "Bought" });
  });

  it("downloads a file of Google Fonts only after it was allowed, and stores it with its source and licence", async () => {
    const bytes = new Uint8Array(readFileSync(join(__dirname, "../../../../packages/core/src/__fixtures__/fonts/box-polish.ttf")));
    const fetching = vi.fn(async () => new Response(bytes));
    vi.stubGlobal("fetch", fetching);
    try {
      const { onAdd } = setup();
      fireEvent.click(screen.getByRole("button", { name: "Google Fonts" }));
      fireEvent.change(await screen.findByLabelText("Szukaj po nazwie"), { target: { value: "lato" } });
      fireEvent.click(await screen.findByRole("button", { name: /^Lato\b/ }));
      const add = screen.getByRole("button", { name: "Dodaj do projektu" });
      expect(add).toBeDisabled();
      expect(screen.getByText(/raw\.githubusercontent\.com/)).toHaveTextContent("adres Twojego komputera");
      expect(fetching).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Zezwól na pobieranie" }));
      fireEvent.click(screen.getByLabelText("Proste, grubość 700"));
      fireEvent.click(add);
      await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
      expect(fetching).toHaveBeenCalledTimes(2);
      expect(onAdd.mock.calls[0]).toEqual([
        expect.objectContaining({
          font: expect.objectContaining({
            family: "Lato",
            weight: 400,
            name: "Lato-Regular.ttf",
            license: "OFL-1.1",
            source: { kind: "google_fonts", commit: expect.stringMatching(/^[0-9a-f]{40}$/), path: "ofl/lato/Lato-Regular.ttf" },
          }),
        }),
      ]);
    } finally {
      vi.unstubAllGlobals();
      window.localStorage.removeItem("layouthero:google-fonts-consent-v1");
    }
  });

  it("does not offer again a file of Google Fonts that the project has", async () => {
    const lato: ProjectFont = { ...box, family: "Lato", name: "Lato-Regular.ttf", weight: 400, source: { kind: "google_fonts", commit: "c".repeat(40), path: "ofl/lato/Lato-Regular.ttf" } };
    setup({ document: { fonts: [lato] } as Document });
    fireEvent.click(screen.getByRole("button", { name: "Google Fonts" }));
    fireEvent.change(await screen.findByLabelText("Szukaj po nazwie"), { target: { value: "lato" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Lato\b/ }));
    expect(screen.getByLabelText("Proste, grubość 400 (jest w projekcie)")).toBeDisabled();
  });

  it("says that only the default weight is drawn of a variable family without a weight axis", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Google Fonts" }));
    fireEvent.change(await screen.findByLabelText("Szukaj po nazwie"), { target: { value: "nabla" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Nabla\b/ }));
    expect(screen.getByText(/Rysowana jest tylko jego domyślna grubość/)).toBeInTheDocument();
    expect(screen.getByLabelText("Proste")).toBeChecked();
    expect(screen.queryByText(/grubości? \d/)).toBeNull();
  });
});

describe("the language of Japanese and Korean letters in the project (V5-E03, 0.3.10)", () => {
  const field = () => screen.queryByRole<HTMLSelectElement>("combobox", { name: "Znaki chińskie, japońskie i koreańskie" });
  const doc = (characters: string, extra: Record<string, unknown> = {}) =>
    ({ manifest: { pages: [{ nodes: [{ kind: "text", text: { characters } }] }] }, components: [], tokens: [], ...extra }) as unknown as Document;

  it("is not there for a project without such letters", () => {
    setup({ document: doc("abc") });
    expect(field()).toBeNull();
  });

  it("shows what is chosen and writes the switch", () => {
    const { onChange } = setup({ document: doc("かな", { script_fonts: { cjk: "ja" } }) });
    expect(field()).toHaveValue("ja");
    fireEvent.change(field()!, { target: { value: "ko" } });
    fireEvent.change(field()!, { target: { value: "off" } });
    expect(onChange.mock.calls.map(([operation]) => operation)).toEqual([{ kind: "SetFallbackFonts", cjk: "ko" }, { kind: "SetFallbackFonts", cjk: null }]);
  });

  it("is offered for such letters without the switch", () => {
    setup({ document: doc("한글") });
    expect(field()).toHaveValue("off");
  });
});
