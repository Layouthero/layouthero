import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { OnboardingHints, resetOnboardingHints, type TutorialPanelProps } from "./OnboardingHints";

describe("OnboardingHints (M5-01)", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    localStorage.removeItem("layouthero:onboarding-dismissed-v1");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem("layouthero:onboarding-dismissed-v1");
  });

  it("leaves out the welcome for a person with several projects, until they ask for it in the help", () => {
    render(<OnboardingHints platform="Linux" newcomer={false} onDismiss={vi.fn()} />);
    expect(screen.queryByText(/Witaj w LayoutHero/i)).toBeNull();
    act(() => resetOnboardingHints());
    expect(screen.getByText(/Witaj w LayoutHero/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Nie pokazuj ponownie" }));
    expect(screen.queryByText(/Witaj w LayoutHero/i)).toBeNull();
  });

  it("shows three onboarding hints when not dismissed", () => {
    render(<OnboardingHints platform="Linux" onDismiss={vi.fn()} />);
    expect(screen.getByText(/Witaj w LayoutHero/i)).toBeInTheDocument();
    expect(screen.getByText(/Skróty klawiszowe/i)).toBeInTheDocument();
    expect(screen.getByText(/Motyw i gęstość/i)).toBeInTheDocument();
    // The hint names the place; the address of the route is not a text for a person.
    expect(screen.getByText(/w nagłówku otwartego projektu lub w ustawieniach/i)).toBeInTheDocument();
    expect(screen.queryByText(/\/settings\//)).toBeNull();
  });

  it("dismisses all hints and stores in localStorage", () => {
    render(<OnboardingHints platform="Linux" onDismiss={vi.fn()} />);
    expect(screen.getByText(/Witaj w LayoutHero/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Nie pokazuj ponownie/i }));
    expect(localStorage.getItem("layouthero:onboarding-dismissed-v1")).toBe("1");
  });

  it("renders nothing when already dismissed and reappears after reset", () => {
    localStorage.setItem("layouthero:onboarding-dismissed-v1", "1");
    render(<OnboardingHints platform="Linux" onDismiss={vi.fn()} />);
    expect(screen.queryByText(/Witaj w LayoutHero/i)).toBeNull();

    act(() => {
      resetOnboardingHints();
    });
    expect(localStorage.getItem("layouthero:onboarding-dismissed-v1")).toBeNull();
    expect(screen.getByText(/Witaj w LayoutHero/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Przywróć podpowiedzi/i })).not.toBeInTheDocument();
  });

  it("writes the shortcuts as a Mac does", () => {
    render(<OnboardingHints platform="MacIntel" onDismiss={vi.fn()} />);
    expect(screen.getByText(/⌘K/)).toBeInTheDocument();
    expect(screen.getByText(/⌘Z/)).toBeInTheDocument();
  });

  it("does not crash or show hints when localStorage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage full");
    });
    render(<OnboardingHints platform="Linux" onDismiss={vi.fn()} />);
    expect(screen.getByText(/Witaj w LayoutHero/i)).toBeInTheDocument();
    expect(() => fireEvent.click(screen.getByRole("button", { name: /Nie pokazuj ponownie/i }))).not.toThrow();
    vi.restoreAllMocks();
  });

  it("renders optional tutorial steps with one way on and one way out", () => {
    const tutorial: TutorialPanelProps = {
      step: 0,
      totalSteps: 3,
      title: "Etapy projektu",
      body: "Opis pierwszego kroku.",
      onNext: vi.fn(),
      onSkip: vi.fn(),
    };
    render(<OnboardingHints platform="Linux" onDismiss={vi.fn()} tutorial={tutorial} />);
    expect(screen.getByRole("region", { name: "Samouczek projektu" })).toBeInTheDocument();
    expect(screen.getByText("Krok 1 z 3")).toBeInTheDocument();
    expect(screen.getByText("Etapy projektu")).toBeInTheDocument();
    expect(screen.queryByText(/Witaj w LayoutHero/i)).not.toBeInTheDocument();

    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Dalej", "Pomiń samouczek"]);
    fireEvent.click(screen.getByRole("button", { name: "Dalej" }));
    fireEvent.click(screen.getByRole("button", { name: "Pomiń samouczek" }));
    expect(tutorial.onNext).toHaveBeenCalledTimes(1);
    expect(tutorial.onSkip).toHaveBeenCalledTimes(1);
  });

  it("shows finish on the last tutorial step alone", () => {
    const tutorial: TutorialPanelProps = {
      step: 2,
      totalSteps: 3,
      title: "Zapis i pomoc",
      body: "Opis ostatniego kroku.",
      onNext: vi.fn(),
      onSkip: vi.fn(),
    };
    render(<OnboardingHints platform="Linux" onDismiss={vi.fn()} tutorial={tutorial} />);
    expect(screen.getByText("Krok 3 z 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zakończ" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dalej" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Zakończ" }));
    expect(tutorial.onNext).toHaveBeenCalledTimes(1);
  });
});
