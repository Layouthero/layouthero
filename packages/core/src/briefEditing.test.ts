import { describe, expect, it } from "vitest";
import {
  addAudience,
  addDecision,
  addRequirement,
  addScreenForRequirement,
  linkScreenFrame,
  addScenario,
  createEmptyBrief,
  createStarterBrief,
  isUntouchedStarterBrief,
  removeAudience,
  removeRequirement,
  removeScenario,
  renameRequirement,
  updateAudience,
  updateBriefSummary,
  updateScenario,
  validateBriefGraph,
} from "./brief";

describe("empty brief and starter detection (D20)", () => {
  it("empty brief has no content and is not the starter", () => {
    const empty = createEmptyBrief("My project");
    expect(empty.requirements).toEqual([]);
    expect(empty.audience).toEqual([]);
    expect(empty.scenarios).toEqual([]);
    expect(empty.summary).toBe("");
    expect(isUntouchedStarterBrief(empty)).toBe(false);
    expect(validateBriefGraph(empty).ok).toBe(true);
  });

  it("detects untouched starter, also with frames linked, but not after any edit", () => {
    expect(isUntouchedStarterBrief(createStarterBrief("X"))).toBe(true);
    expect(isUntouchedStarterBrief(createStarterBrief("X", ["f1", "f2"]))).toBe(true);
    expect(isUntouchedStarterBrief(renameRequirement(createStarterBrief("X"), "req-1", "Inne"))).toBe(false);
    expect(isUntouchedStarterBrief(addAudience(createStarterBrief("X"), { name: "Ja" }))).toBe(false);
  });
});

describe("audience / scenario / requirement editing (D20)", () => {
  it("changes the summary as a new version, and the same words are no change", () => {
    const before = createEmptyBrief("P");
    const after = updateBriefSummary(before, "Strona pracowni");
    expect(after).toMatchObject({ summary: "Strona pracowni", version: before.version + 1 });
    expect(before.summary).toBe("");
    expect(updateBriefSummary(after, "Strona pracowni")).toBe(after);
  });

  it("adds, edits and removes audience and scenarios; removing audience drops its scenarios", () => {
    let brief = addAudience(createEmptyBrief("P"), { name: "Freelancers", jobs: "Send offers" });
    expect(brief.audience[0]).toMatchObject({ id: "aud-1", name: "Freelancers", assumption: false });
    brief = updateAudience(brief, "aud-1", { name: "Freelancerzy UI" });
    brief = addScenario(brief, { personaId: "aud-1", title: "Sends an offer" });
    brief = updateScenario(brief, "sc-1", { title: "Sends an offer to a client" });
    expect(brief.scenarios[0]!.title).toBe("Sends an offer to a client");
    expect(() => addScenario(brief, { personaId: "nope", title: "x" })).toThrow();
    expect(removeScenario(brief, "sc-1").scenarios).toEqual([]);
    const afterAudience = removeAudience(brief, "aud-1");
    expect(afterAudience.audience).toEqual([]);
    expect(afterAudience.scenarios).toEqual([]);
    expect(afterAudience.version).toBeGreaterThan(brief.version);
  });

  it("adds a requirement with stable id and removes it with its dependants, leaving a valid graph", () => {
    const added = addRequirement(createEmptyBrief("P"), { title: "PDF export", acceptance: "The PDF downloads" });
    expect(added.requirements[0]).toMatchObject({ id: "req-1", title: "PDF export", priority: "should" });
    const starter = createStarterBrief("S");
    const removed = removeRequirement(starter, "req-1");
    expect(removed.requirements.map((r) => r.id)).toEqual(["req-2"]);
    expect(removed.requirements[0]!.dependsOn).toEqual([]);
    expect(removed.screens.map((s) => s.id)).toEqual(["screen-2"]);
    expect(removed.actions.map((a) => a.id)).toEqual(["act-2"]);
    expect(removed.flows.map((f) => f.id)).toEqual(["flow-2"]);
    expect(validateBriefGraph(removed).ok).toBe(true);
    expect(() => removeRequirement(starter, "req-9")).toThrow();
  });
});

describe("addDecision", () => {
  it("records the first decision on an empty brief and bumps the version", () => {
    const empty = createEmptyBrief("Projekt");
    const next = addDecision(empty, { decision: "Eksport po zatwierdzeniu.", rationale: "Audyt.", source: "owner" });
    expect(next.version).toBe(empty.version + 1);
    expect(next.decisions).toEqual([
      { id: "dec-1", decision: "Eksport po zatwierdzeniu.", rationale: "Audyt.", source: "owner", status: "accepted" },
    ]);
    expect(empty.decisions).toEqual([]);
  });

  it("rejects empty text and duplicate ids", () => {
    const empty = createEmptyBrief("Projekt");
    expect(() => addDecision(empty, { decision: "  ", rationale: "x", source: "owner" })).toThrow();
    const one = addDecision(empty, { decision: "A", rationale: "x", source: "owner" });
    expect(() => addDecision(one, { id: "dec-1", decision: "B", rationale: "y", source: "owner" })).toThrow();
  });
});

describe("addScreenForRequirement (M6-02.02)", () => {
  const states = [
    { key: "default", name: "Default", critical: true, required: true },
    { key: "empty", name: "Empty", critical: false, required: true },
  ];

  it("gives a requirement without a screen one flow, one screen and its states, and stays a valid graph", () => {
    const base = addRequirement(createEmptyBrief("P"), { title: "Checkout", acceptance: "Pays" });
    const id = base.requirements[0]!.id;
    const next = addScreenForRequirement(base, id, { states });
    expect(next.version).toBe(base.version + 1);
    expect(next.screens).toHaveLength(1);
    const screen = next.screens[0]!;
    expect(screen).toMatchObject({ requirementId: id, name: "Checkout", frameId: null });
    expect(screen.states.map((state) => state.id)).toEqual([`${screen.id}:default`, `${screen.id}:empty`]);
    expect(next.flows).toHaveLength(1);
    expect(next.requirements[0]).toMatchObject({ screenIds: [screen.id], stateIds: screen.states.map((s) => s.id) });
    expect(validateBriefGraph(next).ok).toBe(true);
    // The input brief is untouched.
    expect(base.screens).toEqual([]);
  });

  it("is idempotent: a requirement that already has a screen returns the same brief", () => {
    const base = addRequirement(createEmptyBrief("P"), { title: "Checkout", acceptance: "Pays" });
    const once = addScreenForRequirement(base, base.requirements[0]!.id, { states });
    const twice = addScreenForRequirement(once, base.requirements[0]!.id, { states });
    expect(twice).toBe(once);
    expect(twice.screens).toHaveLength(1);
  });

  it("reuses the requirement's existing flow and rejects unknown requirements", () => {
    const starter = createStarterBrief("P");
    const added = addRequirement(starter, { title: "Extra", acceptance: "x" });
    const withScreen = addScreenForRequirement(added, "req-3", { states, screenName: "Extra screen" });
    expect(withScreen.screens.at(-1)?.name).toBe("Extra screen");
    expect(validateBriefGraph(withScreen).ok).toBe(true);
    expect(() => addScreenForRequirement(starter, "nope", { states })).toThrow(/Unknown requirement/);
    expect(linkScreenFrame(withScreen, withScreen.screens.at(-1)!.id, "f1").screens.at(-1)?.frameId).toBe("f1");
  });
});
