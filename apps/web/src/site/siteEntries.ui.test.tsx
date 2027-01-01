// @vitest-environment jsdom
// The ways into "Page settings" and "Site settings": the menus, the list of commands and Deliver.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DocumentStore, createOwnerActor } from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext.ts";
import { setLocale, translateCount } from "../i18n/index.ts";
import { Deliver } from "../routes/Deliver.tsx";
import { ProjectDesign } from "../routes/ProjectDesign.tsx";
import { createCheckpointRepository, createProjectSession, type ProjectStorageSession } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { walk } from "./harness.test.util.tsx";

let session: ProjectStorageSession | null = null;
beforeEach(() => setLocale("en"));
afterEach(() => {
  cleanup();
  session?.dispose();
});

async function route() {
  const env = new MockIndexedDbEnvironment();
  const repository = createCheckpointRepository({ dbName: "layouthero-site-entries", tabId: "tab-site", indexedDB: env.factory, broadcastChannelFactory: createMockBroadcastChannelBus() });
  const document = walk();
  document.manifest.project_id = { value: "proj-site" };
  const created = await repository.createProject({ projectId: "proj-site", title: "Walk", initialDocument: document });
  if (!created.ok) throw new Error(created.error.message);
  session = createProjectSession({ repository, projectId: "proj-site", initialProject: created.value, autosaveDebounceMs: null });
  const project: LocalProject = { opened: created.value, commands: new DocumentStore({ document: created.value.document }), session };
  render(
    <MemoryRouter initialEntries={["/p/proj-site/design/page-2"]}>
      <LocalProjectContext.Provider value={project}>
        <Routes>
          <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
        </Routes>
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: /Page actions/ });
}

async function command(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "Commands" }));
  const search = await screen.findByRole("searchbox", { name: /Search/ });
  fireEvent.change(search, { target: { value: name } });
  fireEvent.keyDown(search, { key: "Enter" });
}

describe("the way to Page settings", () => {
  it("is in the menu of the page", async () => {
    await route();
    fireEvent.click(screen.getByRole("button", { name: /Page actions/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Page settings" }));
    const window_ = await screen.findByRole("dialog", { name: "Page settings" });
    expect((within(window_).getByRole("textbox", { name: "Title" }) as HTMLInputElement).placeholder).toBe("About us – Walk");
    fireEvent.click(within(window_).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Page settings" })).toBeNull());
  });

  it("is in the list of commands", async () => {
    await route();
    await command("Page settings");
    expect(await screen.findByRole("dialog", { name: "Page settings" })).toBeInTheDocument();
  });
});

describe("the way to Site settings", () => {
  it("is in the menu of the project", async () => {
    await route();
    fireEvent.click(screen.getByRole("button", { name: /^Project/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Site settings" }));
    expect(await screen.findByRole("dialog", { name: "Site settings" })).toBeInTheDocument();
  });

  it("is in the list of commands", async () => {
    await route();
    await command("Site settings");
    expect(await screen.findByRole("dialog", { name: "Site settings" })).toBeInTheDocument();
  });

  it("stands on Deliver next to the website, and saves from there", async () => {
    const commands = new DocumentStore({ document: walk(), defaultActor: createOwnerActor("owner-1") });
    const saved: string[] = [];
    const deliverSession = {
      getNamedPoints: () => [],
      markDirty: () => saved.push("dirty"),
      save: async () => ({ ok: true }),
      listAssets: async () => ({ ok: true as const, value: { assets: [] as never[], rejected: [] as [] } }),
    } as unknown as LocalProject["session"];
    render(
      <LocalProjectContext.Provider value={{ opened: { projectId: "p" } as LocalProject["opened"], commands, session: deliverSession }}>
        <Deliver />
      </LocalProjectContext.Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Site settings" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Address" }), { target: { value: "https://example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(commands.getDocument().manifest.site).toEqual({ url: "https://example.com" }));
    expect(saved).toEqual(["dirty"]);
  });
});

  it("shows the own-files line next to website download only when files exist, and opens Site settings", async () => {
    const doc = walk();
    const commands = new DocumentStore({ document: doc, defaultActor: createOwnerActor("owner-1") });
    const deliverSession = {
      getNamedPoints: () => [],
      markDirty: () => undefined,
      save: async () => ({ ok: true }),
      listAssets: async () => ({ ok: true as const, value: { assets: [] as never[], rejected: [] as [] } }),
    } as unknown as LocalProject["session"];

    render(
      <LocalProjectContext.Provider value={{ opened: { projectId: "p" } as LocalProject["opened"], commands, session: deliverSession }}>
        <Deliver />
      </LocalProjectContext.Provider>,
    );
    await screen.findByRole("button", { name: "Site settings" });
    expect(screen.queryByRole("button", { name: /files? of your own/i })).toBeNull();
    cleanup();

    doc.manifest.site = {
      files: [
        { path: "a.txt", text: "1" },
        { path: "b.txt", text: "2" },
        { path: "c.txt", text: "3" },
      ],
    };
    const commandsWithFiles = new DocumentStore({ document: doc, defaultActor: createOwnerActor("owner-1") });
    render(
      <LocalProjectContext.Provider value={{ opened: { projectId: "p" } as LocalProject["opened"], commands: commandsWithFiles, session: deliverSession }}>
        <Deliver />
      </LocalProjectContext.Provider>,
    );
    const filesLink = await screen.findByRole("button", { name: "With 3 files of your own" });
    fireEvent.click(filesLink);
    expect(await screen.findByRole("dialog", { name: "Site settings" })).toBeInTheDocument();

    expect(translateCount("en", "deliver.siteFiles", 1)).toBe("With 1 file of your own");
    expect(translateCount("pl", "deliver.siteFiles", 1)).toBe("Z 1 własnym plikiem");
    expect(translateCount("pl", "deliver.siteFiles", 3)).toBe("Z 3 własnymi plikami");
    expect(translateCount("pl", "deliver.siteFiles", 5)).toBe("Z 5 własnymi plikami");
  });
