import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
import { BrowserRouter, MemoryRouter, Routes, Route } from "react-router-dom";
import { ThemeToggle } from "./components/ThemeToggle";
import { Button } from "./components/Button";
import { Shell } from "./components/Shell";
import { StageNavigation } from "./components/StageNavigation";
import { Projects, NewProject } from "./routes/Projects";
import { Plan } from "./routes/Plan";
import { Explore } from "./routes/Explore";
import { Design } from "./routes/Design";
import { Deliver } from "./routes/Deliver";
import { SettingsConnections } from "./routes/Connections";
import { openConnection } from "./test/connections.ts";
import { Review, SettingsPreferences } from "./routes/Review";
import { Drawer } from "./components/Drawer";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests } from "./preferences";
import * as React from "react";

const DEFAULT_PROJECT = { name: "Forma", branch: "main" };

// Test wrapper component for Drawer with controlled open state
const DrawerTestWrapper: React.FC<{ initialOpen?: boolean }> = ({ initialOpen = true }) => {
  const [isOpen, setIsOpen] = React.useState(initialOpen);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  return (
    <div>
      <button ref={triggerRef} data-testid="trigger-btn">
        Open Drawer
      </button>
      <Drawer
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title="Test Drawer"
        triggerRef={triggerRef}
      >
        <button data-testid="drawer-content-btn">Content Button</button>
      </Drawer>
    </div>
  );
};

const DrawerWithMultipleButtons: React.FC = () => {
  const [isOpen, setIsOpen] = React.useState(true);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  return (
    <div>
      <button ref={triggerRef} data-testid="trigger-btn">
        Open Drawer
      </button>
      <Drawer
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title="Test Drawer"
        triggerRef={triggerRef}
      >
        <button data-testid="btn1">Button 1</button>
        <button data-testid="btn2">Button 2</button>
        <button data-testid="btn3">Button 3</button>
      </Drawer>
    </div>
  );
};

describe("ThemeToggle", () => {
  it("renders light theme button", () => {
    const onToggle = vi.fn();
    render(<ThemeToggle theme="light" onToggle={onToggle} />);
    const btn = screen.getAllByRole("button")[0];
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("renders dark theme button", () => {
    const onToggle = vi.fn();
    render(<ThemeToggle theme="dark" onToggle={onToggle} />);
    const btn = screen.getAllByRole("button")[0];
    expect(btn).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Button", () => {
  it("renders primary variant with correct text", () => {
    render(<Button variant="primary">Create project</Button>);
    const btn = screen.getByRole("button", { name: "Create project" });
    expect(btn).toHaveClass("lh-button--primary");
  });

  it("calls onClick handler", () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Click me</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Click me" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("disables when disabled prop is set", () => {
    render(<Button disabled>Disabled</Button>);
    expect(screen.getByRole("button", { name: "Disabled" })).toBeDisabled();
  });
});

describe("Shell", () => {
  it("renders header with brand link", () => {
    render(
      <BrowserRouter>
        <Shell project={DEFAULT_PROJECT} theme="light" onThemeToggle={vi.fn()}>
          <Projects />
        </Shell>
      </BrowserRouter>,
    );
    expect(screen.getByRole("link", { name: /LayoutHero/ })).toBeInTheDocument();
  });

  it("renders shell layout structure", () => {
    render(
      <BrowserRouter>
        <Shell project={DEFAULT_PROJECT} theme="light" onThemeToggle={vi.fn()}>
          <Projects />
        </Shell>
      </BrowserRouter>,
    );
    expect(screen.getByRole("link", { name: /LayoutHero/ })).toBeInTheDocument();
    expect(screen.getByTestId("shell-main")).toBeInTheDocument();
  });

  it("/projects sits in the same shell as the other top-level routes: header, sidebar, current item highlighted", () => {
    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <Shell project={DEFAULT_PROJECT} theme="light" onThemeToggle={vi.fn()}>
          <Projects />
        </Shell>
      </MemoryRouter>,
    );
    expect(screen.getByRole("banner")).toBeInTheDocument();
    const sidebar = screen.getByRole("complementary", { name: "Panel boczny projektów" });
    expect(within(sidebar).getByRole("link", { name: "Wszystkie projekty" })).toHaveAttribute("aria-current", "page");
    expect(within(sidebar).getByRole("link", { name: "Ustawienia" })).not.toHaveAttribute("aria-current");
    // Landmarks and focus order: skip link first, then the header, the sidebar, then main.
    const skip = screen.getByRole("link", { name: "Przejdź do treści głównej" });
    expect(skip).toHaveAttribute("href", "#main");
    const main = screen.getByTestId("shell-main");
    expect(main).toHaveAttribute("id", "main");
    expect(main).toHaveAttribute("tabindex", "-1");
    const order = (a: Element, b: Element) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(order(skip, screen.getByRole("banner"))).toBeTruthy();
    expect(order(screen.getByRole("banner"), sidebar)).toBeTruthy();
    expect(order(sidebar, main)).toBeTruthy();
    // Mobile menu trigger is there too, like on the other routes.
    expect(screen.getByRole("button", { name: "Otwórz menu" })).toBeInTheDocument();
  });

  // Intentional behaviour change, owner decision 2026-12-21: /projects/new used to be chrome-less.
  it("the create-project wizard sits inside the regular shell, with header and sidebar", () => {
    render(
      <MemoryRouter initialEntries={["/projects/new"]}>
        <Shell project={DEFAULT_PROJECT} theme="light" onThemeToggle={vi.fn()}>
          <div>kreator</div>
        </Shell>
      </MemoryRouter>,
    );
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("complementary")).toBeInTheDocument();
    expect(screen.getByText("kreator")).toBeInTheDocument();
  });

  it("does not render Agent workspace button", () => {
    render(
      <BrowserRouter>
        <Shell project={DEFAULT_PROJECT} theme="light" onThemeToggle={vi.fn()}>
          <Plan />
        </Shell>
      </BrowserRouter>,
    );
    expect(screen.queryByLabelText("Agent workspace")).not.toBeInTheDocument();
  });
});

describe("Drawer", () => {
  beforeEach(() => {
    document.body.style.overflow = "";
  });

  it("does not render when closed", () => {
    render(<DrawerTestWrapper initialOpen={false} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("drawer-content-btn")).not.toBeInTheDocument();
  });

  it("renders dialog with correct semantics when open", () => {
    render(<DrawerTestWrapper initialOpen={true} />);
    const dialog = screen.getByRole("dialog", { name: "Test Drawer" });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByText("Test Drawer")).toBeInTheDocument();
  });

  it("closes on Escape key", () => {
    render(<DrawerTestWrapper initialOpen={true} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Test Drawer" })).not.toBeInTheDocument();
  });

  it("closes on backdrop click", () => {
    render(<DrawerTestWrapper initialOpen={true} />);
    const backdrop = document.querySelector(".lh-drawer-backdrop");
    expect(backdrop).toBeInTheDocument();
    fireEvent.click(backdrop!);
    expect(screen.queryByRole("dialog", { name: "Test Drawer" })).not.toBeInTheDocument();
  });

  it("closes on close button click", () => {
    render(<DrawerTestWrapper initialOpen={true} />);
    const closeButton = screen.getByRole("button", { name: "Zamknij: Test Drawer" });
    fireEvent.click(closeButton);
    expect(screen.queryByRole("dialog", { name: "Test Drawer" })).not.toBeInTheDocument();
  });

  it("focuses first focusable element in content on open", async () => {
    render(<DrawerTestWrapper initialOpen={true} />);
    const contentButton = screen.getByTestId("drawer-content-btn");
    await waitFor(() => {
      expect(contentButton).toHaveFocus();
    });
  });

  it("returns focus to trigger on close", async () => {
    render(<DrawerTestWrapper initialOpen={true} />);
    const contentButton = screen.getByTestId("drawer-content-btn");
    const triggerButton = screen.getByTestId("trigger-btn");

    await waitFor(() => {
      expect(contentButton).toHaveFocus();
    });

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => {
      expect(triggerButton).toHaveFocus();
    });
  });

  it("traps focus with Tab key", async () => {
    render(<DrawerWithMultipleButtons />);

    const btn1 = screen.getByTestId("btn1");
    const btn3 = screen.getByTestId("btn3");

    await waitFor(() => {
      expect(btn1).toHaveFocus();
    });

    const close = screen.getByRole("button", { name: "Zamknij: Test Drawer" });
    act(() => close.focus());
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(btn3).toHaveFocus();

    fireEvent.keyDown(btn3, { key: "Tab" });
    expect(close).toHaveFocus();
  });

  it("prevents body scroll when open and restores on close", () => {
    const originalOverflow = "auto";
    document.body.style.overflow = originalOverflow;
    render(<DrawerTestWrapper initialOpen={true} />);
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.body.style.overflow).toBe(originalOverflow);
  });
});

describe("Mobile navigation integration", () => {
  it("opens drawer when mobile menu button clicked", () => {
    render(
      <BrowserRouter>
        <Shell project={DEFAULT_PROJECT} theme="light" onThemeToggle={vi.fn()}>
          <Plan />
        </Shell>
      </BrowserRouter>,
    );

    const mobileMenuButton = screen.getByLabelText("Otwórz menu");
    expect(mobileMenuButton).toBeInTheDocument();
    expect(mobileMenuButton).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(mobileMenuButton);

    const drawer = screen.getByRole("dialog", { name: "Projekty" });
    expect(drawer.querySelector('a[href="/projects"]')).toBeInTheDocument();
    expect(drawer.querySelector('a[href="/settings/preferences"]')).toBeInTheDocument();
    expect(mobileMenuButton).toHaveAttribute("aria-expanded", "true");
  });

  it("closes drawer when Escape pressed", () => {
    render(
      <BrowserRouter>
        <Shell project={DEFAULT_PROJECT} theme="light" onThemeToggle={vi.fn()}>
          <Plan />
        </Shell>
      </BrowserRouter>,
    );

    const mobileMenuButton = screen.getByLabelText("Otwórz menu");
    fireEvent.click(mobileMenuButton);
    expect(screen.getByRole("dialog", { name: "Projekty" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Projekty" })).not.toBeInTheDocument();
    expect(mobileMenuButton).toHaveFocus();
  });

  it("mobile menu button has aria-controls pointing to drawer", () => {
    render(
      <BrowserRouter>
        <Shell project={DEFAULT_PROJECT} theme="light" onThemeToggle={vi.fn()}>
          <Plan />
        </Shell>
      </BrowserRouter>,
    );

    const mobileMenuButton = screen.getByLabelText("Otwórz menu");
    expect(mobileMenuButton).toHaveAttribute("aria-controls", "mobile-drawer");
  });
});

describe("Route components", () => {
  it("renders Projects route content", () => {
    render(
      <BrowserRouter>
        <Projects />
      </BrowserRouter>,
    );
    expect(screen.getByRole("heading", { name: "Projekty" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Utwórz projekt/i })).toHaveAttribute(
      "href",
      "/projects/new",
    );
    expect(screen.queryByText(/Sample projects/i)).not.toBeInTheDocument();
  });

  it("renders Plan route content", () => {
    render(
      <BrowserRouter>
        <Plan />
      </BrowserRouter>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Zacznij od jednego wymagania" })).toBeInTheDocument();
  });

  it("renders Explore route content", () => {
    render(
      <BrowserRouter>
        <Explore />
      </BrowserRouter>,
    );
    expect(screen.getByTestId("explore-no-provider")).toBeInTheDocument();
    expect(screen.queryByText(/Editorial/i)).not.toBeInTheDocument();
  });

  it("renders Design route content", () => {
    render(
      <BrowserRouter>
        <Design />
      </BrowserRouter>,
    );
    expect(screen.getByText(/Puste płótno/i)).toBeInTheDocument();
  });

  it("renders Review route content", () => {
    render(
      <BrowserRouter>
        <Review />
      </BrowserRouter>,
    );
    expect(screen.getByText(/Audyt jakości/i)).toBeInTheDocument();
  });

  it("renders Deliver route content", () => {
    render(
      <BrowserRouter>
        <Deliver />
      </BrowserRouter>,
    );
    expect(screen.getByText(/Inspekcja i kod/i)).toBeInTheDocument();
  });

  it("renders Settings Preferences route content", () => {
    render(
      <BrowserRouter>
        <SettingsPreferences />
      </BrowserRouter>,
    );
    expect(screen.getByText(/zmienia się razem z ustawieniem komputera/i)).toBeInTheDocument();
  });
});

describe("No fake navigation in route cards (M1-05)", () => {
  it("Plan renders sections without same-screen links", () => {
    render(<BrowserRouter><Plan /></BrowserRouter>);
    expect(screen.getByRole("heading", { level: 2, name: "Zacznij od jednego wymagania" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Edit brief/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /View inventory/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open matrix/i })).not.toBeInTheDocument();
  });

  it("Explore shows no fake directions and links only to Connections", () => {
    render(<BrowserRouter><Explore /></BrowserRouter>);
    expect(screen.getByRole("link", { name: "Przejdź do Połączeń" })).toHaveAttribute("href", "/settings/connections");
    expect(screen.queryByText(/Data-first|Guided|Editorial/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Select direction/i })).not.toBeInTheDocument();
  });

  it("Review renders sections without same-screen links", () => {
    render(<BrowserRouter><Review /></BrowserRouter>);
    expect(screen.getByText(/Audyt jakości/i)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Run audit/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /View findings/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Review proposals/i })).not.toBeInTheDocument();
  });

  it("Deliver renders sections without same-screen links", () => {
    render(<BrowserRouter><Deliver /></BrowserRouter>);
    expect(screen.getByText(/Inspekcja i kod/i)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Inspect node/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Export artifact/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /View diagnostics/i })).not.toBeInTheDocument();
  });
});

describe("Design toolbar unavailable (M1-05)", () => {
  it("toolbar buttons are disabled and there is no create-frame link", () => {
    render(<BrowserRouter><Design /></BrowserRouter>);
    for (const name of ["Wybierz (V)", "Ramka (F)", "Pióro (P)", "Tekst (T)", "Rączka (H)"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    expect(screen.queryByRole("link", { name: /Create frame/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Puste płótno/i)).toBeInTheDocument();
  });
});

describe("Design panel states", () => {
  it.each([
    ["Warstwy", "Na tej stronie nie ma warstw."],
    ["Inspektor", "Nic nie zaznaczono."],
  ])("opens %s and restores keyboard focus after Escape", async (label, emptyState) => {
    render(<Design />);
    const trigger = screen.getByRole("button", { name: label });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: label });
    const close = within(dialog).getByRole("button", { name: `Zamknij: ${label}` });
    expect(within(dialog).getByText(emptyState)).toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(close).toHaveFocus());

    fireEvent.keyDown(document, { key: "Escape" });
    expect(dialog).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

describe("Settings actions unavailable (M1-05)", () => {
  it("a provider that is not there yet says so, and what works is enabled", () => {
    render(<BrowserRouter><SettingsConnections /></BrowserRouter>);
    // A provider that does not exist yet is one line with its state, not a button that never works.
    const cloud = screen.getByRole("article", { name: "Dostawca AI w chmurze" });
    expect(cloud).toHaveTextContent("Niedostępne");
    expect(within(cloud).queryByRole("button")).toBeNull();
    // M3-08.01: the MCP card is no longer a disabled placeholder; it is a working registry.
    expect(screen.queryByRole("button", { name: "Zarządzaj" })).toBeNull();
    openConnection("mcp");
    expect(screen.getByRole("button", { name: "Dodaj serwer" })).toBeEnabled();
  });
});

describe("Settings preferences (M1-07.02)", () => {
  beforeEach(() => {
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
  });

  afterEach(() => {
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
  });

  it("persists theme and density changes and resets preferences", () => {
    render(<BrowserRouter><SettingsPreferences /></BrowserRouter>);
    expect(screen.getByTestId("preferences-status")).toHaveTextContent("Motyw: Jasny. Gęstość: Wygodna.");
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}")).toMatchObject({
      theme: "light",
      density: "comfortable",
    });

    fireEvent.click(screen.getByRole("button", { name: "Ciemny" }));
    expect(screen.getByTestId("preferences-status")).toHaveTextContent("Motyw: Ciemny. Gęstość: Wygodna.");
    fireEvent.click(screen.getByRole("button", { name: "Systemowy" }));
    expect(screen.getByTestId("preferences-status")).toHaveTextContent("Motyw: Systemowy. Gęstość: Wygodna.");
    fireEvent.click(screen.getByRole("button", { name: "Jasny" }));
    expect(screen.getByTestId("preferences-status")).toHaveTextContent("Motyw: Jasny. Gęstość: Wygodna.");
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}")).toMatchObject({
      theme: "light",
      density: "comfortable",
    });

    fireEvent.click(screen.getByRole("button", { name: "Zwarta" }));
    expect(screen.getByTestId("preferences-status")).toHaveTextContent("Motyw: Jasny. Gęstość: Zwarta.");
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}")).toMatchObject({
      theme: "light",
      density: "compact",
    });

    expect(screen.getByRole("button", { name: "Zwarta" })).toHaveAttribute("aria-pressed", "true");
    // It deletes nothing: an ordinary button of the card about the look, not a red one of a card about data.
    const reset = within(screen.getByRole("region", { name: "Wygląd" })).getByRole("button", { name: "Przywróć wygląd" });
    expect(reset).not.toHaveClass("lh-button--danger");
    // The reset asks first, and Cancel changes nothing.
    fireEvent.click(screen.getByRole("button", { name: "Przywróć wygląd" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Anuluj" }));
    expect(screen.getByTestId("preferences-status")).toHaveTextContent("Motyw: Jasny. Gęstość: Zwarta.");
    fireEvent.click(screen.getByRole("button", { name: "Przywróć wygląd" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Przywróć" }));
    expect(screen.getByTestId("preferences-status")).toHaveTextContent("Motyw: Systemowy. Gęstość: Wygodna.");
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}")).toMatchObject({
      theme: "system",
      density: "comfortable",
    });
  });
});

describe("Projects real navigation (M1-05)", () => {
  it("create project links to the new project route", () => {
    render(<BrowserRouter><Projects /></BrowserRouter>);
    expect(screen.getByRole("link", { name: /Utwórz projekt/i })).toHaveAttribute(
      "href",
      "/projects/new",
    );
  });

  it("has no sample open-project links in the empty state", () => {
    render(<BrowserRouter><Projects /></BrowserRouter>);
    expect(screen.queryAllByRole("link", { name: /Open project/i })).toHaveLength(0);
    expect(screen.queryAllByTestId("open-project-link")).toHaveLength(0);
  });

  it("has no dummy import-a-design link", () => {
    render(<BrowserRouter><Projects /></BrowserRouter>);
    expect(screen.queryByRole("link", { name: /Import a design/i })).not.toBeInTheDocument();
  });
});

describe("New project form (M1-07)", () => {
  it("P2-B-10: starts in the name; an empty one is refused with a message at the field, which goes when a name is typed", () => {
    render(<BrowserRouter><NewProject /></BrowserRouter>);
    const input = screen.getByLabelText(/Nazwa projektu/i);
    expect(input).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "   " } });
    const button = screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i });
    button.focus();
    fireEvent.click(button);
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(/potrzebuje nazwy/);
    expect(screen.getByRole("alert")).toHaveTextContent(/potrzebuje nazwy/);
    fireEvent.change(input, { target: { value: "Projekt testowy" } });
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("cancel links back to projects", () => {
    render(<BrowserRouter><NewProject /></BrowserRouter>);
    expect(screen.getByRole("link", { name: "Anuluj" })).toHaveAttribute("href", "/projects");
  });
});

describe("Stage navigation keyboard (M1-05)", () => {
  it("renders five focusable stage links", () => {
    render(
      <MemoryRouter initialEntries={["/p/Forma/plan"]}>
        <StageNavigation projectId="Forma" />
      </MemoryRouter>,
    );
    const links = screen.getAllByRole("link", {
      name: /^(Plan|Explore|Design|Review|Deliver)$/,
    });
    expect(links).toHaveLength(5);
    links.forEach((link) => {
      expect(link).toHaveAttribute("href");
    });
    expect(screen.getByRole("link", { name: "Plan" })).toHaveAttribute("aria-current", "page");
  });

  it("active stage changes with the route", () => {
    render(
      <MemoryRouter initialEntries={["/p/Forma/deliver"]}>
        <StageNavigation projectId="Forma" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Deliver" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});