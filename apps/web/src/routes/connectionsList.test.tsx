// Stage 5: Connections is a list of what can be connected, each with its true state, and one open form.
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordAiProfileTest, saveAiProfile, setActiveAiProfile } from "../ai/aiProfiles.ts";
import { recordMcpTest, saveMcpServer, setMcpServerEnabled } from "../mcp/mcpServers.ts";
import { en } from "../i18n/en.ts";
import { pl } from "../i18n/pl.ts";
import { resetPreferencesCacheForTests } from "../preferences";
import { VaultUnlockPrompt } from "../secrets/VaultUnlockPrompt.tsx";
import { openConnection } from "../test/connections.ts";
import { SettingsConnections } from "./Connections.tsx";

const AT = "2026-12-22T10:00:00.000Z";
const open = (address = "/settings/connections") => render(<MemoryRouter initialEntries={[address]}><SettingsConnections /></MemoryRouter>);
const entry = (id: string) => screen.getByTestId(`connection-entry-${id}`);
const shown = () => screen.getAllByTestId(/^connection-panel-/).filter((panel) => !panel.hidden).map((panel) => panel.dataset.testid);

beforeEach(() => {
  localStorage.clear();
  resetPreferencesCacheForTests();
});

describe("Connections: the list and the open form", () => {
  it("starts with the local model, and says that nothing is connected", () => {
    open();
    const links = within(screen.getByRole("navigation", { name: "Co można podłączyć" })).getAllByRole("link");
    // The name and how it stands; what it is for is written in its card.
    expect(links.map((link) => [...link.querySelectorAll("span")].map((line) => line.textContent))).toEqual([
      ["Model", "Nic nie podłączono"],
      ["Narzędzia", "Brak serwerów"],
      ["Zgody", "Zawsze za Twoją zgodą"],
      ["Klucze", expect.any(String)],
      ["Pamięć", "Pusta"],
    ]);
    expect(shown()).toEqual(["connection-panel-model"]);
    expect(entry("model")).toHaveAttribute("aria-current", "true");
    // What does not exist yet comes last, and offers nothing to press.
    const cloud = screen.getByRole("article", { name: "Dostawca AI w chmurze" });
    expect(entry("memory").compareDocumentPosition(cloud) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(cloud).queryByRole("button")).toBeNull();
  });

  it("tells saved, chosen, connected and failed models apart", () => {
    saveAiProfile({ id: "qwen", name: "Qwen", endpoint: "http://127.0.0.1:11434/v1", model: "qwen" }, { choose: false });
    const { unmount } = open();
    expect(entry("model")).toHaveTextContent("Zapisane: 1, żaden nie jest wybrany");
    unmount();
    setActiveAiProfile("qwen");
    const again = open();
    expect(entry("model")).toHaveTextContent("Niesprawdzony: Qwen");
    again.unmount();
    recordAiProfileTest("qwen", { at: AT, ok: false, reason: "unreachable" });
    const failed = open();
    expect(entry("model")).toHaveTextContent("Bez połączenia: Qwen");
    expect(entry("model")).toHaveAttribute("data-tone", "bad");
    failed.unmount();
    recordAiProfileTest("qwen", { at: AT, ok: true });
    open();
    expect(entry("model")).toHaveTextContent("Połączony: Qwen");
    expect(entry("model")).toHaveAttribute("data-tone", "good");
  });

  it("counts the servers that are on, and only those can fail", () => {
    for (const id of ["one", "two"]) saveMcpServer({ id, name: id, transport: "http", url: `http://127.0.0.1:1/${id}`, enabled: true });
    recordMcpTest("one", { at: AT, ok: false, code: "NETWORK" });
    const { unmount } = open();
    expect(entry("mcp")).toHaveTextContent("Włączone: 2 z 2 · bez połączenia: 1");
    unmount();
    setMcpServerEnabled("one", false);
    open();
    expect(entry("mcp")).toHaveTextContent("Włączone: 1 z 2");
    expect(entry("mcp")).not.toHaveTextContent("Bez połączenia");
    expect(entry("mcp")).toHaveAttribute("data-tone", "plain");
  });

  it("keeps what was typed when another connection was looked at", () => {
    open();
    fireEvent.change(screen.getByLabelText("Nazwa na liście"), { target: { value: "Half typed" } });
    openConnection("keys");
    expect(shown()).toEqual(["connection-panel-keys"]);
    openConnection("model");
    expect(screen.getByLabelText("Nazwa na liście")).toHaveValue("Half typed");
  });

  it("opens the one the address names; an unknown name opens the first", () => {
    const { unmount } = open("/settings/connections#mcp");
    expect(shown()).toEqual(["connection-panel-mcp"]);
    unmount();
    open("/settings/connections#nothing");
    expect(shown()).toEqual(["connection-panel-model"]);
  });

  it("the prompt for a missing vault leads to the vault, not to the top of the settings", async () => {
    render(<MemoryRouter><VaultUnlockPrompt /></MemoryRouter>);
    expect(await screen.findByRole("link")).toHaveAttribute("href", "/settings/connections#keys");
  });
});

describe("Connections: adding a model", () => {
  const form = () => screen.getByTestId("add-model");
  const opener = () => screen.queryByRole("button", { name: "Dodaj model" });
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const answer = (ok: boolean) => vi.stubGlobal("fetch", vi.fn(async () => {
    if (!ok) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify({ data: [{ id: "qwen" }] }), { status: 200, headers: { "content-type": "application/json" } });
  }));
  const fill = () => {
    type("Typ API serwera", "openai-chat");
    type("Nazwa na liście", "Qwen");
    type("Adres serwera modelu", "http://127.0.0.1:11434/v1");
    type("Model", "qwen");
    fireEvent.click(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }));
  };
  afterEach(() => vi.unstubAllGlobals());

  it("the form is open while there is no model, and behind a button once there is one", () => {
    const { unmount } = open();
    expect(form()).toBeVisible();
    expect(opener()).toBeNull();
    unmount();
    saveAiProfile({ id: "qwen", name: "Qwen", endpoint: "http://127.0.0.1:11434/v1", model: "qwen" });
    open();
    expect(form()).not.toBeVisible();
    fireEvent.click(opener()!);
    expect(form()).toBeVisible();
    expect(form()).toContainElement(document.activeElement as HTMLElement);
    expect(opener()).toBeNull();
    fireEvent.click(within(form()).getByRole("button", { name: "Zamknij" }));
    expect(form()).not.toBeVisible();
    expect(opener()).toHaveFocus();
    // Without any model the form is the page again.
    fireEvent.click(screen.getByRole("button", { name: /^Usuń/ }));
    expect(form()).toBeVisible();
  });

  it("empties and closes the form after the model answered, and says what happened", async () => {
    answer(true);
    open();
    fill();
    expect(await screen.findByTestId("model-added")).toHaveTextContent("Dodano model „Qwen”. Serwer odpowiedział, więc ten model jest teraz wybrany.");
    // The card it was added as says it, once.
    const card = screen.getByTestId("saved-ai-profile-qwen");
    expect(card).toContainElement(screen.getByTestId("model-added"));
    expect(card.textContent!.match(/Serwer odpowiedział/g)).toHaveLength(1);
    expect(form()).not.toBeVisible();
    for (const label of ["Nazwa na liście", "Adres serwera modelu", "Model"]) expect(screen.getByLabelText(label)).toHaveValue("");
  });

  it("keeps what was typed when the test failed", async () => {
    answer(false);
    open();
    fill();
    await screen.findByTestId("local-model-error");
    expect(form()).toBeVisible();
    expect(screen.getByLabelText("Nazwa na liście")).toHaveValue("Qwen");
    expect(screen.queryByTestId("model-added")).toBeNull();
  });

  it("the form of a server closes and opens in the same way, and editing opens it", () => {
    saveMcpServer({ id: "one", name: "Pliki", transport: "http", url: "http://127.0.0.1:1/one", enabled: true });
    open("/settings/connections#mcp");
    const form = screen.getByTestId("add-mcp");
    expect(form).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^Edytuj/ }));
    expect(form).toBeVisible();
    expect(screen.getByLabelText("Nazwa serwera")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Zapisz zmiany" }));
    expect(form).not.toBeVisible();
  });

  it("says chosen and connected in one style: a dot and a word", () => {
    saveAiProfile({ id: "qwen", name: "Qwen", endpoint: "http://127.0.0.1:11434/v1", model: "qwen" });
    recordAiProfileTest("qwen", { at: AT, ok: true });
    open();
    const states = [...screen.getByTestId("saved-ai-profile-qwen").querySelectorAll(".lh-dot-state")];
    expect(states.map((state) => [state.textContent, state.getAttribute("data-tone")])).toEqual([["Wybrany", "chosen"], ["Połączony", "good"]]);
  });

  it("speaks of no addresses of programs and of no ratings", () => {
    for (const texts of [pl, en]) expect(Object.values(texts).filter((text) => /\/capabilities|ocena modelu|rate the model|Magazyn nie istnieje|Vault does not exist/.test(text))).toEqual([]);
  });
});
