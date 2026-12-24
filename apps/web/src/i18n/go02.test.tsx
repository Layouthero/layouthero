import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { LayerTree } from "../canvas/LayerTree.tsx";
import { Header } from "../components/Header.tsx";
import {
  clearMissingKeyReport,
  getMissingKeyReport,
  resetLocaleCacheForTests,
  resolveMessage,
} from "./index.ts";

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("GO02 interface locale", () => {
  it("switches pl and en without reload and leaves layer names and the document unchanged", () => {
    const model = instantiateStarterKit("kit-saas", "GO02 dokument");
    const page = model.manifest.pages[0]!;
    const layerName = page.nodes[0]!.name;
    const before = JSON.stringify(model);

    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <Header
          project={{ id: "demo", name: model.manifest.title, branch: "main" }}
          theme="light"
          onThemeToggle={() => {}}
          onOpenHelp={() => {}}
        />
        <LayerTree
          document={model}
          pageId={page.id.value}
          selection={[]}
          onSelectionChange={() => {}}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText(layerName)).toBeInTheDocument();
    const filter = screen.getByLabelText("Filtruj warstwy");
    fireEvent.change(filter, { target: { value: "zz-filter" } });
    expect(screen.getByRole("button", { name: "Otwórz pomoc i skróty" })).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("locale-switch"), { target: { value: "en" } });

    expect(screen.getByLabelText("Filter layers")).toHaveValue("zz-filter");
    fireEvent.change(screen.getByLabelText("Filter layers"), { target: { value: "" } });
    expect(screen.getByText(layerName)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open help and shortcuts" })).toBeInTheDocument();
    expect(globalThis.document.documentElement.lang).toBe("en");
    expect(globalThis.document.documentElement.dir).toBe("ltr");
    expect(JSON.stringify(model)).toBe(before);
    expect(model.manifest.title).toBe("GO02 dokument");
  });

  it("reports a missing key and falls back to the base locale", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    clearMissingKeyReport();
    const value = resolveMessage("en", "layers.filterLabel", undefined, {});
    expect(value).toBe("Filtruj warstwy");
    expect(getMissingKeyReport()).toEqual([{ locale: "en", key: "layers.filterLabel" }]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Missing message "layers.filterLabel" for locale "en"'),
    );
    warn.mockRestore();
  });
});
