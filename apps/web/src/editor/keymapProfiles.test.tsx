import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { KeymapSettings } from "./KeymapSettings.tsx";
import { keymapGroup } from "./keymapGroups.ts";
import { buildEditorCommands, KEYMAP_ENTRIES, type EditorCommandActions } from "./commands.ts";
import { createKeyDispatcher } from "./keyDispatch.ts";
import {
  DEFAULT_KEYMAP,
  PROFILE_BINDINGS,
  isValidCombo,
  profileBinding,
  reservedKind,
  resolveBinding,
  sanitizeKeymap,
  selectProfile,
  withOverride,
  type BuiltInKeymapProfile,
} from "./keymap.ts";
import { PREFERENCES_STORAGE_KEY, getKeymapSnapshot, resetPreferencesCacheForTests, setKeymap } from "../preferences.ts";

function resetStore() {
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  resetPreferencesCacheForTests();
}
beforeEach(resetStore);
afterEach(() => {
  cleanup();
  resetStore();
});

const PROFILES: BuiltInKeymapProfile[] = ["figma", "sketch"];

function actionsMock() {
  const m = {
    setTool: vi.fn(), undo: vi.fn(), redo: vi.fn(), save: vi.fn(), openHistory: vi.fn(), openPalette: vi.fn(),
    deleteSelection: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn(), fitPage: vi.fn(), fitSelection: vi.fn(),
    focusLayers: vi.fn(), focusInspector: vi.fn(), duplicate: vi.fn(), nudge: vi.fn(), toggleOutline: vi.fn(),
    togglePixelSnap: vi.fn(), toggleGrids: vi.fn(), setPreviewWidth: vi.fn(), toggleLeftPanel: vi.fn(), toggleRightPanel: vi.fn(),
    toggleFocus: vi.fn(), resetLayout: vi.fn(),
  };
  return m satisfies EditorCommandActions;
}

function dispatch(keymap: ReturnType<typeof getKeymapSnapshot>, init: KeyboardEventInit) {
  const actions = actionsMock();
  const commands = buildEditorCommands(
    { canEdit: true, canUndo: true, canRedo: true, dirty: true, saving: false, selectionCount: 1, canvasReady: true, tool: "select" },
    actions,
    keymap,
  );
  const notify = vi.fn();
  const dispatcher = createKeyDispatcher({ getCommands: () => commands, applyNudge: vi.fn(), notify });
  const consumed = dispatcher.onKeyDown(new KeyboardEvent("keydown", { cancelable: true, ...init }));
  return { actions, consumed, notify };
}

describe("D39 built-in keymap profiles: tables", () => {
  it.each(PROFILES)("%s only names real rebindable commands and valid, non-reserved combos", (profile) => {
    const ids = new Set(KEYMAP_ENTRIES.map((entry) => entry.id));
    for (const [id, combo] of Object.entries(PROFILE_BINDINGS[profile])) {
      expect(ids.has(id), `${profile}: unknown command ${id}`).toBe(true);
      expect(combo).not.toBeNull();
      expect(isValidCombo(combo), `${profile}:${id}`).toBe(true);
      expect(reservedKind(combo!), `${profile}:${id} reserved`).toBeNull();
      expect(combo).not.toBe("Mod+Y"); // hard-wired alias of Redo
    }
  });

  it.each(PROFILES)("%s has no duplicate binding across all commands and differs from Default", (profile) => {
    const commands = buildEditorCommands(
      { canEdit: true, canUndo: true, canRedo: true, dirty: true, saving: false, selectionCount: 1, canvasReady: true, tool: "select" },
      actionsMock(),
      selectProfile(profile),
    );
    expect(commands.filter((c) => c.shortcutConflict).map((c) => c.id)).toEqual([]);
    const bound = commands.filter((c) => c.shortcut);
    expect(new Set(bound.map((c) => c.shortcut)).size).toBe(bound.length);
    expect(Object.keys(PROFILE_BINDINGS[profile]).length).toBeGreaterThan(3);
    for (const [id, combo] of Object.entries(PROFILE_BINDINGS[profile])) {
      expect(commands.find((c) => c.id === id)?.defaultShortcut).not.toBe(combo);
    }
  });

  it("the two profiles differ from each other", () => {
    expect(PROFILE_BINDINGS.figma.outline).not.toBe(PROFILE_BINDINGS.sketch.outline);
    expect(PROFILE_BINDINGS.figma.palette).not.toBe(PROFILE_BINDINGS.sketch.palette);
  });
});

describe("D39 resolution, overrides and conflicts", () => {
  it("resolves profile table, falls back to the default binding, and applies overrides on top", () => {
    expect(resolveBinding("frame", "F", DEFAULT_KEYMAP)).toBe("F");
    expect(resolveBinding("frame", "F", selectProfile("figma"))).toBe("A");
    expect(resolveBinding("rect", "R", selectProfile("figma"))).toBe("R");
    expect(profileBinding("sketch", "fit-page", "Shift+1")).toBe("Shift+0");
    expect(resolveBinding("frame", "F", { profile: "figma", overrides: { frame: "Mod+J" } })).toBe("Mod+J");
    expect(resolveBinding("frame", "F", { profile: "sketch", overrides: { frame: null } })).toBeNull();
  });

  it("withOverride keeps the built-in profile; dropping the last override returns the plain profile", () => {
    const figma = selectProfile("figma");
    const next = withOverride(figma, "frame", "A", "Mod+J");
    expect(next).toEqual({ profile: "figma", overrides: { frame: "Mod+J" } });
    expect(withOverride(next, "frame", "A", "A")).toEqual({ profile: "figma", overrides: {} });
    expect(withOverride(DEFAULT_KEYMAP, "frame", "F", "Mod+J")).toEqual({ profile: "custom", overrides: { frame: "Mod+J" } });
    expect(withOverride({ profile: "custom", overrides: { frame: "Mod+J" } }, "frame", "F", "F")).toEqual(DEFAULT_KEYMAP);
  });

  it("sanitizes stored profiles; unknown profile falls back to Default; reserved overrides dropped", () => {
    expect(sanitizeKeymap({ profile: "sketch", overrides: { frame: "Mod+W", rect: "Mod+J" } })).toEqual({
      profile: "sketch",
      overrides: { rect: "Mod+J" },
    });
    expect(sanitizeKeymap({ profile: "figma" })).toEqual({ profile: "figma", overrides: {} });
    expect(sanitizeKeymap({ profile: "photoshop", overrides: {} })).toEqual(DEFAULT_KEYMAP);
  });

  it("a custom override that collides with a profile binding is reported as a conflict, not run", () => {
    // Figma: frame = A. Bind Ellipse to A as well.
    const { actions, consumed, notify } = dispatch({ profile: "figma", overrides: { ellipse: "A" } }, { key: "a" });
    expect(consumed).toBe(true);
    expect(actions.setTool).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("przypisany więcej niż jednemu poleceniu"));
  });
});

describe("D39 switching profile changes which key runs which command (registry + dispatcher)", () => {
  it("Frame tool: F in Default, A in Figma/Sketch (F is free there)", () => {
    const def = dispatch(DEFAULT_KEYMAP, { key: "f" });
    expect(def.actions.setTool).toHaveBeenCalledWith("frame");
    for (const profile of PROFILES) {
      const a = dispatch(selectProfile(profile), { key: "a" });
      expect(a.actions.setTool).toHaveBeenCalledWith("frame");
      const f = dispatch(selectProfile(profile), { key: "f" });
      expect(f.consumed).toBe(false);
      expect(f.actions.setTool).not.toHaveBeenCalled();
    }
    expect(dispatch(DEFAULT_KEYMAP, { key: "a" }).consumed).toBe(false);
  });

  it("Figma: Ctrl+Shift+Y toggles outline, Alt+1 toggles the left panel, Ctrl+/ opens the palette", () => {
    const figma = selectProfile("figma");
    expect(dispatch(figma, { key: "y", ctrlKey: true, shiftKey: true }).actions.toggleOutline).toHaveBeenCalledTimes(1);
    expect(dispatch(figma, { key: "1", code: "Digit1", altKey: true }).actions.toggleLeftPanel).toHaveBeenCalledTimes(1);
    expect(dispatch(figma, { key: "/", ctrlKey: true }).actions.openPalette).toHaveBeenCalledTimes(1);
    expect(dispatch(figma, { key: "k", ctrlKey: true }).actions.openPalette).not.toHaveBeenCalled();
    expect(dispatch(DEFAULT_KEYMAP, { key: "k", ctrlKey: true }).actions.openPalette).toHaveBeenCalledTimes(1);
  });

  it("Sketch: Ctrl+Alt+O outline, Shift+0 fit page", () => {
    const sketch = selectProfile("sketch");
    expect(dispatch(sketch, { key: "o", ctrlKey: true, altKey: true, code: "KeyO" }).actions.toggleOutline).toHaveBeenCalledTimes(1);
    expect(dispatch(sketch, { key: ")", shiftKey: true, code: "Digit0" }).actions.fitPage).toHaveBeenCalledTimes(1);
    expect(dispatch(sketch, { key: "!", shiftKey: true, code: "Digit1" }).actions.fitPage).not.toHaveBeenCalled();
  });

  it("persists the profile like the other keymap preferences and survives a reload", () => {
    setKeymap(selectProfile("figma"));
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!).keymap).toEqual({ profile: "figma", overrides: {} });
    resetPreferencesCacheForTests();
    expect(getKeymapSnapshot()).toEqual({ profile: "figma", overrides: {} });
    setKeymap(DEFAULT_KEYMAP);
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!).keymap).toBeUndefined();
  });
});

describe("D39 profile selector in preferences", () => {
  it("offers three Polish-labelled profiles, switches and shows the new bindings", () => {
    render(<KeymapSettings />);
    const select = screen.getByLabelText("Profil skrótów") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["Domyślny LayoutHero", "Zgodny z Figma", "Zgodny ze Sketch"]);
    expect(screen.getByTestId("keymap-binding-frame").textContent).toBe("F");
    fireEvent.change(select, { target: { value: "figma" } });
    expect(getKeymapSnapshot()).toEqual({ profile: "figma", overrides: {} });
    expect(screen.getByTestId("keymap-binding-frame").textContent).toBe("A");
    expect(screen.getByTestId("keymap-profile").textContent).toContain("Zgodny z Figma");
    fireEvent.change(select, { target: { value: "sketch" } });
    expect(screen.getByTestId("keymap-binding-fit-page").textContent).toBe("Shift+0");
    fireEvent.change(select, { target: { value: "default" } });
    expect(screen.getByTestId("keymap-binding-frame").textContent).toBe("F");
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!).keymap).toBeUndefined();
  });

  it("rebinding on a built-in profile keeps the profile, refuses conflicts, reset-all keeps the profile", () => {
    setKeymap(selectProfile("figma"));
    render(<KeymapSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Zmień skrót: Prostokąt" }));
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    expect(getKeymapSnapshot()).toEqual({ profile: "figma", overrides: { rect: "Mod+J" } });
    expect(screen.getByTestId("keymap-profile").textContent).toContain("własne zmiany");
    // A is Figma's Frame binding: binding Ellipse to it must be refused.
    fireEvent.click(screen.getByRole("button", { name: "Zmień skrót: Elipsa" }));
    fireEvent.keyDown(window, { key: "a" });
    expect(screen.getByRole("alert").textContent).toContain("jest już przypisany");
    expect(getKeymapSnapshot().overrides).toEqual({ rect: "Mod+J" });
    fireEvent.click(screen.getByRole("button", { name: "Przywróć wszystkie skróty" }));
    expect(getKeymapSnapshot()).toEqual({ profile: "figma", overrides: {} });
  });

  it("every command is in the group where a person looks for it, and the search finds a name or the keys", () => {
    expect(KEYMAP_ENTRIES.filter((entry) => keymapGroup(entry.id) === null).map((entry) => entry.id)).toEqual([]);
    render(<KeymapSettings />);
    expect(within(screen.getByRole("group", { name: "Lista poleceń i skrótów" })).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Narzędzia", "Warstwy i układ", "Strzałki", "Widok", "Edycja"]);
    expect(within(screen.getByRole("group", { name: "Narzędzia" })).getByText("Pióro")).toBeInTheDocument();
    const search = screen.getByRole("searchbox", { name: "Szukaj polecenia lub skrótu" });
    fireEvent.change(search, { target: { value: "elip" } });
    expect(screen.getAllByRole("listitem").map((row) => row.getAttribute("data-command-id"))).toEqual(["ellipse"]);
    fireEvent.change(search, { target: { value: "ctrl+d" } });
    expect(screen.getAllByRole("listitem").map((row) => row.getAttribute("data-command-id"))).toEqual(["duplicate"]);
    fireEvent.change(search, { target: { value: "nie ma" } });
    expect(screen.getByRole("status")).toHaveTextContent("Nic nie pasuje do „nie ma”.");
  });

  it("the keyboard goes back to the keys after a change and after Escape", () => {
    setKeymap(selectProfile("default"));
    render(<KeymapSettings />);
    const keys = () => screen.getByRole("button", { name: "Zmień skrót: Prostokąt" });
    fireEvent.click(keys());
    expect(screen.getByRole("status")).toHaveTextContent("Naciśnij nową kombinację dla „Prostokąt”");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(keys()).toHaveFocus();
    fireEvent.click(keys());
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    expect(keys()).toHaveFocus();
    expect(keys()).toHaveAccessibleDescription("Ctrl+J");
  });
});

describe("V5-F08: a key that arrived with the grids gives way to a person's own key", () => {
  const shiftG = { key: "G", code: "KeyG", shiftKey: true };

  it("shows the grids with Shift+G when nobody holds it", () => {
    for (const keymap of [DEFAULT_KEYMAP, selectProfile("figma"), selectProfile("sketch")]) {
      const { actions } = dispatch(keymap, shiftG);
      expect(actions.toggleGrids).toHaveBeenCalledTimes(1);
    }
  });

  it("runs the command a person had given Shift+G, without a conflict, on every profile", () => {
    for (const profile of ["custom", "figma", "sketch"] as const) {
      const { actions, notify } = dispatch({ profile, overrides: { outline: "Shift+G" } }, shiftG);
      expect(actions.toggleOutline).toHaveBeenCalledTimes(1);
      expect(actions.toggleGrids).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    }
  });

  it("lists the grids without a key then, and keeps a key the person gives them", () => {
    expect(resolveBinding("toggle-grids", "Shift+G", { profile: "custom", overrides: { outline: "Shift+G" } })).toBeNull();
    expect(resolveBinding("toggle-grids", "Shift+G", { profile: "custom", overrides: { outline: "Shift+G", "toggle-grids": "Mod+Alt+G" } })).toBe("Mod+Alt+G");
  });
});
