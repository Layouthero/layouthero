import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SettingsConnections } from "./Connections";
import { getAiProfilesSnapshot, profileApi } from "../ai/aiProfiles.ts";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests } from "../preferences.ts";

function jsonResponse(body: unknown, status = 200): Response {
  const text = JSON.stringify(body);
  return new Response(text, { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  window.localStorage.clear();
  resetPreferencesCacheForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("B3 Connections: OpenAI-compatible endpoint presets and model list", () => {
  it("offers the three presets plus custom and fills the endpoint", () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<SettingsConnections />);
    expect(screen.queryByLabelText("Serwer lokalny")).toBeNull();
    fireEvent.change(screen.getByLabelText("Typ API serwera"), { target: { value: "openai-chat" } });
    const picker = screen.getByLabelText("Serwer lokalny") as HTMLSelectElement;
    expect(Array.from(picker.options).map((option) => option.textContent)).toEqual([
      "Ollama (http://127.0.0.1:11434)",
      "llama.cpp (http://127.0.0.1:8080)",
      "LM Studio (http://127.0.0.1:1234)",
      "Własny adres",
    ]);
    const endpoint = screen.getByLabelText("Adres serwera modelu") as HTMLInputElement;
    fireEvent.change(picker, { target: { value: "llamacpp" } });
    expect(endpoint.value).toBe("http://127.0.0.1:8080");
    fireEvent.change(picker, { target: { value: "lmstudio" } });
    expect(endpoint.value).toBe("http://127.0.0.1:1234");
    fireEvent.change(endpoint, { target: { value: "http://127.0.0.1:9999" } });
    expect(picker.value).toBe("custom");
  });

  it("probes GET /v1/models, shows the list, saves the picked model with api openai-chat", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ object: "list", data: [{ id: "llama3.2" }, { id: "qwen2.5-coder" }] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<SettingsConnections />);
    fireEvent.change(screen.getByLabelText("Typ API serwera"), { target: { value: "openai-chat" } });
    fireEvent.change(screen.getByLabelText("Serwer lokalny"), { target: { value: "ollama" } });
    fireEvent.click(screen.getByRole("button", { name: "Pobierz listę modeli" }));

    const list = (await screen.findByTestId("local-model-list")) as HTMLSelectElement;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:11434/v1/models");
    expect(init.redirect).toBe("manual");
    expect(Array.from(list.options).map((option) => option.textContent)).toEqual(["Wybierz model…", "llama3.2", "qwen2.5-coder"]);
    expect(screen.getByTestId("local-models").textContent).toContain("llama3.2, qwen2.5-coder");
    expect(screen.queryByTestId("local-cors-hint")).toBeNull();

    fireEvent.change(list, { target: { value: "qwen2.5-coder" } });
    expect((screen.getByLabelText("Model") as HTMLInputElement).value).toBe("qwen2.5-coder");
    fireEvent.change(screen.getByLabelText("Nazwa na liście"), { target: { value: "Ollama lokalnie" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }));
    await waitFor(() => expect(getAiProfilesSnapshot().profiles).toHaveLength(1));
    const saved = getAiProfilesSnapshot().profiles[0]!;
    expect(saved).toMatchObject({ endpoint: "http://127.0.0.1:11434", model: "qwen2.5-coder", api: "openai-chat" });
    expect(profileApi(saved)).toBe("openai-chat");
    expect(window.localStorage.getItem(PREFERENCES_STORAGE_KEY)).not.toMatch(/token|bearer|api[_-]?key/i);
    expect(await screen.findByTestId("saved-ai-profile-ollama-lokalnie")).toHaveTextContent("API zgodne z OpenAI");
  });

  it("shows the Polish CORS / OLLAMA_ORIGINS hint when the probe fails with a network error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<SettingsConnections />);
    fireEvent.change(screen.getByLabelText("Typ API serwera"), { target: { value: "openai-chat" } });
    fireEvent.change(screen.getByLabelText("Serwer lokalny"), { target: { value: "ollama" } });
    fireEvent.click(screen.getByRole("button", { name: "Pobierz listę modeli" }));
    const hint = await screen.findByTestId("local-cors-hint");
    expect(hint.textContent).toContain(`OLLAMA_ORIGINS=${window.location.origin} ollama serve`);
    expect(hint.textContent).toContain("CORS");
    expect(screen.getByTestId("local-model-error").textContent).toContain("ENDPOINT_UNREACHABLE");
  });

  it("401 says that the server asks for a key (and no CORS hint)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "no token" }, 401)));
    render(<SettingsConnections />);
    fireEvent.change(screen.getByLabelText("Typ API serwera"), { target: { value: "openai-chat" } });
    fireEvent.change(screen.getByLabelText("Serwer lokalny"), { target: { value: "lmstudio" } });
    fireEvent.click(screen.getByRole("button", { name: "Pobierz listę modeli" }));
    const error = await screen.findByTestId("local-model-error");
    // P2-B-04: keys have been supported since D16, so "unsupported" was wrong.
    expect(error.textContent).toContain("Serwer wymaga klucza API (status 401)");
    expect(screen.queryByTestId("local-cors-hint")).toBeNull();
  });

  it("refuses a non-loopback endpoint without any request", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<SettingsConnections />);
    fireEvent.change(screen.getByLabelText("Typ API serwera"), { target: { value: "openai-chat" } });
    fireEvent.change(screen.getByLabelText("Adres serwera modelu"), { target: { value: "https://api.example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Pobierz listę modeli" }));
    expect(screen.getByTestId("local-model-error").textContent).toContain("LOCAL_ENDPOINT_NOT_LOOPBACK");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
