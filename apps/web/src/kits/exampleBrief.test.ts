// An example shows a finished plan too: who it is for, what it must do, and which frame does it.
import { validateBriefGraph, type BriefDocument } from "@layouthero/core";
import { describe, expect, it } from "vitest";
import { exampleBrief } from "./exampleBrief.ts";
import { EXAMPLE_KITS, instantiateStarterKit } from "./starterKits.ts";

const all = EXAMPLE_KITS.flatMap((kit) => (["pl", "en"] as const).map((locale) => ({ id: kit.id, locale })));

describe("the plan of an example", () => {
  it.each(all)("$id in $locale: complete, without a single issue, and every screen is a frame of the example", ({ id, locale }) => {
    const document = instantiateStarterKit(id, "Mój projekt");
    const brief = exampleBrief(id, "Mój projekt", document, locale) as BriefDocument;
    const roots = document.manifest.pages[0]!.ordered_root_ids.map((root) => root.value);
    expect(brief.title).toBe("Mój projekt");
    expect(brief.version).toBe(1);
    expect(validateBriefGraph(brief, { knownFrameIds: roots })).toMatchObject({ ok: true, issues: [] });
    expect(brief.screens.map((screen) => screen.frameId)).toEqual(roots);
    for (const list of [brief.audience, brief.scenarios, brief.decisions, brief.requirements]) expect(list.length).toBeGreaterThan(0);
    for (const requirement of brief.requirements) expect(requirement.acceptance).not.toBe("");
  });

  it("the older small layouts have no plan", () => {
    expect(exampleBrief("kit-saas", "X", instantiateStarterKit("kit-saas"), "pl")).toBeNull();
  });
});
