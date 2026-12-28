import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { canonicalJson } from "@layouthero/core";
import { ComponentLibrarySection } from "./ComponentLibrarySection.tsx";
import { StoreHarness, createApi, instanceOf, makeDsDoc, textCard } from "./dsUi.fixture.tsx";

function migrationDoc(badLast: boolean) {
  const source = textCard("comp-old", "Old", "Old", { properties: [{ name: "label", type: "text", default: "Old" }] });
  const target = textCard("comp-new", "New", "New", { properties: [{ name: "caption", type: "text", default: "New" }] });
  const nodes = Array.from({ length: 20 }, (_, i) =>
    instanceOf(`inst-${String(i).padStart(2, "0")}`, "comp-old", {
      name: `Inst ${i}`,
      overrides: { label: `Item ${i}`, ...(badLast && i === 19 ? { legacyFlag: true } : {}) },
    }),
  );
  return makeDsDoc({ components: [source, target], nodes });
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

const nodes = (api: ReturnType<typeof createApi>) => api.store.getDocument().manifest.pages[0]!.nodes;

function openMigration() {
  fireEvent.click(within(screen.getByTestId("component-library-list")).getByText("Old").closest("button")!);
  const panel = within(screen.getByTestId("instance-migration"));
  fireEvent.change(panel.getByLabelText("Nowy komponent"), { target: { value: "comp-new" } });
  return panel;
}

describe("DS13 UI: review and batch migration of instances", () => {
  it("shows the plan for 20 instances and applies it with one click; one undo reverts all", () => {
    const api = createApi(migrationDoc(false));
    const reports: Array<{ m: string; err: boolean }> = [];
    mount(api, reports);
    const panel = openMigration();
    fireEvent.change(panel.getByLabelText("Pole label"), { target: { value: "caption" } });

    expect(screen.getAllByTestId("migration-item")).toHaveLength(20);
    expect(screen.queryByTestId("migration-blocked")).not.toBeInTheDocument();
    // the preview saved nothing
    expect(nodes(api).every((n) => n.component_ref?.value === "comp-old")).toBe(true);

    const revision = api.store.getDocument().manifest.revision;
    fireEvent.click(panel.getByRole("button", { name: "Zatwierdź przeniesienie instancji (20)" }));
    expect(api.store.getDocument().manifest.revision).toBe(revision + 1); // one operation
    for (let i = 0; i < 20; i++) {
      const n = nodes(api).find((x) => x.id.value === `inst-${String(i).padStart(2, "0")}`)!;
      expect(n.kind).toBe("instance");
      expect(n.component_ref?.value).toBe("comp-new");
      expect(n.overrides).toEqual({ caption: `Item ${i}` });
    }
    expect(reports.at(-1)).toMatchObject({ err: false });

    api.store.undo();
    expect(nodes(api).every((n) => n.component_ref?.value === "comp-old")).toBe(true);
    expect(nodes(api)[0]!.overrides).toEqual({ label: "Item 0" });
  });

  it("shows properties made with an id by their names and maps to the property's key", () => {
    const source = textCard("comp-old", "Old", "Old", { properties: [{ id: "p-title", name: "Title", type: "text", default: "Old" }] });
    const target = textCard("comp-new", "New", "New", { properties: [{ id: "p-caption", name: "Caption", type: "text", default: "New" }] });
    const node = instanceOf("inst-00", "comp-old", { name: "Inst 0", overrides: { "p-title": "Item" } });
    const api = createApi(makeDsDoc({ components: [source, target], nodes: [node] }));
    mount(api, []);
    const panel = openMigration();
    const field = panel.getByLabelText("Pole Title");
    expect(within(field).getByRole("option", { name: "→ Caption" })).toHaveValue("p-caption");
    fireEvent.change(field, { target: { value: "p-caption" } });
    expect(screen.queryByTestId("migration-blocked")).not.toBeInTheDocument();
    expect(screen.getByTestId("migration-item")).toHaveTextContent('Inst 0: {"Caption":"Item"}');
    fireEvent.click(panel.getByRole("button", { name: "Zatwierdź przeniesienie instancji (1)" }));
    expect(nodes(api)[0]!.overrides).toEqual({ "p-caption": "Item" });
  });

  it("an unresolved conflict blocks the whole batch and the document stays; dropping the field unblocks", () => {
    const api = createApi(migrationDoc(true));
    const reports: Array<{ m: string; err: boolean }> = [];
    mount(api, reports);
    const panel = openMigration();
    fireEvent.change(panel.getByLabelText("Pole label"), { target: { value: "caption" } });
    const before = canonicalJson(api.store.getDocument());
    const revision = api.store.getDocument().manifest.revision;

    expect(screen.getByTestId("migration-blocked")).toHaveTextContent("Nierozwiązane konflikty: 1");
    expect(screen.getByText(/nie dopuszcza zmiany „Właściwość legacyFlag”/)).toBeInTheDocument();
    const apply = panel.getByRole("button", { name: "Zatwierdź przeniesienie instancji (20)" });
    expect(apply).toBeDisabled();
    fireEvent.click(apply);
    expect(canonicalJson(api.store.getDocument())).toBe(before);
    expect(api.store.getDocument().manifest.revision).toBe(revision);
    expect(nodes(api).every((n) => n.component_ref?.value === "comp-old")).toBe(true);

    // dropping the field on purpose resolves the conflict
    fireEvent.change(panel.getByLabelText("Pole legacyFlag"), { target: { value: "__drop__" } });
    expect(screen.queryByTestId("migration-blocked")).not.toBeInTheDocument();
    fireEvent.click(panel.getByRole("button", { name: "Zatwierdź przeniesienie instancji (20)" }));
    const last = nodes(api).find((n) => n.id.value === "inst-19")!;
    expect(last.component_ref?.value).toBe("comp-new");
    expect(last.overrides).toEqual({ caption: "Item 19" });
  });

  it("leaving out the conflicting instance lets the others migrate", () => {
    const api = createApi(migrationDoc(true));
    mount(api, []);
    const panel = openMigration();
    fireEvent.change(panel.getByLabelText("Pole label"), { target: { value: "caption" } });
    fireEvent.click(panel.getByLabelText("Inst 19"));
    fireEvent.click(panel.getByRole("button", { name: "Zatwierdź przeniesienie instancji (19)" }));
    expect(nodes(api).filter((n) => n.component_ref?.value === "comp-new")).toHaveLength(19);
    expect(nodes(api).find((n) => n.id.value === "inst-19")!.component_ref?.value).toBe("comp-old");
  });
});
