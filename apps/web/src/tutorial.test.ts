import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  TUTORIAL_STEPS,
  TUTORIAL_STORAGE_KEY,
  advanceTutorialRecord,
  currentTutorialStep,
  isTutorialVisible,
  pauseTutorialRecord,
  readTutorialRecord,
  readTutorialStore,
  resumeTutorialRecord,
  saveTutorialRecord,
} from "./tutorial";
import { PREFERENCES_STORAGE_KEY } from "./preferences";

describe("project tutorial state (M1-07.02)", () => {
  beforeEach(() => {
    localStorage.removeItem(TUTORIAL_STORAGE_KEY);
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem(TUTORIAL_STORAGE_KEY);
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  });

  it("starts an unseen project at step 1 and advances to completion", () => {
    expect(TUTORIAL_STEPS.length).toBeGreaterThanOrEqual(3);
    expect(isTutorialVisible(null)).toBe(true);
    expect(currentTutorialStep(null)).toBe(0);

    const second = advanceTutorialRecord(null);
    expect(second).toEqual({ status: "active", step: 1 });
    saveTutorialRecord("project-a", second);
    expect(readTutorialRecord("project-a")).toEqual({ status: "active", step: 1 });

    let record = second;
    for (let i = 1; i < TUTORIAL_STEPS.length; i += 1) {
      record = advanceTutorialRecord(record);
    }
    expect(record).toEqual({ status: "completed", step: TUTORIAL_STEPS.length - 1 });
    expect(isTutorialVisible(record)).toBe(false);
  });

  it("pauses after step 1 and resumes at the same step after a reload", () => {
    const paused = pauseTutorialRecord(advanceTutorialRecord(null).step);
    saveTutorialRecord("project-a", paused);
    expect(paused).toEqual({ status: "paused", step: 1 });
    expect(isTutorialVisible(paused)).toBe(false);

    // Reload: a fresh read from localStorage sees the paused step.
    const reloaded = readTutorialRecord("project-a");
    expect(reloaded).toEqual({ status: "paused", step: 1 });
    const resumed = resumeTutorialRecord(reloaded);
    expect(resumed).toEqual({ status: "active", step: 1 });
    saveTutorialRecord("project-a", resumed);
    expect(isTutorialVisible(readTutorialRecord("project-a"))).toBe(true);
    expect(currentTutorialStep(readTutorialRecord("project-a"))).toBe(1);
  });

  it("restarts a completed or skipped tutorial from step 1 and keeps other projects intact", () => {
    saveTutorialRecord("project-a", { status: "completed", step: 2 });
    saveTutorialRecord("project-b", pauseTutorialRecord(1));
    expect(resumeTutorialRecord({ status: "completed", step: 2 })).toEqual({
      status: "active",
      step: 0,
    });
    expect(resumeTutorialRecord({ status: "skipped", step: 0 })).toEqual({ status: "active", step: 0 });
    expect(readTutorialStore()["project-a"]).toEqual({ status: "completed", step: 2 });
    expect(readTutorialStore()["project-b"]).toEqual({ status: "paused", step: 1 });
  });

  it("ignores invalid stored tutorial data and guards localStorage failures", () => {
    localStorage.setItem(TUTORIAL_STORAGE_KEY, "not json");
    expect(readTutorialStore()).toEqual({});
    localStorage.setItem(
      TUTORIAL_STORAGE_KEY,
      JSON.stringify({ good: { status: "paused", step: 1 }, bad: { status: "active", step: 99 }, nope: 4 }),
    );
    expect(readTutorialStore()).toEqual({ good: { status: "paused", step: 1 } });

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage full");
    });
    expect(() => readTutorialRecord("project-a")).not.toThrow();
    expect(readTutorialRecord("project-a")).toBeNull();
    expect(() => saveTutorialRecord("project-a", pauseTutorialRecord(1))).not.toThrow();
  });
});
