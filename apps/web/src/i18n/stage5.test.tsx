import { beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { SUPPORTED_SYSTEMS, PRODUCT_PAGE_LINKS, PRODUCT_STATUS, resolveDownload } from "../product/productPage/content.ts";
import { FIRST_FIFTEEN_STEPS } from "../product/firstFifteenMinutes.ts";
import { STARTER_MATERIAL_DOCS } from "../product/starterMaterials/catalog.ts";
import { WORKSPACE_ACTION_INVENTORY } from "../product/workspaceFeatureMap.ts";
import { OfflineBanner } from "../components/OfflineBanner.tsx";
import { StorageCompatibilityBanner } from "../components/StorageCompatibilityBanner.tsx";
import { offlineRuntime } from "../offline/registerOffline.ts";
import { probeStorageCapabilities, describeStorageDetail } from "../storage/compatibility.ts";
import { StorageCapabilityStore } from "../storage/storageCapabilityStore.ts";
import { en, pl, resetLocaleCacheForTests, setLocale } from "./index.ts";

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("stage 5: constants shown to users are keys translated at display time", () => {
  it("offline requirement banner follows the locale", async () => {
    offlineRuntime.stop();
    await offlineRuntime.start();
    render(<OfflineBanner />);
    expect(screen.getByTestId("offline-requirements")).toHaveTextContent(pl["offline.requirements"]);
    act(() => setLocale("en"));
    expect(screen.getByTestId("offline-requirements")).toHaveTextContent(en["offline.requirements"]);
  });

  it("storage banner and technical facts follow the locale", async () => {
    const store = new StorageCapabilityStore({
      probe: async () => probeStorageCapabilities({ indexedDB: null, persisted: async () => false }),
      isTemporaryMode: () => false,
      setTemporaryMode: () => undefined,
    });
    await store.start();
    render(<StorageCompatibilityBanner store={store} reload={() => undefined} />);
    expect(screen.getByTestId("storage-unavailable")).toHaveTextContent("Ta przeglądarka nie pozwala zapisywać projektów");
    act(() => setLocale("en"));
    expect(screen.getByTestId("storage-unavailable")).toHaveTextContent(en["storage.deniedMessage"]);
    const report = store.getState().report!;
    expect(describeStorageDetail(report, "pl")).toBe(
      "Zapis w przeglądarce: niedostępny; ochrona przed usunięciem danych: nie; tryb tymczasowy: dostępny.",
    );
    expect(describeStorageDetail(report, "en")).toBe(
      "Saving in the browser: unavailable; data protected from removal: no; temporary mode: available.",
    );
  });
});

describe("stage 5: content catalogs keep ids and data, text comes from the catalog", () => {
  it("catalog text equals the Polish catalog value for its key and keeps ids", () => {
    for (const row of SUPPORTED_SYSTEMS) {
      expect(row.label).toBe(pl[row.labelKey]);
      expect(row.note).toBe(pl[row.noteKey]);
    }
    expect(SUPPORTED_SYSTEMS.map((r) => r.id)).toEqual([
      "desktop-chromium", "desktop-firefox", "desktop-safari", "phone-layout", "phone-device", "native-apps",
    ]);
    for (const link of PRODUCT_PAGE_LINKS) expect(link.label).toBe(pl[link.labelKey]);
    expect(PRODUCT_STATUS.label).toBe(pl["productContent.status"]);
    for (const step of FIRST_FIFTEEN_STEPS) expect(step.title).toBe(pl[step.titleKey]);
    for (const action of WORKSPACE_ACTION_INVENTORY) expect(action.label).toBe(pl[action.labelKey]);
  });

  it("download reason is composed from problem keys at display time", () => {
    const state = resolveDownload({
      url: "http://insecure.invalid/x", version: "1", sha256: "", sourceCommit: "abc", rcGate: "BLOCKED",
      independentAcceptance: false,
    });
    expect(state.kind).toBe("none");
    if (state.kind === "none") {
      expect(state.reason).toBe(
        "Instalator nie jest gotowy do dystrybucji: adres pobrania nie jest https; brak sumy kontrolnej pliku; " +
          "brak dokładnego commita źródeł; kandydat do wydania nie przeszedł bramki; brak odbioru przez niezależnego testera.",
      );
    }
  });

  it("starter materials substitute every placeholder", () => {
    for (const doc of STARTER_MATERIAL_DOCS) {
      expect(doc.title).toBe(pl[(doc as unknown as { titleKey: keyof typeof pl }).titleKey]);
      expect(doc.bodyMarkdown).not.toMatch(/\{[a-zA-Z]+\}/);
    }
  });
});

describe("stage 5: the Polish catalog has no English sentences in the migrated areas", () => {
  it("import, assets, find/replace, rename, explore, viewport, selection and command messages are Polish", () => {
    const prefixes = ["import.", "assets.", "findReplace.", "batchRename.", "explore.", "viewport.", "selection.", "cmd.", "layers.", "prefs.", "nav.", "design.", "review.conn.", "library.", "deliver."];
    const english = /\b(the|is|are|not|of|for|from|with|cannot|must|and|current|selected|layers?|page|file|failed)\b/i;
    // Language names and the product stage names are product vocabulary, not translated copy.
    const allowed = new Set(["prefs.locale.pl", "prefs.locale.en"]);
    const offenders = Object.entries(pl)
      .filter(([key]) => prefixes.some((p) => key.startsWith(p)) && !allowed.has(key))
      .filter(([, value]) => english.test(value.replace(/\{[a-zA-Z0-9_]+\}/g, " ")))
      .map(([key, value]) => `${key}: ${value}`);
    expect(offenders).toEqual([]);
  });

  it("the English catalog keeps its English values for the migrated keys", () => {
    expect(en["import.title"]).toBe("Import file");
    expect(en["viewport.report.selected"]).toBe("Selected {name}.");
    expect(pl["import.title"]).toBe("Importuj plik");
    expect(pl["viewport.report.selected"]).toBe("Zaznaczono {name}.");
  });
});
