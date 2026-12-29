// The two pages of the settings: one name, a way from one to the other, rows of models and of servers built alike.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SettingsConnections } from "./Connections";
import { SettingsPreferences } from "./Review";
import { SidebarSectionsContext } from "../components/shellSlots.ts";
import { Sidebar } from "../components/Sidebar";
import { recordAiProfileTest, saveAiProfile } from "../ai/aiProfiles.ts";
import { resetMcpServersCacheForTests, saveMcpServer } from "../mcp/mcpServers.ts";
import { keymapGroup } from "../editor/keymapGroups.ts";
import { resetPreferencesCacheForTests } from "../preferences.ts";
import { pl } from "../i18n/pl.ts";
import { en } from "../i18n/en.ts";

beforeEach(() => { window.localStorage.clear(); resetPreferencesCacheForTests(); resetMcpServersCacheForTests(); });
afterEach(() => { cleanup(); window.localStorage.clear(); });
const open = (path: string, page: React.ReactElement) => render(<MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>);
const shown = (button: HTMLElement) => { const copy = button.cloneNode(true) as HTMLElement; copy.querySelectorAll(".lh-sr-only").forEach((e) => e.remove()); return copy.textContent!.trim(); };

describe("settings", () => {
  it("both pages lead to each other and say which one is open", () => {
    for (const [path, page, name] of [["/settings/preferences", <SettingsPreferences key="p" />, "Ogólne"], ["/settings/connections", <SettingsConnections key="c" />, "Połączenia"]] as const) {
      open(path, page);
      const nav = within(screen.getByRole("navigation", { name: "Ustawienia" }));
      expect(nav.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/settings/preferences", "/settings/connections"]);
      expect(nav.getByRole("link", { current: "page" }).textContent).toBe(name);
      cleanup();
    }
  });

  it("on a wide screen the two pages stand in the left bar, under the settings, and not above the page too", () => {
    const media = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query === "(min-width: 1025px)", media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      const Bar = () => {
        const [slot, setSlot] = React.useState<HTMLElement | null>(null);
        return <><Sidebar sectionsRef={setSlot} /><SidebarSectionsContext.Provider value={{ desktop: slot, drawer: null }}><main><SettingsConnections /></main></SidebarSectionsContext.Provider></>;
      };
      open("/settings/connections", <Bar />);
      expect(within(screen.getByRole("main")).queryByRole("navigation", { name: "Ustawienia" })).toBeNull();
      const pages = within(screen.getByRole("complementary")).getByRole("navigation", { name: "Ustawienia" });
      expect(within(pages).getByRole("link", { current: "page" }).textContent).toBe("Połączenia");
      const above = within(screen.getByRole("complementary")).getByRole("link", { name: "Ustawienia" });
      expect(above.compareDocumentPosition(pages) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    } finally { window.matchMedia = media; }
  });

  it("the menu marks the settings on both of their pages, and nowhere else", () => {
    for (const [path, marked] of [["/settings/preferences", true], ["/settings/connections", true], ["/product", false]] as const) {
      open(path, <Sidebar />);
      expect(screen.getByRole("link", { name: "Ustawienia" }).getAttribute("aria-current")).toBe(marked ? "page" : null);
      cleanup();
    }
  });

  it("the page is called as the menu calls it, in both languages", () => {
    for (const texts of [pl, en]) {
      expect(texts["prefs.title"]).toBe(texts["nav.settings"]);
      expect(texts["title.preferences"]).toBe(texts["nav.settings"]);
      expect(Object.entries(texts).filter(([, text]) => /preferencj|\bpreferences\b/i.test(text)).map(([key]) => key)).toEqual([]);
    }
  });

  it("the buttons of a model say what they do, and its name only to a screen reader", () => {
    saveAiProfile({ id: "b", name: "Drugi", endpoint: "http://127.0.0.1:3/v1", model: "m" });
    saveAiProfile({ id: "a", name: "Atrapa", endpoint: "http://127.0.0.1:1/v1", model: "m" }, { choose: false });
    recordAiProfileTest("a", { at: "2026-12-22T09:00:00.000Z", ok: true });
    saveMcpServer({ id: "s", name: "Pliki", transport: "http", url: "http://127.0.0.1:2/mcp", enabled: true });
    open("/settings/connections", <SettingsConnections />);
    const row = screen.getByTestId("saved-ai-profile-a");
    const buttons = within(row).getAllByRole("button").filter((button) => button.closest("details") === null);
    expect(buttons.map(shown)).toEqual(["Sprawdź połączenie", "Użyj tego modelu", "Usuń"]);
    expect(buttons.map((button) => button.textContent!.endsWith(" Atrapa"))).toEqual([true, true, true]);
    expect(row.querySelector("[data-connection]")).toHaveAttribute("data-tone", "good");

    // A server of tools is the same kind of row: the same first button, the same warning colour for the last one.
    const list = screen.getByTestId("mcp-list").firstElementChild as HTMLElement;
    const others = within(list).getAllByRole("button", { hidden: true });
    expect(list.className).toBe(row.className);
    expect(shown(others[0]!)).toBe("Sprawdź połączenie");
    expect(others.at(-1)!.className).toBe(buttons.at(-1)!.className);
  });

  it("a group of shortcuts stands whole in one column under its heading", () => {
    open("/settings/preferences", <SettingsPreferences />);
    const columns = [...screen.getByRole("group", { name: pl["prefs.keys.listAria"] }).children];
    expect(columns.map((column) => [...column.querySelectorAll("h3")].map((h) => h.textContent))).toEqual([["Narzędzia", "Warstwy i układ", "Strzałki"], ["Widok", "Edycja"]]);
    const sizes = columns.map((column) => column.querySelectorAll("li").length);
    expect(Math.abs(sizes[0]! - sizes[1]!)).toBeLessThan(8);
    for (const section of document.querySelectorAll(".lh-keymap-groups section")) {
      expect(new Set([...section.querySelectorAll("li")].map((row) => keymapGroup(row.getAttribute("data-command-id")!))).size).toBe(1);
    }
  });
});
