import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { canonicalJson, resolveInstance } from "@layouthero/core";
import { ComponentLibrarySection } from "./ComponentLibrarySection.tsx";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { StoreHarness, createApi, instanceOf, makeDsDoc, textCard } from "./dsUi.fixture.tsx";

const docOld = () =>
  makeDsDoc({
    components: [textCard("comp-old", "Old card", "Old card"), textCard("comp-new", "New card", "New card")],
    nodes: [instanceOf("inst-old", "comp-old")],
  });

function mountLibrary(api: ReturnType<typeof createApi>, reports: Array<{ m: string; err: boolean }>) {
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

function mountInspector(api: ReturnType<typeof createApi>, id: string) {
  return render(
    <StoreHarness api={api}>
      {(p) => (
        <ComponentInstanceInspector
          document={p.document}
          pageId="page-1"
          node={p.document.manifest.pages[0]!.nodes.find((n) => n.id.value === id)!}
          disabled={false}
          onCommand={p.onCommand}
          onPreview={p.onPreview}
          onError={p.onError}
          onInfo={p.onInfo}
        />
      )}
    </StoreHarness>,
  );
}

const pick = (name: string) =>
  fireEvent.click(within(screen.getByTestId("component-library-list")).getByText(name).closest("button")!);
const comp = (api: ReturnType<typeof createApi>, id: string) =>
  api.store.getDocument().components.find((c) => c.id.value === id)!;
const nodes = (api: ReturnType<typeof createApi>) => api.store.getDocument().manifest.pages[0]!.nodes;

function fillDeprecation(msg: string, date: string, replacement: string) {
  const panel = within(screen.getByTestId("component-deprecation"));
  fireEvent.change(panel.getByLabelText("Komunikat wycofania"), { target: { value: msg } });
  fireEvent.change(panel.getByLabelText(/Data wycofania/), { target: { value: date } });
  fireEvent.change(panel.getByLabelText("Zamiennik"), { target: { value: replacement } });
  return panel;
}

describe("DS12 UI: deprecating a component", () => {
  it("marks a component deprecated, shows the badge and the replacement, keeps instances; a new pick suggests the replacement", () => {
    const api = createApi(docOld());
    const reports: Array<{ m: string; err: boolean }> = [];
    mountLibrary(api, reports);
    pick("Old card");
    const panel = fillDeprecation("Use the replacement card.", "2026-12-19", "comp-new");
    fireEvent.click(panel.getByRole("button", { name: "Wycofaj komponent" }));

    expect(comp(api, "comp-old").deprecation).toMatchObject({
      message: "Use the replacement card.",
      date: "2026-12-19",
      replacement_id: { value: "comp-new" },
    });
    expect(screen.getByTestId("deprecated-badge-comp-old")).toHaveTextContent("Wycofany");
    expect(screen.getByTestId("deprecation-status")).toHaveTextContent("Instancje: 1");
    expect(screen.getByTestId("deprecation-replacement")).toHaveTextContent("New card");
    expect(nodes(api).find((n) => n.id.value === "inst-old")!.component_ref?.value).toBe("comp-old");
    expect(
      resolveInstance(api.store.getDocument(), nodes(api).find((n) => n.id.value === "inst-old")!, "light")
        .diagnostics,
    ).toEqual([]);

    fireEvent.click(panel.getByRole("button", { name: "Wstaw zamiennik New card" }));
    const inserted = nodes(api).filter((n) => n.kind === "instance" && n.component_ref?.value === "comp-new");
    expect(inserted).toHaveLength(1);
    expect(nodes(api).some((n) => n.id.value === "inst-old")).toBe(true);

    api.store.undo(); // the insert
    api.store.undo(); // the deprecation
    expect(comp(api, "comp-old").deprecation).toBeUndefined();
    expect(reports.every((r) => !r.err)).toBe(true);
  });

  it("an invalid date or an empty message is refused and the document stays; without a replacement the instances stay", () => {
    const api = createApi(docOld());
    const reports: Array<{ m: string; err: boolean }> = [];
    mountLibrary(api, reports);
    pick("Old card");
    const before = canonicalJson(api.store.getDocument());
    const revision = api.store.getDocument().manifest.revision;

    let panel = fillDeprecation("Wycofany", "19-12-2026", "");
    fireEvent.click(panel.getByRole("button", { name: "Wycofaj komponent" }));
    expect(reports.at(-1)).toMatchObject({ err: true });
    expect(reports.at(-1)!.m).toMatch(/date must be YYYY-MM-DD/);
    expect(canonicalJson(api.store.getDocument())).toBe(before);

    panel = fillDeprecation("   ", "2026-12-19", "");
    fireEvent.click(panel.getByRole("button", { name: "Wycofaj komponent" }));
    expect(reports.at(-1)!.m).toMatch(/message must be non-empty/);
    expect(canonicalJson(api.store.getDocument())).toBe(before);
    expect(api.store.getDocument().manifest.revision).toBe(revision);

    panel = fillDeprecation("No replacement yet.", "2026-12-19", "");
    fireEvent.click(panel.getByRole("button", { name: "Wycofaj komponent" }));
    expect(screen.getByTestId("deprecation-no-replacement")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Wstaw zamiennik/ })).not.toBeInTheDocument();
    expect(nodes(api).map((n) => n.id.value)).toEqual(["inst-old"]);
    expect(comp(api, "comp-old")).toBeDefined();
  });

  it("the inspector of a deprecated instance suggests the replacement without swapping on its own", () => {
    const base = docOld();
    base.components[0]!.deprecation = {
      message: "Use the replacement card.",
      replacement_id: { value: "comp-new" },
      date: "2026-12-19",
    };
    const api = createApi(base);
    mountInspector(api, "inst-old");
    expect(screen.getByTestId("instance-deprecation")).toHaveTextContent("Use the replacement card.");
    expect(screen.getByTestId("instance-replacement")).toHaveTextContent("New card");
    const select = screen.getByLabelText("Zamień na") as HTMLSelectElement;
    expect(select.value).toBe("comp-new");
    // nothing was replaced without confirmation
    expect(nodes(api)[0]!.component_ref?.value).toBe("comp-old");
    fireEvent.click(screen.getByRole("button", { name: "Zamień instancję" }));
    expect(nodes(api)[0]!.component_ref?.value).toBe("comp-new");
  });
});
