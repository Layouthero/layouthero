import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests, updatePreferences } from "../preferences.ts";
import {
  activeAiProfile,
  getAiProfilesSnapshot,
  profileApi,
  removeAiProfile,
  saveAiProfile,
  setActiveAiProfile,
  toLocalModelProfile,
  validateAiProfileDraft,
} from "./aiProfiles.ts";

beforeEach(() => {
  window.localStorage.clear();
  resetPreferencesCacheForTests();
});
afterEach(() => window.localStorage.clear());

function draft(endpoint: string, extra: Partial<{ name: string; model: string; allowlist: string[] }> = {}) {
  return validateAiProfileDraft({ name: "Local Qwen", endpoint, model: "qwen2.5", ...extra });
}

describe("D56 saved local model profiles", () => {
  it("persists a profile across reloads in the preferences object, with no secrets", () => {
    const checked = draft("http://127.0.0.1:11434/v1");
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(saveAiProfile(checked.profile).ok).toBe(true);

    // "Reload": nothing is cached in memory, only localStorage remains.
    resetPreferencesCacheForTests();
    const state = getAiProfilesSnapshot();
    expect(state.profiles).toEqual([
      { id: "local-qwen", name: "Local Qwen", endpoint: "http://127.0.0.1:11434/v1", model: "qwen2.5" },
    ]);
    expect(activeAiProfile(state)?.id).toBe("local-qwen");

    const stored = JSON.parse(window.localStorage.getItem(PREFERENCES_STORAGE_KEY)!);
    expect(Object.keys(stored.aiProfiles.profiles[0]).sort()).toEqual(["endpoint", "id", "model", "name"]);
    expect(window.localStorage.getItem(PREFERENCES_STORAGE_KEY)).not.toMatch(/key|token|secret|password/i);
  });

  it("keeps profiles when other preferences change and survives theme updates", () => {
    const checked = draft("http://localhost:8080");
    if (!checked.ok) throw new Error("draft");
    saveAiProfile(checked.profile);
    updatePreferences({ theme: "dark" });
    expect(getAiProfilesSnapshot().profiles).toHaveLength(1);
    const stored = JSON.parse(window.localStorage.getItem(PREFERENCES_STORAGE_KEY)!);
    expect(stored.theme).toBe("dark");
  });

  it("accepts only loopback endpoints (127.0.0.1, localhost, [::1]) and rejects everything else", () => {
    expect(draft("http://127.0.0.1:1234").ok).toBe(true);
    expect(draft("http://localhost:1234/v1").ok).toBe(true);
    expect(draft("http://[::1]:1234/v1").ok).toBe(true);
    for (const bad of [
      "https://api.example.com/v1",
      "http://192.168.1.10:11434",
      "http://0.0.0.0:11434",
      "http://127.0.0.1.evil.test:80",
      "ftp://127.0.0.1/",
      "http://user:pw@127.0.0.1:11434",
      "not a url",
    ]) {
      expect(draft(bad).ok, bad).toBe(false);
    }
    const empty = draft("http://127.0.0.1:1234", { model: "  " });
    expect(empty.ok).toBe(false);
  });

  it("applies the explicit allowlist policy of the provider package", () => {
    const blocked = draft("http://127.0.0.1:11434/v1", { allowlist: ["127.0.0.1:9999"] });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe("ENDPOINT_NOT_ALLOWED");
    const profile = toLocalModelProfile({ id: "a", name: "A", endpoint: "http://[::1]:7000/v1", model: "m" });
    expect(profile.allowed_addresses).toEqual(["[::1]:7000"]);
  });

  it("drops tampered stored entries that are not loopback", () => {
    window.localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        aiProfiles: {
          profiles: [
            { id: "evil", name: "Evil", endpoint: "https://api.example.com/v1", model: "x" },
            { id: "ok", name: "Ok", endpoint: "http://127.0.0.1:5000", model: "m" },
          ],
          activeId: "evil",
        },
      }),
    );
    resetPreferencesCacheForTests();
    const state = getAiProfilesSnapshot();
    expect(state.profiles.map((entry) => entry.id)).toEqual(["ok"]);
    expect(state.activeId).toBe("ok");
  });

  it("switches the active profile and removes profiles", () => {
    for (const name of ["One", "Two"]) {
      const checked = draft("http://127.0.0.1:1111", { name });
      if (!checked.ok) throw new Error("draft");
      saveAiProfile(checked.profile);
    }
    expect(getAiProfilesSnapshot().activeId).toBe("two");
    setActiveAiProfile("one");
    expect(getAiProfilesSnapshot().activeId).toBe("one");
    removeAiProfile("one");
    expect(getAiProfilesSnapshot().profiles.map((entry) => entry.id)).toEqual(["two"]);
    expect(getAiProfilesSnapshot().activeId).toBe("two");
    removeAiProfile("two");
    expect(window.localStorage.getItem(PREFERENCES_STORAGE_KEY)).not.toContain("aiProfiles");
  });
});

describe("B3 profile api field", () => {
  it("a profile stored before B3 (no api) reads back as layouthero and stays stored without the field", () => {
    window.localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        aiProfiles: {
          profiles: [{ id: "old", name: "Old", endpoint: "http://127.0.0.1:11434/v1", model: "m" }],
          activeId: "old",
        },
      }),
    );
    resetPreferencesCacheForTests();
    const profile = activeAiProfile()!;
    expect(profile).toEqual({ id: "old", name: "Old", endpoint: "http://127.0.0.1:11434/v1", model: "m" });
    expect(profileApi(profile)).toBe("layouthero");
  });

  it("persists openai-chat, ignores unknown api values, and keeps the loopback policy", () => {
    const ok = validateAiProfileDraft({ name: "Ollama", endpoint: "http://127.0.0.1:11434", model: "llama3", api: "openai-chat" });
    expect(ok.ok && ok.profile.api).toBe("openai-chat");
    if (!ok.ok) return;
    saveAiProfile(ok.profile);
    resetPreferencesCacheForTests();
    expect(profileApi(activeAiProfile()!)).toBe("openai-chat");
    const raw = JSON.parse(window.localStorage.getItem(PREFERENCES_STORAGE_KEY)!);
    raw.aiProfiles.profiles[0].api = "something-else";
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(raw));
    resetPreferencesCacheForTests();
    expect(profileApi(activeAiProfile()!)).toBe("layouthero");
    const cloud = validateAiProfileDraft({ name: "c", endpoint: "https://api.openai.com", model: "gpt", api: "openai-chat" });
    expect(cloud).toMatchObject({ ok: false, error: { code: "ENDPOINT_NOT_LOOPBACK" } });
  });
});

describe("what a model can do, as stored with its last test", () => {
  const abilities = { from: "probe", text: true, images: false, context: 4096, tools: ["read", "propose"], streaming: false, cancel: true };
  const stored = (test: unknown) => {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ aiProfiles: { profiles: [{ id: "a", name: "A", endpoint: "http://127.0.0.1:1", model: "m" }], activeId: "a", tests: { a: test } } }));
    resetPreferencesCacheForTests();
    return getAiProfilesSnapshot().tests?.a;
  };
  it("is read back, and anything that is not such an answer is dropped", () => {
    const at = "2026-12-22T09:00:00.000Z";
    expect(stored({ at, ok: true, abilities })?.abilities).toEqual(abilities);
    expect(stored({ at, ok: true, abilities: { ...abilities, context: -1, tools: ["read", "run-shell"] } })?.abilities).toEqual({ from: "probe", text: true, images: false, tools: ["read"], streaming: false, cancel: true });
    for (const wrong of ["yes", { ...abilities, text: "yes" }, { ...abilities, from: "me" }, { ...abilities, tools: null }]) expect(stored({ at, ok: true, abilities: wrong })).toEqual({ at, ok: true });
    expect(stored({ at, ok: false, reason: "timeout", abilities })?.abilities).toBeUndefined();
  });
});
