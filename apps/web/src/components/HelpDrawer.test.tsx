import * as React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import rootPackage from "../../../../package.json";
import { HelpDrawer } from "./HelpDrawer";
import { formatShortcut, KEYMAP_ENTRIES } from "../editor/commands";
import { CANVAS_GESTURES } from "../editor/helpShortcuts";
import { DEFAULT_KEYMAP } from "../editor/keymap";
import { setKeymap } from "../preferences";
import { ONBOARDING_CHANGED_EVENT, ONBOARDING_STORAGE_KEY } from "./OnboardingHints";

function HelpDrawerTestShell({ children }: { children: React.ReactNode }) {
  return (
    <MemoryRouter>
      <div style={{ position: "relative" }}>{children}</div>
    </MemoryRouter>
  );
}

function renderHelpDrawer(ui: React.ReactElement) {
  return render(ui, { wrapper: HelpDrawerTestShell });
}

describe("HelpDrawer (M5-01)", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("About says which version this is", () => {
    renderHelpDrawer(<HelpDrawer isOpen={true} onClose={vi.fn()} />);
    expect(rootPackage.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(rootPackage.version).not.toBe("0.0.0");
    expect(screen.getByTestId("help-version")).toHaveTextContent(`Wersja ${rootPackage.version}`);
  });

  it("About links the generated third-party notices (SE01), keyboard reachable, new tab", () => {
    renderHelpDrawer(<HelpDrawer isOpen={true} onClose={vi.fn()} />);
    const link = screen.getByRole("link", { name: /Licencje składników zewnętrznych/i });
    expect(link.getAttribute("href")).toMatch(/THIRD-PARTY-NOTICES\.txt$/);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  const keysOf = (group: string) =>
    within(screen.getByTestId(`help-keys-${group}`)).getAllByRole("listitem").map((row) => [row.querySelector("span")!.textContent, row.querySelector("kbd")!.textContent]);

  it("names every command that has a key, once, and what the mouse does with a key held", () => {
    renderHelpDrawer(<HelpDrawer isOpen={true} onClose={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: /Pomoc i skróty klawiszowe/i })).toBeInTheDocument();
    const listed = ["tools", "layers", "edit", "view"].flatMap(keysOf);
    const bound = KEYMAP_ENTRIES.filter((entry) => entry.defaultShortcut && !/^(nudge|resize)-/.test(entry.id));
    expect(listed.map(([, keys]) => keys).sort()).toEqual(bound.map((entry) => formatShortcut(entry.defaultShortcut)!).sort());
    expect(new Set(listed.map(([name]) => name)).size).toBe(listed.length);
    expect(listed).toEqual(expect.arrayContaining([["Wybierz", "V"], ["Kopiuj styl", formatShortcut("Mod+Alt+C")], ["Przesuń na wierzch", "]"]]));
    const canvas = keysOf("canvas");
    expect(canvas).toHaveLength(CANVAS_GESTURES.length);
    expect(canvas).toContainEqual(["Skopiuj warstwę", `${formatShortcut("Alt")} i przeciągnij`]);
  });

  it("shows the keys the person has chosen, and leads to where they are changed", () => {
    setKeymap({ profile: "custom", overrides: { duplicate: "Mod+J", group: null } });
    renderHelpDrawer(<HelpDrawer isOpen={true} onClose={vi.fn()} />);
    expect(keysOf("edit")).toContainEqual(["Duplikuj zaznaczenie", formatShortcut("Mod+J")]);
    expect(keysOf("layers").map(([name]) => name)).not.toContain("Grupuj zaznaczenie");
    expect(screen.getByRole("link", { name: "Zmień skróty" })).toHaveAttribute("href", "/settings/preferences");
    setKeymap(DEFAULT_KEYMAP);
  });

  it("shows onboarding hint section with restore button", () => {
    renderHelpDrawer(<HelpDrawer isOpen={true} onClose={vi.fn()} />);
    expect(screen.getByText("Pierwsze kroki")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pokaż podpowiedzi startowe ponownie/i })).toBeInTheDocument();
  });

  it("shows about section", () => {
    renderHelpDrawer(<HelpDrawer isOpen={true} onClose={vi.fn()} />);
    expect(screen.getByText(/O aplikacji/i)).toBeInTheDocument();
    expect(screen.getByText(/LayoutHero/i)).toBeInTheDocument();
  });

  it("shows a visible source link in the about section (SE02)", () => {
    renderHelpDrawer(<HelpDrawer isOpen={true} onClose={vi.fn()} />);
    const link = screen.getByRole("link", { name: /Kod źródłowy \(AGPL-3.0-only\)/i });
    expect(link).toHaveAttribute("href", expect.stringContaining("https://"));
    link.focus();
    expect(document.activeElement).toBe(link);
  });

  it("does not render when closed", () => {
    const { container } = renderHelpDrawer(<HelpDrawer isOpen={false} onClose={vi.fn()} />);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("restores dismissed onboarding hints when restore button is clicked", () => {
    const onClose = vi.fn();
    const onReset = vi.fn();
    localStorage.setItem(ONBOARDING_STORAGE_KEY, "1");
    window.addEventListener(ONBOARDING_CHANGED_EVENT, onReset);
    try {
      renderHelpDrawer(<HelpDrawer isOpen={true} onClose={onClose} />);
      fireEvent.click(screen.getByRole("button", { name: /Pokaż podpowiedzi startowe ponownie/i }));
      expect(localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBeNull();
      expect(onReset).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(ONBOARDING_CHANGED_EVENT, onReset);
      localStorage.removeItem(ONBOARDING_STORAGE_KEY);
    }
  });

  it("resumes a paused tutorial from Help at its saved step", () => {
    const onResume = vi.fn();
    renderHelpDrawer(
      <HelpDrawer
        isOpen={true}
        onClose={vi.fn()}
        tutorial={{ status: "paused", step: 1, totalSteps: 3, onResume }}
      />,
    );
    expect(screen.getByTestId("help-tutorial-status")).toHaveTextContent(
      "Samouczek wstrzymany na kroku 2 z 3.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Wznów samouczek" }));
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("offers restart for a completed tutorial and start for an unseen project", () => {
    const onResume = vi.fn();
    const { unmount } = renderHelpDrawer(
      <HelpDrawer
        isOpen={true}
        onClose={vi.fn()}
        tutorial={{ status: "completed", step: 2, totalSteps: 3, onResume }}
      />,
    );
    expect(screen.getByRole("button", { name: "Uruchom samouczek ponownie" })).toBeInTheDocument();
    unmount();
    renderHelpDrawer(
      <HelpDrawer
        isOpen={true}
        onClose={vi.fn()}
        tutorial={{ status: "not-started", step: 0, totalSteps: 3, onResume }}
      />,
    );
    expect(screen.getByRole("button", { name: "Rozpocznij samouczek" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Rozpocznij samouczek" }));
    expect(onResume).toHaveBeenCalledTimes(1);
  });
});
