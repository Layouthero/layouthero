// What the model is told is written in English; only the summary it returns follows the interface.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseId } from "@layouthero/core";
import { resetLocaleCacheForTests, setLocale } from "../i18n/index.ts";
import { buildAiPrompt } from "./aiContext.ts";
import { validateAiProfileDraft } from "./aiProfiles.ts";
import { buildOpenAiSystemPrompt } from "./aiSystemPrompt.ts";
import { buildTaskBrief } from "./aiTasks.ts";
import { EXPLORE_LENSES, buildDirectionBrief } from "./exploreDirections.ts";

const POLISH = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]|\b(jest|oraz|albo|tylko|warstw\w*|kierunek|Wariant|Akcent)\b/;

/** Everything LayoutHero itself writes into a request; the person's words are "Make it calmer". */
function instructions(): string[] {
  const decision = { id: "d1", text: "Keep the logo", nodeIds: [parseId("frame-1").value] };
  return [
    buildOpenAiSystemPrompt(),
    buildAiPrompt("Make it calmer", "{}", [decision]),
    buildTaskBrief({ command: "Make it calmer", frameId: "frame-1" }),
    ...EXPLORE_LENSES.map((_lens, index) => buildDirectionBrief("Make it calmer", index, EXPLORE_LENSES.length)),
  ];
}

beforeEach(() => {
  window.localStorage.clear();
  resetLocaleCacheForTests();
});
afterEach(() => resetLocaleCacheForTests());

describe("instructions for the model", () => {
  for (const [locale, language] of [["en", "English"], ["pl", "Polish"]] as const) {
    it(`are in English and order the summary in ${language} when the interface is ${language}`, () => {
      setLocale(locale);
      for (const text of instructions()) expect(text).not.toMatch(POLISH);
      expect(buildOpenAiSystemPrompt()).toContain(`"summary": "<one sentence in ${language}>"`);
      // A server without a system message gets the same order in the request itself.
      expect(buildAiPrompt("Make it calmer", "{}")).toContain(`Write \`summary\` in ${language}.`);
    });
  }

  it("the errors of a model address are in English", () => {
    setLocale("en");
    for (const draft of [{ name: "n", endpoint: "ftp://x", model: "m" }, { name: "n", endpoint: "http://127.0.0.1:11434", model: "" }]) {
      const result = validateAiProfileDraft(draft);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.message).not.toMatch(POLISH);
    }
  });
});
