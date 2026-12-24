import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { canonicalJson, parseId } from "@layouthero/core";
import { ComponentLibrarySection } from "./ComponentLibrarySection.tsx";
import { StoreHarness, createApi, makeDsDoc, makeNode, plainComponent } from "./dsUi.fixture.tsx";

function iconDoc() {
  const icon = plainComponent("comp-icon", "Icon", [makeNode("icon-root", "frame")], "icon-root");
  const button = plainComponent(
    "comp-btn-ds09",
    "Button",
    [
      makeNode("btn-ds09-root", "frame", null, { children: [parseId("btn-ds09-icon")] }),
      makeNode("btn-ds09-icon", "instance", "btn-ds09-root", {
        paint: { kind: "none" },
        component_ref: parseId("comp-icon"),
      }),
    ],
    "btn-ds09-root",
  );
  const card = plainComponent(
    "comp-card-ds09",
    "Card",
    [
      makeNode("card-ds09-root", "frame", null, { children: [parseId("card-ds09-btn")] }),
      makeNode("card-ds09-btn", "instance", "card-ds09-root", {
        paint: { kind: "none" },
        component_ref: parseId("comp-btn-ds09"),
      }),
    ],
    "card-ds09-root",
  );
  const unused = plainComponent("comp-unused", "Unused", [makeNode("unused-root", "frame")], "unused-root");
  const nodes = [
    makeNode("frame-section", "frame", null, { name: "Sekcja", children: [parseId("frame-hero")] }),
    makeNode("frame-hero", "frame", "frame-section", { name: "Hero", children: [parseId("inst-card")] }),
    makeNode("inst-card", "instance", "frame-hero", { name: "Karta w hero", paint: { kind: "none" }, component_ref: parseId("comp-card-ds09") }),
    makeNode("frame-icons", "frame", null, { name: "Ikony", children: [parseId("inst-icon")] }),
    makeNode("inst-icon", "instance", "frame-icons", { name: "Ikona", paint: { kind: "none" }, component_ref: parseId("comp-icon") }),
  ];
  return makeDsDoc({ components: [icon, button, card, unused], nodes });
}

function mount(api: ReturnType<typeof createApi>, reports: Array<{ m: string; err: boolean }>) {
  return render(
    <StoreHarness api={api}>
      {(p) => (
        <ComponentLibrarySection
          document={p.document}
          pageId="page-1"
          selectedNode={null}
          onCommand={p.onCommand}
          onPreview={p.onPreview}
          report={(m, err) => void reports.push({ m, err })}
        />
      )}
    </StoreHarness>,
  );
}

const select = (name: string) => {
  const list = screen.getByTestId("component-library-list");
  fireEvent.click(within(list).getByText(name).closest("button")!);
};

describe("DS09 UI: impact list before a component change", () => {
  it("shows the Icon → Button → Card dependencies and the frames; saves after confirmation, undo", () => {
    const api = createApi(iconDoc());
    const reports: Array<{ m: string; err: boolean }> = [];
    mount(api, reports);
    select("Icon");

    const impact = within(screen.getByTestId("component-impact"));
    expect(screen.getByTestId("impact-components")).toHaveTextContent("Button (bezpośrednio: Icon → Button)");
    expect(screen.getByTestId("impact-components")).toHaveTextContent("Card (pośrednio: Icon → Button → Card)");
    expect(screen.getByTestId("impact-instances")).toHaveTextContent("Instancje: 4");
    expect(screen.getByTestId("impact-instances")).toHaveTextContent("Karta w hero (strona Main)");
    expect(screen.getByTestId("impact-instances")).toHaveTextContent("(w komponencie Card)");
    expect(screen.getByTestId("impact-frames")).toHaveTextContent("Hero");
    expect(screen.getByTestId("impact-frames")).toHaveTextContent("Ikony");
    expect(screen.getByTestId("impact-frames")).not.toHaveTextContent("Unused");

    fireEvent.change(screen.getByLabelText("Nazwa"), { target: { value: "Glyph" } });
    fireEvent.click(impact.getByLabelText("Rozumiem wpływ zmiany na powyższe zależności"));
    fireEvent.click(screen.getByRole("button", { name: /Zapisz zmiany/ }));
    expect(api.store.getDocument().components.find((c) => c.id.value === "comp-icon")!.name).toBe("Glyph");
    expect(reports.at(-1)).toMatchObject({ err: false });

    api.store.undo();
    expect(api.store.getDocument().components.find((c) => c.id.value === "comp-icon")!.name).toBe("Icon");
  });

  it("saving without confirming the impact is blocked and the document stays; a component nothing depends on saves at once", () => {
    const api = createApi(iconDoc());
    const reports: Array<{ m: string; err: boolean }> = [];
    mount(api, reports);
    select("Icon");
    const before = canonicalJson(api.store.getDocument());
    const revision = api.store.getDocument().manifest.revision;

    fireEvent.change(screen.getByLabelText("Nazwa"), { target: { value: "Glyph" } });
    fireEvent.click(screen.getByRole("button", { name: /Zapisz zmiany/ }));
    expect(reports.at(-1)).toMatchObject({ err: true });
    expect(reports.at(-1)!.m).toMatch(/Potwierdź wpływ/);
    expect(canonicalJson(api.store.getDocument())).toBe(before);
    expect(api.store.getDocument().manifest.revision).toBe(revision);

    select("Unused");
    expect(screen.getByTestId("impact-empty")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Nazwa"), { target: { value: "Unused 2" } });
    fireEvent.click(screen.getByRole("button", { name: /Zapisz zmiany/ }));
    expect(api.store.getDocument().components.find((c) => c.id.value === "comp-unused")!.name).toBe("Unused 2");
  });
});
