// V5-F01: the editor refuses a project that needs a later build by the name of the feature, in both
// languages and on every way in, and keeps what is stored byte for byte.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeArchiveBytes, encodeArchiveBytes } from "@layouthero/core";
import App from "../App.tsx";
import { translate, setLocale, resetLocaleCacheForTests } from "../i18n/index.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { resetPreferencesCacheForTests } from "../preferences.ts";
import { createBlankDocument, createCheckpointRepository, type IndexedDbCheckpointRepository } from "./index.ts";
import { recoveryKey, writeRecoveryCopy } from "./recoveryCopy.ts";
import { deserializeAndValidateDocument, validateAndSerializeDocument } from "./serialization.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./__tests__/mockIndexedDb.ts";

const SET = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../packages/core/src/__fixtures__/v4-baseline");
const FUTURE = "export.settings.1";

const setFile = (name: string): Buffer => fs.readFileSync(path.join(SET, name));

/** The set's archive as a later build would leave it: its manifest requires one more feature. */
const newerArchive = (): Uint8Array =>
  encodeArchiveBytes(
    decodeArchiveBytes(new Uint8Array(setFile("text.lhproj"))).entries.map((entry) => {
      if (entry.name !== "manifest.json") return entry;
      const manifest = JSON.parse(new TextDecoder().decode(entry.data));
      manifest.required_features.push(FUTURE);
      return { name: entry.name, data: new TextEncoder().encode(JSON.stringify(manifest)) };
    }),
  );

const newerJson = (stored: string): string => {
  const wire = JSON.parse(stored);
  wire.manifest.required_features = [...(wire.manifest.required_features ?? []), FUTURE];
  return JSON.stringify(wire);
};

let env: MockIndexedDbEnvironment;

const repo = (): IndexedDbCheckpointRepository =>
  createCheckpointRepository({
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    tabId: `tab-${Math.random().toString(36).slice(2)}`,
  });

const rows = () =>
  JSON.stringify([...env.databases.values()].map((database) => [...database.data].map(([name, data]) => [name, [...data]])));

async function seed() {
  const blank = createBlankDocument({ title: "Stored" });
  if (!blank.ok) throw new Error(blank.error.message);
  const repository = repo();
  const created = await repository.createProject({ title: "Stored", initialDocument: blank.value });
  if (!created.ok) throw new Error(created.error.message);
  await repository.close();
  return created.value;
}

function boot(projectId: string, pageId: string) {
  window.history.pushState({}, "", `/p/${projectId}/design/${pageId}`);
  return render(<App />);
}

beforeEach(() => {
  env = new MockIndexedDbEnvironment();
  vi.stubGlobal("indexedDB", env.factory);
  window.localStorage.clear();
  resetPreferencesCacheForTests();
  resetLocaleCacheForTests();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  resetLocaleCacheForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("an old project in the editor", () => {
  it("is saved byte for byte when nothing changed", () => {
    const files = [SET, path.join(SET, "../v41-layers")].flatMap((dir) =>
      fs.readdirSync(dir).filter((entry) => entry.endsWith(".json") && entry !== "set.json").map((entry) => path.join(dir, entry)),
    );
    expect(files.length).toBeGreaterThanOrEqual(15);
    for (const name of files) {
      const stored = fs.readFileSync(name).toString();
      const read = deserializeAndValidateDocument(stored);
      if (!read.ok) throw new Error(`${name}: ${read.error.message}`);
      const written = validateAndSerializeDocument(read.value.document);
      if (!written.ok) throw new Error(`${name}: ${written.error.message}`);
      expect(written.value.json, name).toBe(stored);
    }
  });
});

describe("a project that needs a later build", () => {
  it.each(["en", "pl"] as const)("is refused on import with the feature named (%s)", async (locale) => {
    setLocale(locale);
    const repository = repo();
    const bytes = newerArchive();
    const copy = bytes.slice();
    const imported = await repository.importProjectArchive({ bytes });
    if (imported.ok) throw new Error("imported");
    const message = storageErrorMessage(imported.error);
    expect(message).toContain(translate(locale, "projects.err.plikUtworzonyWNowszejWersji"));
    console.log(`editor import (${locale}): ${message}`);
    expect(message).toContain(FUTURE);
    expect(bytes).toEqual(copy);
    await repository.close();
  });

  it("is named on the screen that does not open it, and the stored project keeps its bytes", async () => {
    const project = await seed();
    const row = [...env.databases.values()][0]!.data.get("projects")!.get(project.projectId) as { documentJson: string };
    row.documentJson = newerJson(row.documentJson);
    const before = rows();

    boot(project.projectId, project.document.manifest.pages[0]!.id.value);

    expect(await screen.findByTestId("project-newer-format")).toHaveTextContent(FUTURE);
    expect(rows()).toBe(before);
  });

  it("is named when a close-time copy needs it, and the copy stays", async () => {
    const project = await seed();
    const next = structuredClone(project.document);
    next.manifest.revision += 1;
    writeRecoveryCopy(
      { projectId: project.projectId, document: next, baseRevision: project.revision, baseDocumentRevision: project.documentRevision, ops: null },
      { storage: window.localStorage, sessionId: "tab-closed", appVersion: "9" },
    );
    const key = recoveryKey(project.projectId, "tab-closed");
    const record = JSON.parse(window.localStorage.getItem(key)!);
    record.documentJson = newerJson(record.documentJson);
    window.localStorage.setItem(key, JSON.stringify(record));
    const before = window.localStorage.getItem(key);

    boot(project.projectId, project.document.manifest.pages[0]!.id.value);

    expect(await screen.findByTestId("recovery-newer")).toHaveTextContent(FUTURE);
    expect(window.localStorage.getItem(key)).toBe(before);
  });

  it("is named when its file is imported inside the editor, and nothing changes", async () => {
    const project = await seed();
    boot(project.projectId, project.document.manifest.pages[0]!.id.value);
    const menu = await screen.findByRole("button", { name: /^Projekt/ }, { timeout: 30_000 });
    const before = rows();

    fireEvent.click(menu);
    fireEvent.click(screen.getByRole("menuitem", { name: translate("pl", "design.import") }));
    const dialog = await screen.findByRole("dialog", { name: translate("pl", "import.title") });
    const file = new File([newerArchive()], "newer.lhproj");
    fireEvent.change(dialog.querySelector('input[type="file"]')!, { target: { files: [file] } });
    fireEvent.click(await screen.findByRole("button", { name: translate("pl", "import.confirm") }));

    await waitFor(() => expect(window.document.body).toHaveTextContent(FUTURE));
    expect(rows()).toBe(before);
  });
});
