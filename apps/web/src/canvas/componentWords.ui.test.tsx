/** V5-F10: the description of a component and the words to find it by, in the library and on an instance. */
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { parseId, type Component } from "@layouthero/core";
import { ComponentLibrarySection } from "./ComponentLibrarySection.tsx";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { StoreHarness, createApi, instanceOf, makeDsDoc, textCard } from "./dsUi.fixture.tsx";

const document = (more: Partial<Component> = {}) =>
  makeDsDoc({
    components: [{ ...textCard("comp-a", "Alert", "Alert"), ...more }, textCard("comp-b", "Badge", "Badge")],
    nodes: [instanceOf("inst-a", "comp-a")],
  });

function mountLibrary(api: ReturnType<typeof createApi>, reports: string[] = []) {
  return render(
    <StoreHarness api={api}>
      {(p) => <ComponentLibrarySection document={p.document} pageId="page-1" selectedNode={null} onCommand={p.onCommand} onPreview={p.onPreview} report={(message) => void reports.push(message)} />}
    </StoreHarness>,
  );
}

function mountInstance(api: ReturnType<typeof createApi>) {
  return render(
    <StoreHarness api={api}>
      {(p) => (
        <ComponentInstanceInspector document={p.document} pageId="page-1" node={p.document.manifest.pages[0]!.nodes[0]!} disabled={false} onCommand={p.onCommand} onPreview={p.onPreview} onError={p.onError} onInfo={p.onInfo} />
      )}
    </StoreHarness>,
  );
}

const first = (api: ReturnType<typeof createApi>) => api.store.getDocument().components[0]!;
// With nothing found there is no list at all.
const names = () => {
  const list = screen.queryByTestId("component-library-list");
  return list ? within(list).queryAllByRole("button").map((button) => button.textContent ?? "").filter((text) => /Alert|Badge/.test(text)) : [];
};
const save = () => fireEvent.submit(screen.getByLabelText("Opis").closest("form")!);
const acknowledge = () => screen.queryAllByRole("checkbox").forEach((box) => !(box as HTMLInputElement).checked && box.closest("form, [data-testid='component-impact']") && fireEvent.click(box));

describe("the words of a component", () => {
  afterEach(cleanup);
  it("are written with its name, shown in its details, and leave with an empty field", () => {
    const api = createApi(document());
    mountLibrary(api);
    fireEvent.change(screen.getByLabelText("Opis"), { target: { value: " Says that something went wrong. " } });
    fireEvent.change(screen.getByLabelText("Słowa do wyszukiwania"), { target: { value: "error, Błąd ,, " } });
    acknowledge();
    save();
    expect(first(api)).toMatchObject({ description: "Says that something went wrong.", keywords: ["error", "Błąd"] });
    expect(screen.getByTestId("component-description").textContent).toBe("Says that something went wrong.");

    fireEvent.change(screen.getByLabelText("Opis"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Słowa do wyszukiwania"), { target: { value: "" } });
    acknowledge();
    save();
    expect(first(api)).not.toHaveProperty("description");
    expect(first(api)).not.toHaveProperty("keywords");
    expect(screen.queryByTestId("component-description")).toBeNull();
  });

  it("refuses a description past 2000 characters with a sentence, and writes nothing", () => {
    const api = createApi(document());
    const reports: string[] = [];
    mountLibrary(api, reports);
    fireEvent.change(screen.getByLabelText("Opis"), { target: { value: "a".repeat(2001) } });
    acknowledge();
    save();
    expect(reports.at(-1)).toBe("Opis może mieć co najwyżej 2000 znaków.");
    expect(api.store.getDocument().manifest.revision).toBe(1);
  });

  it("are refused with a plain sentence over the limit, and nothing is written", () => {
    const api = createApi(document());
    const reports: string[] = [];
    mountLibrary(api, reports);
    fireEvent.change(screen.getByLabelText("Słowa do wyszukiwania"), { target: { value: "a".repeat(41) } });
    acknowledge();
    save();
    expect(reports.at(-1)).toBe("Najwyżej 20 słów po 40 znaków.");
    expect(api.store.getDocument().manifest.revision).toBe(1);
  });

  it("are searched without case and marks", () => {
    mountLibrary(createApi(document({ keywords: ["Błąd"], description: "Shows a message" })));
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "blad" } });
    expect(names()).toHaveLength(1);
    expect(names()[0]).toContain("Alert");
    fireEvent.change(search, { target: { value: "MESSAGE" } });
    expect(names()).toHaveLength(1);
    fireEvent.change(search, { target: { value: "nothing" } });
    expect(names()).toHaveLength(0);
  });

  it("are shown on an instance, as the pinned release has them", () => {
    const api = createApi(document({ description: "Old words" }));
    mountInstance(api);
    expect(screen.getByTestId("component-description").textContent).toBe("Old words");
    cleanup();
    const run = (operations: Parameters<typeof api.store.applyBatch>[0]["operations"]) => expect(api.store.applyBatch({ expected_revision: api.store.getRevision(), operations }).ok).toBe(true);
    run([{ kind: "PublishLibraryRelease", version: "v1" }]);
    run([{ kind: "UpdateComponent", id: parseId("comp-a"), patch: { description: "New words" } }, { kind: "PinLibraryRelease", version: "v1" }]);
    mountInstance(api);
    expect(screen.getByTestId("component-description").textContent).toBe("Old words");
  });
});
