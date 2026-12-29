// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu } from "./Menu.tsx";

afterEach(cleanup);
afterEach(() => vi.restoreAllMocks());

const at = (x: number, y: number): DOMRect => ({ x, y, left: x, top: y, right: x + 32, bottom: y + 32, width: 32, height: 32, toJSON: () => ({}) });

function open() {
  let box = at(70, 460);
  render(<Menu label="Shapes" triggerContent="S" overWindow="above" items={[{ id: "rect", label: "Rectangle", onSelect: () => undefined }]} />);
  const trigger = screen.getByRole("button", { name: "Shapes" });
  vi.spyOn(trigger, "getBoundingClientRect").mockImplementation(() => box);
  fireEvent.click(trigger);
  return { move: (x: number, y: number) => { box = at(x, y); } };
}

describe("a menu that stands over the window", () => {
  it("stays open at a scroll event that moved nothing, such as one of a scroll before the press", () => {
    open();
    fireEvent.scroll(document.body);
    expect(screen.queryByRole("menu")).not.toBeNull();
  });

  it("closes when its button is scrolled away from under it", () => {
    const view = open();
    view.move(70, 377);
    fireEvent.scroll(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
