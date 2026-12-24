// P2-B-04: a model profile is saved, chosen and connected in three separate steps. `fetch` is a stub, so this
// says nothing about a real model.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SettingsConnections } from "./Connections";
import { activeAiProfile, getAiProfilesSnapshot, profileConnection, saveAiProfile, type SavedAiProfile } from "../ai/aiProfiles.ts";
import { resetPreferencesCacheForTests } from "../preferences.ts";

const OK = { model: "m", supports_text: true, tools: ["read", "propose"] };
const answer = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "retry-after": "60" } });
let reply: () => Response;
const asked: string[] = [];

beforeEach(() => {
  window.localStorage.clear();
  resetPreferencesCacheForTests();
  asked.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    asked.push(url);
    return reply();
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

function add(name: string, endpoint = "http://127.0.0.1:11434/v1", api = "layouthero"): void {
  // The form waits behind this button once something is saved.
  const opener = screen.queryByRole("button", { name: "Dodaj model" });
  if (opener) fireEvent.click(opener);
  fireEvent.change(screen.getByLabelText("Typ API serwera"), { target: { value: api } });
  fireEvent.change(screen.getByLabelText("Nazwa na liście"), { target: { value: name } });
  fireEvent.change(screen.getByLabelText("Adres serwera modelu"), { target: { value: endpoint } });
  fireEvent.change(screen.getByLabelText("Model"), { target: { value: "m" } });
  fireEvent.click(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }));
}
const row = (id: string) => within(screen.getByTestId(`saved-ai-profile-${id}`));
/** The words a person reads: without the closed technical details. */
function spoken(element: HTMLElement): string {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const details of copy.querySelectorAll("details")) details.remove();
  return copy.textContent ?? "";
}
const saved = (id: string, extra: Partial<SavedAiProfile> = {}): SavedAiProfile => ({ id, name: id, endpoint: "http://127.0.0.1:11434/v1", model: "m", ...extra });

describe("P2-B-04 saved, chosen and connected", () => {
  it("a profile whose test failed is saved, but not chosen and not connected", async () => {
    reply = () => answer({ error: "x" }, 500);
    render(<SettingsConnections />);
    add("First");
    await screen.findByTestId("local-model-error");
    expect(getAiProfilesSnapshot().profiles.map((entry) => entry.id)).toEqual(["first"]);
    expect(activeAiProfile()).toBeNull();
    expect(row("first").queryByText("Wybrany")).toBeNull();
    expect(row("first").getByText("Bez połączenia")).toBeInTheDocument();
    expect(screen.getByTestId("local-not-chosen").textContent).toContain("Model jest zapisany");

    // The same after a reload: nothing but the stored preferences is left.
    resetPreferencesCacheForTests();
    expect(activeAiProfile()).toBeNull();
    expect(profileConnection(getAiProfilesSnapshot(), "first")).toBe("failed");
  });

  it("a failed new profile does not take the place of the chosen one; a good test does", async () => {
    reply = () => answer(OK);
    render(<SettingsConnections />);
    add("Works");
    await waitFor(() => expect(activeAiProfile()?.id).toBe("works"));
    expect(row("works").getByText("Wybrany")).toBeInTheDocument();
    expect(row("works").getByText("Połączony")).toBeInTheDocument();

    reply = () => answer({}, 401);
    add("Broken");
    await screen.findByTestId("local-model-error");
    expect(activeAiProfile()?.id).toBe("works");

    // The action beside the reason: the same test again, now with a server that works.
    reply = () => answer(OK);
    fireEvent.click(screen.getByRole("button", { name: "Sprawdź ponownie" }));
    await waitFor(() => expect(activeAiProfile()?.id).toBe("broken"));
    expect(screen.queryByTestId("local-model-error")).toBeNull();
  });

  it("testing a saved profile again changes its state, not the choice", async () => {
    saveAiProfile(saved("other"));
    saveAiProfile(saved("mine"));
    reply = () => answer(OK);
    render(<SettingsConnections />);
    expect(row("other").getByText("Niesprawdzony")).toBeInTheDocument();
    fireEvent.click(row("other").getByRole("button", { name: "Sprawdź połączenie other" }));
    await row("other").findByText("Połączony");
    expect(activeAiProfile()?.id).toBe("mine");
    expect(row("mine").getByText("Niesprawdzony")).toBeInTheDocument();
    expect(row("mine").getByText("Wybrany")).toBeInTheDocument();
  });

  it("another address, model or key makes the old test worthless", async () => {
    reply = () => answer(OK);
    render(<SettingsConnections />);
    add("Works");
    await waitFor(() => expect(profileConnection(getAiProfilesSnapshot(), "works")).toBe("connected"));
    for (const change of [{ endpoint: "http://127.0.0.1:9/v1" }, { model: "n" }, { api: "openai-chat" as const }]) {
      saveAiProfile({ ...saved("works"), name: "Works", ...change });
      expect(profileConnection(getAiProfilesSnapshot(), "works")).toBe("untested");
    }
  });

  it.each([
    ["layouthero", 401, {}, /logowania \(status 401\)/],
    ["openai-chat", 401, {}, /klucza API \(status 401\)/],
    ["layouthero", 429, {}, /ogranicza liczbę żądań \(status 429\)/],
    ["layouthero", 500, {}, /odpowiedział błędem \(status 500\)/],
    ["openai-chat", 500, {}, /odpowiedział błędem \(status 500\)/],
    ["layouthero", 404, {}, /nie ma takiego adresu/],
    ["layouthero", 200, "<html>", /nie jest to serwer modelu/],
    ["openai-chat", 200, "<html>", /nie jest to serwer modelu/],
  ])("%s, answer %s: a sentence with the next step, the raw text only in the details", async (api, status, body, expected) => {
    reply = () => answer(body, status);
    render(<SettingsConnections />);
    add("Stub", undefined, api);
    const error = await screen.findByTestId("local-model-error");
    expect(spoken(error)).toMatch(expected);
    expect(spoken(error)).not.toMatch(/\[[A-Z_]+\]|failed with|unreachable|Unexpected token/);
    expect(error.querySelector("details")!.textContent).toMatch(/\[[A-Z_]+\]/);
    expect(within(error).getByRole("button", { name: "Sprawdź ponownie" })).toBeEnabled();
    expect(row("stub").getByTestId("profile-connection-stub").textContent).toMatch(expected);
  });

  it("no server: the address is named", async () => {
    reply = () => { throw new TypeError("Failed to fetch"); };
    render(<SettingsConnections />);
    add("Stub");
    expect(spoken(await screen.findByTestId("local-model-error"))).toContain("Brak połączenia z http://127.0.0.1:11434/v1");
  });

  it("an address outside this computer is refused without a request and without a saved profile", () => {
    render(<SettingsConnections />);
    add("Away", "https://example.com");
    expect(asked).toEqual([]);
    expect(getAiProfilesSnapshot().profiles).toEqual([]);
  });

  it("a key in a locked vault is named as the reason, and nothing is sent without it", async () => {
    saveAiProfile(saved("keyed", { api: "openai-chat", keyRef: "sec-00000000-0000" }));
    render(<SettingsConnections />);
    fireEvent.click(row("keyed").getByRole("button", { name: "Sprawdź połączenie keyed" }));
    expect(spoken(await screen.findByTestId("local-model-error"))).toContain("zablokowanym magazynie");
    expect(asked).toEqual([]);
  });
});
