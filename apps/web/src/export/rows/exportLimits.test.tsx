// V5-F14: on a phone "Export all" and "Assets" hold fewer files, and say so with the numbers before anything is drawn.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createOwnerActor, DocumentStore } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import type { LocalProject } from "../../components/LocalProjectContext.ts";
import { documentOf, layer } from "../../test/realDoc.ts";
import { AssetsCard } from "../assets/AssetsCard.tsx";
import { ExportAllCard } from "./ExportAllCard.tsx";

/** 101 layers with two rows each: 202 files. */
function project(): LocalProject {
  const document = documentOf("Many", [Array.from({ length: 101 }, (_, at) => layer("rect", `r${at}`, [at * 3, 0, 40, 30], { rgb: [1, 2, 3] }))]);
  for (const node of document.manifest.pages[0]!.nodes) node.export_settings = [{}, { suffix: "-b" }];
  return {
    opened: { projectId: "p" } as LocalProject["opened"],
    commands: new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") }),
    session: { listAssets: async () => ({ ok: true as const, value: { assets: [], rejected: [] } }) } as unknown as LocalProject["session"],
  };
}
const engine = vi.fn(async (): Promise<RustRenderer> => {
  throw new Error("nothing is to be drawn");
});
const touch = (coarse: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: coarse && query.includes("coarse"), media: query, addEventListener() {}, removeEventListener() {} }));

describe("limits on a touch device", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    engine.mockClear();
  });

  it("Export all refuses 202 files with the numbers, and offers them on a computer", () => {
    touch(true);
    render(<ExportAllCard project={project()} loadRenderer={engine} />);
    expect(screen.getByRole("alert").textContent).toContain("202");
    expect(screen.getByRole("alert").textContent).toContain("200");
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    touch(false);
    render(<ExportAllCard project={project()} loadRenderer={engine} />);
    expect(screen.getByRole("button", { name: /202/ })).toBeTruthy();
    expect(engine).not.toHaveBeenCalled();
  });

  it("Assets refuses 202 files with the numbers", async () => {
    touch(true);
    render(<AssetsCard project={project()} loadRenderer={engine} />);
    const button = await screen.findByRole("button", { name: "Pobierz wszystko (ZIP)" });
    await waitFor(() => expect(button).not.toHaveProperty("disabled", true));
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toMatch(/202.*200/);
  });
});
