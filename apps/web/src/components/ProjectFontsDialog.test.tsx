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
});
