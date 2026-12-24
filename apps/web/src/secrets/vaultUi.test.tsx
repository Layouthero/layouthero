// D16 jsdom UI: vault settings flows, the AI profile key fields, and the inline unlock prompt.
// Fake secrets and passphrases only. A low PBKDF2 iteration count keeps this fast (the production
// parameters are asserted in vault.test.ts).
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { MockIndexedDbEnvironment } from "../storage/__tests__/mockIndexedDb.ts";
import { SettingsConnections } from "../routes/Connections";
import { openConnection } from "../test/connections.ts";
import { AiAssistDock } from "../ai/AiAssistDock.tsx";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { runAiProposal, setAiProviderFactoryForTests } from "../ai/aiPipeline.ts";
import { getAiProfilesSnapshot, saveAiProfile } from "../ai/aiProfiles.ts";
import { FakeProvider, greenFrameOperations } from "../ai/aiTest.fixture.ts";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests } from "../preferences.ts";
import { resetLocaleCacheForTests, setLocale } from "../i18n/index.ts";
import { ProposalEngine } from "@layouthero/proposal";
import { VAULT_DB_NAME, VAULT_META_STORE, VAULT_SECRETS_STORE, SecretVault, getSecretVault, resetSecretVaultForTests, setVaultEnvForTests } from "./vault.ts";

const FAKE_KEY = "sk-test-FAKE-ui-0000000000000000";
const PASS = "fake passphrase ui 123";
const PASS_2 = "fake passphrase ui 456";

let env: MockIndexedDbEnvironment;

beforeEach(() => {
  window.localStorage.clear();
  resetPreferencesCacheForTests();
  resetLocaleCacheForTests();
  env = new MockIndexedDbEnvironment();
  setVaultEnvForTests({ indexedDB: env.factory, iterations: 1000 });
  resetSecretVaultForTests(new SecretVault());
});
afterEach(() => {
  cleanup();
  setAiProviderFactoryForTests(null);
  resetSecretVaultForTests(null);
  setVaultEnvForTests(null);
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

function rawDump(): string {
  const rows: unknown[] = [];
  for (const store of [VAULT_META_STORE, VAULT_SECRETS_STORE]) {
    for (const key of env.readRawStoreKeys(VAULT_DB_NAME, store)) rows.push(env.readRawRecord(VAULT_DB_NAME, store, key));
  }
  return JSON.stringify(rows);
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

const state = () => screen.getByTestId("vault-state").getAttribute("data-state");

async function createVaultViaUi() {
  render(<SettingsConnections />);
  openConnection("keys");
  await screen.findByTestId("vault-create");
  type("Hasło magazynu", PASS);
  type("Powtórz hasło", PASS);
  fireEvent.click(screen.getByRole("button", { name: "Utwórz magazyn" }));
  await waitFor(() => expect(state()).toBe("unlocked"));
}

describe("vault settings", () => {
  it("shows the no-recovery warning and the length hint at creation, and validates the passphrase", async () => {
    render(<SettingsConnections />);
    openConnection("keys");
    const create = await screen.findByTestId("vault-create");
    expect(within(create).getByTestId("vault-no-recovery").textContent).toMatch(/Nie ma odzyskiwania hasła/);
    expect(create.textContent).toMatch(/Co najmniej 12 znaków/);
    expect(state()).toBe("absent");

    type("Hasło magazynu", "short");
    type("Powtórz hasło", "short");
    fireEvent.click(screen.getByRole("button", { name: "Utwórz magazyn" }));
    expect((await screen.findByTestId("vault-notice")).textContent).toMatch(/za krótkie/);

    type("Hasło magazynu", PASS);
    type("Powtórz hasło", `${PASS}!`);
    fireEvent.click(screen.getByRole("button", { name: "Utwórz magazyn" }));
    await waitFor(() => expect(screen.getByTestId("vault-notice").textContent).toMatch(/nie są takie same/));
    expect(state()).toBe("absent");
  });

  it("creates, adds, lists labels only, replaces, deletes, locks and unlocks", async () => {
    await createVaultViaUi();
    expect(await screen.findByTestId("vault-empty")).toBeInTheDocument();

    type("Nazwa klucza", "Mój serwer");
    type("Wartość klucza", FAKE_KEY);
    fireEvent.click(screen.getByRole("button", { name: "Dodaj klucz" }));
    const row = await screen.findByTestId("vault-secret");
    expect(row.textContent).toContain("Mój serwer");
    // The value is never displayed or left in a field.
    expect(document.body.textContent).not.toContain(FAKE_KEY);
    expect((screen.getByLabelText("Wartość klucza") as HTMLInputElement).value).toBe("");
    expect(document.body.innerHTML).not.toContain(FAKE_KEY);

    fireEvent.click(screen.getByRole("button", { name: "Zastąp wartość klucza „Mój serwer”" }));
    fireEvent.change(screen.getByLabelText("Nowa wartość klucza „Mój serwer”"), { target: { value: `${FAKE_KEY}-2` } });
    fireEvent.click(screen.getByRole("button", { name: "Zapisz nową wartość" }));
    await waitFor(() => expect(screen.queryByLabelText("Nowa wartość klucza „Mój serwer”")).toBeNull());
    const id = (await getSecretVault().list())[0]!.id;
    expect(await getSecretVault().reveal(id)).toBe(`${FAKE_KEY}-2`);

    fireEvent.click(screen.getByRole("button", { name: "Zablokuj" }));
    await waitFor(() => expect(state()).toBe("locked"));
    expect(screen.queryByTestId("vault-secrets")).toBeNull();
    expect(document.body.textContent).not.toContain("Mój serwer");

    fireEvent.change(screen.getByLabelText("Hasło magazynu"), { target: { value: "wrong wrong wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Odblokuj" }));
    expect((await screen.findByTestId("vault-prompt-error")).textContent).toBe("Nieprawidłowe hasło.");
    expect(state()).toBe("locked");

    fireEvent.change(screen.getByLabelText("Hasło magazynu"), { target: { value: PASS } });
    fireEvent.click(screen.getByRole("button", { name: "Odblokuj" }));
    await waitFor(() => expect(state()).toBe("unlocked"));
    expect((await screen.findByTestId("vault-secret")).textContent).toContain("Mój serwer");

    fireEvent.click(screen.getByRole("button", { name: "Usuń klucz „Mój serwer”" }));
    await waitFor(() => expect(screen.getByTestId("vault-empty")).toBeInTheDocument());
  });

  it("changes the passphrase and re-encrypts: the old one stops working after a lock", async () => {
    await createVaultViaUi();
    const vault = getSecretVault();
    const id = await vault.add("A", FAKE_KEY);
    const before = rawDump();
    const form = await screen.findByTestId("vault-change");
    fireEvent.change(within(form).getByLabelText("Obecne hasło"), { target: { value: PASS } });
    fireEvent.change(within(form).getByLabelText("Nowe hasło"), { target: { value: PASS_2 } });
    fireEvent.change(within(form).getByLabelText("Powtórz nowe hasło"), { target: { value: PASS_2 } });
    fireEvent.click(within(form).getByRole("button", { name: "Zmień hasło i zaszyfruj ponownie" }));
    await waitFor(() => expect(screen.getByTestId("vault-notice").textContent).toMatch(/Hasło zmienione/));
    expect(rawDump()).not.toBe(before);
    expect(await vault.reveal(id)).toBe(FAKE_KEY);
    vault.lock();
    await expect(vault.unlock(PASS)).rejects.toMatchObject({ code: "WRONG_PASSPHRASE" });
    await vault.unlock(PASS_2);
    expect(await vault.reveal(id)).toBe(FAKE_KEY);
  });

  it("forgotten passphrase: delete needs the typed confirmation, then the vault is gone and can be recreated", async () => {
    await createVaultViaUi();
    await getSecretVault().add("A", FAKE_KEY);
    getSecretVault().lock();
    await waitFor(() => expect(state()).toBe("locked"));

    const section = screen.getByTestId("vault-delete");
    expect(section.textContent).toMatch(/Zapomniane hasło nie ma odzyskiwania/);
    fireEvent.click(within(section).getByRole("button", { name: "Usuń magazyn" }));
    fireEvent.change(screen.getByLabelText("Potwierdzenie usunięcia"), { target: { value: "tak" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Usuń magazyn" }).at(-1)!);
    await waitFor(() => expect(screen.getByTestId("vault-notice").textContent).toMatch(/Wpisz dokładnie USUŃ/));
    expect(state()).toBe("locked");
    expect(rawDump()).not.toBe("[]");

    // The word of the other language is not the word on the screen.
    fireEvent.change(screen.getByLabelText("Potwierdzenie usunięcia"), { target: { value: "DELETE" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Usuń magazyn" }).at(-1)!);
    await waitFor(() => expect(screen.getByTestId("vault-notice").textContent).toMatch(/Wpisz dokładnie USUŃ/));
    expect(rawDump()).not.toBe("[]");

    fireEvent.change(screen.getByLabelText("Potwierdzenie usunięcia"), { target: { value: "USUŃ" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Usuń magazyn" }).at(-1)!);
    await waitFor(() => expect(state()).toBe("absent"));
    expect(rawDump()).toBe("[]");
    expect(await screen.findByTestId("vault-create")).toBeInTheDocument();
  });

  it("in English asks for DELETE, shows it, and accepts no other word", async () => {
    setLocale("en");
    await getSecretVault().create(PASS, PASS);
    getSecretVault().lock();
    render(<SettingsConnections />);
    openConnection("keys");
    const section = await screen.findByTestId("vault-delete");
    expect(section.textContent).toContain("Type DELETE to confirm.");
    expect(section.textContent).not.toContain("USUŃ");
    fireEvent.click(within(section).getByRole("button", { name: "Delete vault" }));
    for (const wrong of ["USUŃ", "delete", "yes"]) {
      fireEvent.change(screen.getByLabelText("Deletion confirmation"), { target: { value: wrong } });
      fireEvent.click(screen.getAllByRole("button", { name: "Delete vault" }).at(-1)!);
      await waitFor(() => expect(screen.getByTestId("vault-notice").textContent).toContain("Type exactly DELETE"));
      expect(rawDump()).not.toBe("[]");
    }
    fireEvent.change(screen.getByLabelText("Deletion confirmation"), { target: { value: "DELETE" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Delete vault" }).at(-1)!);
    await waitFor(() => expect(rawDump()).toBe("[]"));
  });
});

describe("AI profile key fields", () => {
  function profileResponse(): Response {
    return new Response(JSON.stringify({ object: "list", data: [{ id: "m1" }] }), { status: 200, headers: { "content-type": "application/json" } });
  }

  async function fillProfile(name = "Serwer z kluczem") {
    openConnection("model");
    fireEvent.change(screen.getByLabelText("Typ API serwera"), { target: { value: "openai-chat" } });
    fireEvent.change(screen.getByLabelText("Serwer lokalny"), { target: { value: "lmstudio" } });
    fireEvent.change(screen.getByLabelText("Nazwa na liście"), { target: { value: name } });
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "m1" } });
  }

  it("stores the typed key in the vault, keeps only a reference in the profile, and sends it as Bearer", async () => {
    const fetchMock = vi.fn(async () => profileResponse());
    vi.stubGlobal("fetch", fetchMock);
    await createVaultViaUi();
    await fillProfile();
    fireEvent.change(screen.getByLabelText("Klucz API (opcjonalnie)"), { target: { value: FAKE_KEY } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }));
    await waitFor(() => expect(getAiProfilesSnapshot().profiles).toHaveLength(1));

    const saved = getAiProfilesSnapshot().profiles[0]!;
    expect(saved.keyRef).toMatch(/^sec-/);
    expect(await getSecretVault().reveal(saved.keyRef!)).toBe(FAKE_KEY);
    // Not in preferences, not in the DOM, not in IndexedDB as plaintext; the field is cleared.
    expect(window.localStorage.getItem(PREFERENCES_STORAGE_KEY)).not.toContain(FAKE_KEY);
    expect(document.body.innerHTML).not.toContain(FAKE_KEY);
    expect(rawDump()).not.toContain(FAKE_KEY);
    expect((screen.getByLabelText("Klucz API (opcjonalnie)") as HTMLInputElement).value).toBe("");
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const init = fetchMock.mock.calls[0]![1] as unknown as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${FAKE_KEY}`);
    expect(await screen.findByTestId("profile-key-tag")).toHaveTextContent("Klucz w magazynie");
  });

  it("with the vault locked, a typed key is not saved anywhere; an inline unlock prompt appears", async () => {
    const fetchMock = vi.fn(async () => profileResponse());
    vi.stubGlobal("fetch", fetchMock);
    await createVaultViaUi();
    getSecretVault().lock();
    await waitFor(() => expect(state()).toBe("locked"));
    await fillProfile();
    fireEvent.change(screen.getByLabelText("Klucz API (opcjonalnie)"), { target: { value: FAKE_KEY } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }));

    // Two prompts exist while locked (vault card + this form); the form one follows the error.
    expect((await screen.findByTestId("local-model-error")).textContent).toMatch(/Wpisz hasło/);
    expect(getAiProfilesSnapshot().profiles).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "").not.toContain(FAKE_KEY);
    expect(rawDump()).not.toContain(FAKE_KEY);
    expect(screen.getAllByTestId("vault-prompt").length).toBeGreaterThanOrEqual(2);
  });
});

// ---- AI dock + pipeline: locked vault asks inline, never falls back ----

function frame(id: string, name: string): Node {
  return {
    id: parseId(id), kind: "frame", name, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  } as Node;
}

function makeDoc(): Document {
  const iso = "2026-12-20T10:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-vault"), project_id: parseId("proj-vault"), title: "Vault",
      created_at: iso, updated_at: iso, active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [frame("frame-1", "Hero")], ordered_root_ids: [parseId("frame-1")] }],
    },
    tokens: [],
    components: [],
  };
}

const KEYED_PROFILE = { id: "keyed", name: "Keyed", endpoint: "http://127.0.0.1:65501", model: "m", api: "openai-chat" as const };

describe("locked vault in AI features", () => {
  it("runAiProposal fails with vault_locked / key_missing and never reaches the provider", async () => {
    const factory = vi.fn(async () => new FakeProvider(() => ({ proposal_id: "p", summary: "", operations: [] })));
    setAiProviderFactoryForTests(factory);
    const vault = getSecretVault();
    await vault.create(PASS, PASS);
    const keyRef = await vault.add("k", FAKE_KEY);
    vault.lock();
    const run = (profile: typeof KEYED_PROFILE & { keyRef?: string }) =>
      runAiProposal({ profile, brief: "x", document: makeDoc(), selectionIds: ["frame-1"], engine: new ProposalEngine() });

    const locked = await run({ ...KEYED_PROFILE, keyRef });
    expect(locked).toMatchObject({ ok: false, failure: { kind: "vault_locked" } });
    expect(JSON.stringify(locked)).not.toContain(FAKE_KEY);
    expect(factory).not.toHaveBeenCalled();

    await vault.unlock(PASS);
    const missing = await run({ ...KEYED_PROFILE, keyRef: "sec-00000000-0000-0000-0000-000000000000" });
    expect(missing).toMatchObject({ ok: false, failure: { kind: "key_missing" } });
    expect(factory).not.toHaveBeenCalled();
  });

  it("the dock shows an inline unlock prompt; after unlocking, a re-run passes the key to the provider", async () => {
    const vault = getSecretVault();
    await vault.create(PASS, PASS);
    const keyRef = await vault.add("k", FAKE_KEY);
    vault.lock();
    const seenKeys: (string | undefined)[] = [];
    const provider = new FakeProvider(() => ({ proposal_id: "p", summary: "ok", operations: greenFrameOperations(makeDoc(), "frame-1") }));
    setAiProviderFactoryForTests(async (_profile, options) => {
      seenKeys.push(options.apiKey);
      return provider;
    });
    saveAiProfile({ ...KEYED_PROFILE, keyRef });

    const store = new DocumentStore({ document: makeDoc(), defaultActor: createOwnerActor("owner-1") });
    render(
      <MemoryRouter>
        <AiAssistDock
          document={store.getDocument()}
          selection={["frame-1"]}
          canEdit
          onClose={() => undefined}
          onCommand={(batch) => applyCanvasCommand(store, batch)}
          onUndo={() => undefined}
        />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Polecenie dla asystenta"), { target: { value: "zielony" } });
    fireEvent.click(screen.getByRole("button", { name: "Uruchom asystenta" }));

    const error = await screen.findByTestId("ai-dock-error");
    expect(error).toHaveAttribute("data-failure", "vault_locked");
    expect(error.textContent).toMatch(/zablokowanym magazynie/);
    expect(seenKeys).toEqual([]);

    fireEvent.change(screen.getByLabelText("Hasło magazynu"), { target: { value: PASS } });
    fireEvent.click(screen.getByRole("button", { name: "Odblokuj" }));
    await waitFor(() => expect(screen.queryByTestId("ai-dock-error")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Uruchom asystenta" }));
    await screen.findByTestId("ai-dock-proposal");
    expect(seenKeys).toEqual([FAKE_KEY]);
    expect(document.body.innerHTML).not.toContain(FAKE_KEY);
  });

  it("an absent vault asks to create it instead of falling back to plaintext", async () => {
    setAiProviderFactoryForTests(async () => new FakeProvider(() => ({ proposal_id: "p", summary: "", operations: [] })));
    saveAiProfile({ ...KEYED_PROFILE, keyRef: "sec-00000000-0000-0000-0000-000000000000" });
    const result = await runAiProposal({
      profile: getAiProfilesSnapshot().profiles[0]!, brief: "x", document: makeDoc(), selectionIds: [], engine: new ProposalEngine(),
    });
    expect(result).toMatchObject({ ok: false, failure: { kind: "vault_locked" } });
  });
});
