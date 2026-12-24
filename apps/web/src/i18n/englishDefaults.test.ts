// Names and sentences the app makes up itself follow the language of the interface.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetLocaleCacheForTests, setLocale } from "./index.ts";
import { buildComponentMatrix, longLabelText } from "../canvas/componentMatrix.ts";
import { nextSectionName } from "../canvas/pageCommand.ts";
import { getStarterKit, inspectKitAssetsAndRecovery } from "../kits/starterKits.ts";
import { createTemporaryRepository } from "../storage/temporaryRepository.ts";

const POLISH = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]|\b(Sekcja|Nie|nie|Brak)\b/;

beforeEach(() => {
  window.localStorage.clear();
  resetLocaleCacheForTests();
});
afterEach(() => resetLocaleCacheForTests());

async function made(): Promise<string[]> {
  const kit = getStarterKit("kit-saas")!;
  const repository = createTemporaryRepository();
  const refused = [await repository.duplicateProject(), await repository.importRecovery()];
  return [
    nextSectionName(kit.document, kit.document.manifest.pages[0]!.id.value),
    longLabelText(),
    ...inspectKitAssetsAndRecovery(kit.document, new Set()).diagnostics.map((diag) => diag.message),
    ...refused.map((result) => (result.ok ? "" : result.error.message)),
  ];
}

describe("default names and messages", () => {
  it("are English in the English interface", async () => {
    setLocale("en");
    const texts = await made();
    expect(texts).toHaveLength(5);
    for (const text of texts) expect(text).not.toMatch(POLISH);
    expect(texts[0]).toBe("Section 1");
  });

  it("stay Polish in the Polish interface", async () => {
    setLocale("pl");
    const texts = await made();
    expect(texts[0]).toBe("Sekcja 1");
    for (const text of texts) expect(text).toMatch(POLISH);
  });

  it("the sample of a long label is what a state matrix shows", () => {
    setLocale("en");
    const component = { id: { value: "c" }, name: "C", nodes: [], properties: [], slots: [], variant_axes: [], variants: [], overrides_whitelist: [] };
    for (const cell of buildComponentMatrix({} as never, component as never)) expect(cell.longLabel).toBe(longLabelText());
  });
});
