import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SaveDetails } from "./SaveDetails.tsx";

describe("the facts about the save", () => {
  const setup = () => {
    render(<><SaveDetails><span>Zapisana wersja: 7</span></SaveDetails><button type="button">Dalej</button></>);
    return screen.getByRole("button", { name: "Szczegóły zapisu" });
  };

  it("are asked for: hidden at first, shown by the button, and Escape gives the focus back", () => {
    const button = setup();
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Zapisana wersja: 7")).not.toBeVisible();
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("group", { name: "Szczegóły zapisu" })).toBeVisible();
    fireEvent.keyDown(screen.getByRole("group", { name: "Szczegóły zapisu" }), { key: "Escape" });
    expect(screen.getByText("Zapisana wersja: 7")).not.toBeVisible();
    expect(button).toHaveFocus();
  });

  it("go away with a click elsewhere and when the focus goes on, and stay when the window loses the focus", () => {
    const button = setup();
    fireEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(button).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button);
    fireEvent.blur(button, { relatedTarget: null });
    expect(button).toHaveAttribute("aria-expanded", "true");
    fireEvent.blur(button, { relatedTarget: screen.getByRole("button", { name: "Dalej" }) });
    expect(button).toHaveAttribute("aria-expanded", "false");
  });
});
