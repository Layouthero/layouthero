// The menu of a stage marks the section that is on the screen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { StageLayout } from "./StageLayout.tsx";

const SECTIONS = [["one", 0, 700], ["two", 700, 600], ["three", 1300, 500], ["four", 1800, 300]] as const;
const VIEW = 800;
const HEIGHT = 2100;

function measured() {
  render(
    <main id="main">
      <StageLayout name="review" title="Etap" nav={SECTIONS.map(([id]) => ({ targetId: id, label: id }))}>
        {SECTIONS.map(([id]) => (
          <section key={id}><h2 id={id}>{id}</h2></section>
        ))}
      </StageLayout>
    </main>,
  );
  const main = document.getElementById("main")!;
  let scrollTop = 0;
  Object.defineProperties(main, { clientHeight: { value: VIEW }, scrollHeight: { value: HEIGHT }, scrollTop: { get: () => scrollTop } });
  main.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  for (const [id, top] of SECTIONS) {
    document.getElementById(id)!.closest("section")!.getBoundingClientRect = () => ({ top: top - scrollTop }) as DOMRect;
  }
  return (to: number) => {
    scrollTop = to;
    act(() => {
      fireEvent.scroll(main);
      vi.runAllTimers();
    });
  };
}
const marked = () => screen.getAllByRole("button").filter((item) => item.getAttribute("aria-current") === "location").map((item) => item.textContent);

describe("the menu of a stage follows the screen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => setTimeout(() => run(0), 0));
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("marks the section that fills the screen, not the one whose last line is still above it", () => {
    const scroll = measured();
    expect(marked()).toEqual(["one"]);
    // 40 px of section two are left at the top; section three takes the rest.
    scroll(1260);
    expect(marked()).toEqual(["three"]);
    scroll(700);
    expect(marked()).toEqual(["two"]);
    scroll(0);
    expect(marked()).toEqual(["one"]);
  });

  it("marks the last section at the end of the page, although it never comes to the top", () => {
    const scroll = measured();
    scroll(HEIGHT - VIEW);
    expect(marked()).toEqual(["four"]);
  });

  it("keeps the chosen section marked while the page scrolls to it, and follows the hand again after that", () => {
    const scroll = measured();
    fireEvent.click(screen.getByRole("button", { name: "three" }));
    scroll(HEIGHT - VIEW);
    expect(marked()).toEqual(["three"]);
    fireEvent.wheel(document.getElementById("main")!);
    scroll(690);
    expect(marked()).toEqual(["two"]);
  });
});
