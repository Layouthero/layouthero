// V5-F08, 0.4.8: the small and the big step of the arrow keys, chosen by the person on this device.
import { afterEach, describe, expect, it, vi } from "vitest";
import { getNudgeSnapshot, PREFERENCES_STORAGE_KEY, readPreferences, resetPreferencesCacheForTests, setNudge } from "../preferences.ts";
import { setLocale } from "../i18n/index.ts";
import { buildEditorCommands, type EditorCommandContext } from "./commands.ts";
import { DEFAULT_NUDGE, sanitizeNudge } from "./nudgeSteps.ts";

const stored = () => JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}") as Record<string, unknown>;
const context: EditorCommandContext = { canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false, selectionCount: 1, canvasReady: true, tool: "select" };

afterEach(() => {
  localStorage.clear();
  resetPreferencesCacheForTests();
  setLocale("en");
});

describe("nudge steps", () => {
  it("keeps a step from 0.01 to 1000 with two decimals, and takes the default for anything else", () => {
    expect(sanitizeNudge(undefined)).toEqual({ small: 1, big: 10 });
    expect(sanitizeNudge({ small: 0.5, big: 25 })).toEqual({ small: 0.5, big: 25 });
    expect(sanitizeNudge({ small: 0.01, big: 1000 })).toEqual({ small: 0.01, big: 1000 });
    expect(sanitizeNudge({ small: 0.126, big: 8.004 })).toEqual({ small: 0.13, big: 8 });
    expect(sanitizeNudge({ small: 0, big: 1001 })).toEqual(DEFAULT_NUDGE);
    expect(sanitizeNudge({ small: -2, big: "8" })).toEqual(DEFAULT_NUDGE);
    expect(sanitizeNudge({ small: Number.NaN, big: Number.POSITIVE_INFINITY })).toEqual(DEFAULT_NUDGE);
    expect(sanitizeNudge("8")).toEqual(DEFAULT_NUDGE);
  });

  it("stores the steps beside the other device preferences, and nothing while they are the default", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ theme: "light", density: "compact" }));
    setNudge({ small: 0.5, big: 8 });
    expect(stored()).toEqual({ theme: "light", density: "compact", nudge: { small: 0.5, big: 8 } });
    resetPreferencesCacheForTests();
    expect(getNudgeSnapshot()).toEqual({ small: 0.5, big: 8 });

    // The field is known: reading does not write the whole object again.
    const write = vi.spyOn(Storage.prototype, "setItem");
    readPreferences();
    expect(write).not.toHaveBeenCalled();
    write.mockRestore();

    setNudge({ small: 1, big: 10 });
    expect(stored()).toEqual({ theme: "light", density: "compact" });
  });

  it("moves by the chosen steps and names them, in the language of the editor", () => {
    setNudge({ small: 0.5, big: 8 });
    const moves: [number, number][] = [];
    const build = () => buildEditorCommands(context, { nudge: (dx, dy) => moves.push([dx, dy]) } as never);
    const find = (id: string) => build().find((command) => command.id === id)!;

    expect(find("nudge-right").label).toBe("Nudge right by 0.5 px");
    expect(find("nudge-up-big").label).toBe("Nudge up by 8 px");
    expect(find("nudge-right").nudge).toEqual({ dx: 0.5, dy: 0 });
    find("nudge-left").run();
    find("nudge-down-big").run();
    expect(moves).toEqual([[-0.5, 0], [0, 8]]);

    setLocale("pl");
    expect(find("nudge-right").label).toBe("Przesuń w prawo o 0,5 px");
  });
});
