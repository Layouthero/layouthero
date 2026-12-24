import { describe, expect, it, vi } from "vitest";
import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { NumberField, type NumberFieldProps } from "./NumberField.tsx";
import { Drawer } from "./Drawer.tsx";

type Props = Partial<NumberFieldProps>;

function setup(props: Props = {}, initial: number | null = 10) {
  const commits: number[] = [];
  const deltas: number[] = [];
  const previews: Array<number | null> = [];
  const invalids: string[] = [];
  let reverts = 0;
  function Harness() {
    const [value, setValue] = React.useState<number | null>(initial);
    return (
      <NumberField
        id="f"
        label="Szerokość"
        value={value}
        mixedPlaceholder="Różne"
        onCommit={(next) => {
          commits.push(next);
          setValue(next);
        }}
        onDelta={(delta) => {
          deltas.push(delta);
        }}
        onPreview={(next) => previews.push(next)}
        onInvalid={(reason) => invalids.push(reason)}
        onRevert={() => {
          reverts += 1;
        }}
        {...props}
      />
    );
  }
  render(<Harness />);
  const input = screen.getByLabelText("Szerokość") as HTMLInputElement;
  const label = document.querySelector("label.lh-number-label") as HTMLLabelElement;
  return { input, label, commits, deltas, previews, invalids, reverts: () => reverts };
}

function pointer(type: "pointerDown" | "pointerMove" | "pointerUp", el: Element, clientX: number, init: object = {}) {
  const event = createEvent[type](el, { pointerId: 1, button: 0, ...init });
  Object.defineProperty(event, "clientX", { value: clientX });
  Object.defineProperty(event, "pointerId", { value: 1 });
  fireEvent(el, event);
}

describe("NumberField draft, Enter, blur, Escape", () => {
  it("keeps a draft while typing and commits once on Enter", () => {
    const { input, commits } = setup();
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.change(input, { target: { value: "12" } });
    expect(commits).toEqual([]);
    expect(input).toHaveValue("12");
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);
    expect(commits).toEqual([12]);
  });

  it("commits once on blur", () => {
    const { input, commits } = setup();
    fireEvent.change(input, { target: { value: "42" } });
    fireEvent.blur(input);
    expect(commits).toEqual([42]);
  });

  it("P2-B-02: counts a sum once it is committed, keeps the letters while typing, and refuses what is not a sum", () => {
    const { input, commits, invalids } = setup();
    fireEvent.change(input, { target: { value: "10*4+2" } });
    expect(input).toHaveValue("10*4+2");
    expect(commits).toEqual([]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(commits).toEqual([42]);
    expect(input).toHaveValue("42");
    fireEvent.change(input, { target: { value: "1,5*2" } });
    fireEvent.blur(input);
    expect(commits).toEqual([42, 3]);
    fireEvent.change(input, { target: { value: "alert(1)" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(commits).toEqual([42, 3]);
    expect(invalids).toEqual(["invalid"]);
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("does not commit an unchanged value", () => {
    const { input, commits } = setup();
    fireEvent.change(input, { target: { value: "10" } });
    fireEvent.blur(input);
    expect(commits).toEqual([]);
  });

  it("Escape restores the previous value without committing", () => {
    const { input, commits, reverts } = setup();
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("10");
    expect(reverts()).toBe(1);
    fireEvent.blur(input);
    expect(commits).toEqual([]);
  });

  it("Escape in a clean field reaches the drawer; a dirty one does not", () => {
    const closed: string[] = [];
    render(
      <Drawer isOpen onClose={() => closed.push("x")} title="Inspector">
        <NumberField id="d" label="Odstęp" value={5} onCommit={() => true} />
      </Drawer>,
    );
    const input = screen.getByLabelText("Odstęp");
    fireEvent.change(input, { target: { value: "7" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(closed).toHaveLength(0);
    expect(input).toHaveValue("5");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(closed).toHaveLength(1);
  });
});

describe("NumberField arrow keys", () => {
  it("ArrowUp/Down step by 1 and commit once on keyup", () => {
    const { input, commits } = setup();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(commits).toEqual([]);
    expect(input).toHaveValue("11");
    fireEvent.keyUp(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyUp(input, { key: "ArrowDown" });
    expect(commits).toEqual([11, 10]);
  });

  it("Shift steps by 10 and Alt by 0.1", () => {
    const { input, commits } = setup();
    fireEvent.keyDown(input, { key: "ArrowUp", shiftKey: true });
    fireEvent.keyUp(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "ArrowUp", altKey: true });
    fireEvent.keyUp(input, { key: "ArrowUp" });
    expect(commits).toEqual([20, 20.1]);
  });

  it("Alt is ignored when fractions are not allowed", () => {
    const { input, commits } = setup({ fractions: false });
    fireEvent.keyDown(input, { key: "ArrowUp", altKey: true });
    fireEvent.keyUp(input, { key: "ArrowUp" });
    expect(commits).toEqual([11]);
  });

  it("coalesces key-repeat while held into one commit", () => {
    const { input, commits } = setup();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "ArrowUp", repeat: true });
    fireEvent.keyDown(input, { key: "ArrowUp", repeat: true });
    expect(input).toHaveValue("13");
    expect(commits).toEqual([]);
    fireEvent.keyUp(input, { key: "ArrowUp" });
    expect(commits).toEqual([13]);
  });

  it("Escape while held cancels", () => {
    const { input, commits } = setup();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.keyUp(input, { key: "ArrowUp" });
    expect(commits).toEqual([]);
    expect(input).toHaveValue("10");
  });

  it("clamps to min/max", () => {
    const { input, commits } = setup({ min: 9, max: 12 });
    fireEvent.keyDown(input, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyUp(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowUp", shiftKey: true });
    fireEvent.keyUp(input, { key: "ArrowUp" });
    expect(commits).toEqual([9, 12]);
  });

  it("steps from the typed draft", () => {
    const { input, commits } = setup();
    fireEvent.change(input, { target: { value: "20" } });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyUp(input, { key: "ArrowUp" });
    expect(commits).toEqual([21]);
  });
});

describe("NumberField validation", () => {
  it("rejects text, ambiguous and out-of-range input without committing", () => {
    const { input, commits, invalids } = setup({ min: 0, max: 100 });
    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(input, { target: { value: "12.5" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "500" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(commits).toEqual([]);
    expect(invalids).toEqual(["invalid", "ambiguous", "range"]);
  });

  it("integer fields reject fractions", () => {
    const { input, commits, invalids } = setup({ integer: true });
    fireEvent.change(input, { target: { value: "2,5" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(commits).toEqual([]);
    expect(invalids).toEqual(["invalid"]);
  });

  it("stays invalid when the parent rejects the value", () => {
    render(<NumberField id="r" label="W" value={3} onCommit={() => false} />);
    const input = screen.getByLabelText("W");
    fireEvent.change(input, { target: { value: "4" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveValue("4");
  });
});

describe("NumberField scrub", () => {
  it("previews live without committing, then commits once on pointerup", () => {
    const { input, label, commits, previews } = setup();
    pointer("pointerDown", label, 100);
    pointer("pointerMove", label, 110);
    expect(input).toHaveValue("15");
    pointer("pointerMove", label, 120);
    expect(input).toHaveValue("20");
    expect(commits).toEqual([]);
    expect(previews).toEqual([15, 20]);
    pointer("pointerUp", label, 120);
    expect(commits).toEqual([20]);
    expect(previews.at(-1)).toBeNull();
  });

  it("Escape during the scrub cancels, restores and commits nothing", () => {
    const closed: string[] = [];
    const commits: number[] = [];
    render(
      <Drawer isOpen onClose={() => closed.push("x")} title="Inspector">
        <NumberField id="s" label="Szerokość" value={10} onCommit={(v) => void commits.push(v)} />
      </Drawer>,
    );
    const label = document.querySelector("label.lh-number-label")!;
    const input = screen.getByLabelText("Szerokość");
    pointer("pointerDown", label, 0);
    pointer("pointerMove", label, 20);
    expect(input).toHaveValue("20");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(input).toHaveValue("10");
    pointer("pointerUp", label, 20);
    expect(commits).toEqual([]);
    expect(closed).toHaveLength(0);
  });

  it("clamps to min/max while scrubbing", () => {
    const { input, label, commits } = setup({ min: 0, max: 12 });
    pointer("pointerDown", label, 0);
    pointer("pointerMove", label, 100);
    expect(input).toHaveValue("12");
    pointer("pointerMove", label, -400);
    expect(input).toHaveValue("0");
    pointer("pointerUp", label, -400);
    expect(commits).toEqual([0]);
  });

  it("a click on the label without movement commits nothing", () => {
    const { label, commits } = setup();
    pointer("pointerDown", label, 5);
    pointer("pointerUp", label, 5);
    expect(commits).toEqual([]);
  });
});

describe("NumberField mixed, read-only and accessibility", () => {
  it("shows the mixed placeholder, does not overwrite on blur and steps by a relative delta", () => {
    const { input, commits, deltas } = setup({}, null);
    expect(input).toHaveValue("");
    expect(input).toHaveAttribute("placeholder", "Różne");
    fireEvent.blur(input);
    expect(commits).toEqual([]);
    fireEvent.keyDown(input, { key: "ArrowUp", shiftKey: true });
    fireEvent.keyUp(input, { key: "ArrowUp" });
    expect(deltas).toEqual([10]);
    expect(commits).toEqual([]);
  });

  it("read-only shows the value, blocks edits and exposes the reason", () => {
    const onCommit = vi.fn();
    render(
      <NumberField id="ro" label="Szerokość" value={7} readOnly description="Wartość dziedziczona z rodzica" onCommit={onCommit} />,
    );
    const input = screen.getByLabelText("Szerokość");
    expect(input).toHaveValue("7");
    expect(input).toHaveAttribute("aria-readonly", "true");
    expect(input).toHaveAccessibleDescription("Wartość dziedziczona z rodzica");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyUp(input, { key: "ArrowUp" });
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("has spinbutton semantics with a linked label", () => {
    render(<NumberField id="a" label="Wysokość" value={4} min={1} max={9} onCommit={() => true} />);
    const input = screen.getByRole("spinbutton", { name: "Wysokość" });
    expect(input).toHaveAttribute("inputmode", "decimal");
    expect(input).toHaveAttribute("aria-valuemin", "1");
    expect(input).toHaveAttribute("aria-valuemax", "9");
    expect(input).toHaveAttribute("aria-valuenow", "4");
  });
});
