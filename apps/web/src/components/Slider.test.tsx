import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LiveEditContext } from "./liveEdit.ts";
import { Slider } from "./Slider.tsx";

function mount(value = 0) {
  const stored: number[] = [];
  const drawn: number[] = [];
  const showing = { now: false };
  const commit = vi.fn((next: number) => void (showing.now ? drawn : stored).push(next));
  const live = { show: (edit: () => void) => { showing.now = true; edit(); showing.now = false; }, end: vi.fn() };
  function Host() {
    const [current, setCurrent] = React.useState(value);
    return (
      <LiveEditContext.Provider value={live}>
        <Slider label="Kontrast" value={current} min={-1} max={1} step={0.05} onCommit={(next) => { commit(next); if (!showing.now) setCurrent(next); }} />
      </LiveEditContext.Provider>
    );
  }
  render(<Host />);
  return { stored, drawn, live, slider: screen.getByRole<HTMLInputElement>("slider", { name: "Kontrast" }) };
}
const move = (slider: HTMLElement, value: string) => fireEvent.input(slider, { target: { value } });

describe("Slider", () => {
  it("draws every move and stores one value when the thumb is let go", () => {
    const { stored, drawn, slider } = mount();
    move(slider, "0.25");
    move(slider, "0.5");
    expect([drawn, stored]).toEqual([[0.25, 0.5], []]);
    slider.dispatchEvent(new Event("change", { bubbles: true }));
    expect(stored).toEqual([0.5]);
    fireEvent.blur(slider);
    expect(stored).toEqual([0.5]);
    expect(slider.value).toBe("0.5");
  });

  it("a held key is one step", () => {
    const { stored, slider } = mount();
    for (const value of ["0.05", "0.1", "0.15"]) {
      fireEvent.keyDown(slider, { key: "ArrowRight" });
      move(slider, value);
      slider.dispatchEvent(new Event("change", { bubbles: true }));
    }
    expect(stored).toEqual([]);
    fireEvent.keyUp(slider, { key: "ArrowRight" });
    expect(stored).toEqual([0.15]);
  });

  it("Escape takes the value back, and a value outside the slider is not touched", () => {
    const { stored, live, slider } = mount(4);
    expect(slider.value).toBe("1");
    fireEvent.focus(slider);
    fireEvent.blur(slider);
    move(slider, "-0.5");
    fireEvent.keyDown(slider, { key: "Escape" });
    fireEvent.blur(slider);
    expect(stored).toEqual([]);
    expect(live.end).toHaveBeenCalled();
  });

  it("Escape under a held thumb ends the drag: what the hand does until it lets go is not stored", () => {
    const { stored, drawn, slider } = mount();
    fireEvent.pointerDown(slider);
    move(slider, "0.5");
    fireEvent.keyDown(slider, { key: "Escape" });
    move(slider, "0.7");
    expect(slider.value).toBe("0");
    expect(drawn).toEqual([0.5]);
    slider.dispatchEvent(new Event("change", { bubbles: true }));
    fireEvent.pointerUp(slider);
    expect(stored).toEqual([]);
    // The next drag is a drag again.
    fireEvent.pointerDown(slider);
    move(slider, "0.25");
    slider.dispatchEvent(new Event("change", { bubbles: true }));
    expect(stored).toEqual([0.25]);
  });
});
