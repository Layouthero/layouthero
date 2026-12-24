// A library version is hashed in the form the file keeps. Hashed as drawn, it differed from the
// version the journal makes again, and every later save of the project was refused.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DocumentStore, createOwnerActor, toJson } from "@layouthero/core";
import { LocalProjectContext } from "../components/LocalProjectContext";
import { createCheckpointRepository, createProjectSession } from "../storage/index";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb";
import { ProjectDesign } from "./ProjectDesign";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("a project saves after a component drawn here is published as a library version", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("no engine in jsdom")));
  const env = new MockIndexedDbEnvironment();
  const repository = createCheckpointRepository({ dbName: "library-version", tabId: "tab", indexedDB: env.factory, broadcastChannelFactory: createMockBroadcastChannelBus() });
  const created = await repository.createProject({ title: "Wersje" });
  if (!created.ok) throw created.error;
  const { projectId } = created.value;
  const opened = await repository.open(projectId);
  if (!opened.ok) throw opened.error;
  const session = createProjectSession({ repository, projectId, initialProject: opened.value, autosaveDebounceMs: 60_000 });
  const commands = new DocumentStore({ document: opened.value.document, defaultActor: createOwnerActor("owner") });
  render(
    <LocalProjectContext.Provider value={{ opened: opened.value, commands, session }}>
      <MemoryRouter initialEntries={[`/p/${projectId}/design/${opened.value.document.manifest.pages[0]!.id.value}`]}>
        <Routes>
          <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
        </Routes>
      </MemoryRouter>
    </LocalProjectContext.Provider>,
  );
  const canvas = await screen.findByRole("application", { name: "Płótno projektu" });
  fireEvent.keyDown(canvas, { key: "r" });
  fireEvent.keyDown(canvas, { key: "Enter" });
  fireEvent.click(await screen.findByRole("treeitem", { name: /prostokąt/i }));
  fireEvent.click(screen.getByRole("tab", { name: "Biblioteka" }));
  const library = within(screen.getByTestId("library-panel"));
  fireEvent.change(library.getByTestId("library-section"), { target: { value: "components" } });
  fireEvent.change(screen.getByLabelText("Nazwa komponentu"), { target: { value: "Przycisk" } });
  fireEvent.click(screen.getByRole("button", { name: "Utwórz komponent" }));
  await waitFor(() => expect(commands.getDocument().components).toHaveLength(1));
  expect((await session.save()).ok).toBe(true);

  fireEvent.change(library.getByTestId("library-section"), { target: { value: "versions" } });
  fireEvent.change(screen.getByLabelText("Numer nowej wersji"), { target: { value: "v1" } });
  fireEvent.click(screen.getByRole("button", { name: "Opublikuj wersję" }));
  await waitFor(() => expect(commands.getDocument().library?.releases).toHaveLength(1));
  expect(await session.save()).toMatchObject({ ok: true });

  const again = await repository.open(projectId);
  expect(again.ok && toJson(again.value.document)).toBe(toJson(commands.getDocument()));
  session.dispose();
  await repository.close();
});
