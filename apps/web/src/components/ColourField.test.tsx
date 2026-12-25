import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Rgba } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { ColourField, ColourSourceContext } from "./ColourField.tsx";
import { LiveEditContext } from "./liveEdit.ts";

const BLUE: Rgba = { r: 20, g: 40, b: 200, a: 128 };
const project = documentOf("Colours", [[layer("rect", "A", [0, 0, 1, 1], { rgb: [200, 0, 0] })]]);

function setup(first: Rgba | null = BLUE) {
  const onChange = vi.fn<(colour: Rgba) => void>();
  const shown: Rgba[] = [];
  let only = false;
  const end = vi.fn();
  const live = {
    show: (edit: () => void) => {
      only = true;
      edit();
      only = false;
    },
    end,
  };
  const Host = () => {
    const [value, setValue] = React.useState(first);
    return (
      <LiveEditContext.Provider value={live}>
        <ColourSourceContext.Provider value={project}>
          <label htmlFor="fill">Fill</label>
          <ColourField
            id="fill"
            name="Fill"
            alphaLabel="Opacity"
            value={value}
            onChange={(next) => {
              if (only) return void shown.push(next);
              onChange(next);
              setValue(next);
            }}
          />
          <button type="button">Elsewhere</button>
        </ColourSourceContext.Provider>
      </LiveEditContext.Provider>
    );
  };
  render(<Host />);
  return { onChange, shown, end, code: screen.getByLabelText<HTMLInputElement>("Fill"), user: userEvent.setup() };
}
const swatch = () => screen.getByRole("button", { name: /^Fill: / });
const area = () => screen.getByRole("slider", { name: /Nasycenie|Saturation/ });

describe("the colour field", () => {
  it("takes a typed code once, keeps the opacity, and says what a wrong one should look like", async () => {
    const { code, onChange, user } = setup();
    expect(code.value).toBe("#1428C8");
    await user.clear(code);
    await user.type(code, "c80000{Enter}");
    expect(onChange.mock.calls).toEqual([[{ r: 200, g: 0, b: 0, a: 128 }]]);
    await user.clear(code);
    await user.type(code, "red{Enter}");
    expect(screen.getByRole("alert").textContent).toContain("#1428C8");
    expect(code).toHaveAttribute("aria-invalid", "true");
    await user.keyboard("{Escape}");
    expect(code.value).toBe("#C80000");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("a drag in the picker is shown as it goes and is one edit when it is let go", async () => {
    const { onChange, shown, user } = setup();
    await user.click(swatch());
    const dialog = screen.getByRole("dialog");
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    vi.spyOn(area(), "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    fireEvent.pointerDown(area(), { button: 0, buttons: 1, clientX: 50, clientY: 0 });
    fireEvent.pointerMove(area(), { buttons: 1, clientX: 80, clientY: 10 });
    fireEvent.pointerMove(area(), { buttons: 1, clientX: 100, clientY: 0 });
    expect(onChange).not.toHaveBeenCalled();
    expect(shown).toHaveLength(3);
    fireEvent.pointerUp(area(), { button: 0, clientX: 100, clientY: 0 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0]).toMatchObject({ r: 0, b: 255, a: 128 });
  });

  it("works with the keyboard alone: arrows held are one edit, Tab stays in, Escape gives the focus back", async () => {
    const { onChange, shown, user } = setup({ r: 128, g: 128, b: 128, a: 255 });
    await user.click(swatch());
    fireEvent.keyDown(area(), { key: "ArrowUp" });
    fireEvent.keyDown(area(), { key: "ArrowUp", repeat: true });
    fireEvent.keyDown(area(), { key: "ArrowUp", shiftKey: true });
    expect(shown.length).toBe(3);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyUp(area(), { key: "ArrowUp" });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0].r).toBeGreaterThan(150);

    await user.tab({ shift: true });
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(swatch()).toHaveFocus();
  });

  it("keeps the hue of a colour that is turned grey, and offers the colours of the project", async () => {
    const { onChange, user } = setup({ r: 0, g: 0, b: 200, a: 255 });
    await user.click(swatch());
    fireEvent.keyDown(area(), { key: "ArrowLeft", shiftKey: true });
    for (let i = 0; i < 12; i += 1) fireEvent.keyDown(area(), { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyUp(area(), { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith({ r: 200, g: 200, b: 200, a: 255 });
    expect(screen.getByRole("slider", { name: /Odcień|Hue/ })).toHaveAttribute("aria-valuetext", "240°");

    await user.click(screen.getByRole("button", { name: "#C80000" }));
    expect(onChange).toHaveBeenLastCalledWith({ r: 200, g: 0, b: 0, a: 255 });
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Escape in the middle of a drag gives the old picture back", async () => {
    const { onChange, end, user } = setup();
    await user.click(swatch());
    fireEvent.keyDown(area(), { key: "ArrowUp" });
    fireEvent.keyDown(area(), { key: "Escape" });
    expect(end).toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows that there is no single colour, and gives one", async () => {
    const { code, onChange, user } = setup(null);
    expect(code.value).toBe("");
    await user.type(code, "#123456{Enter}");
    expect(onChange).toHaveBeenCalledWith({ r: 18, g: 52, b: 86, a: 255 });
  });

  it("takes rgb, hsl and oklch written in the code field, and says when a color lies outside sRGB", async () => {
    const { code, onChange, user } = setup();
    const type = async (text: string) => {
      await user.clear(code);
      await user.type(code, `${text}{Enter}`);
    };
    await type("hsl(0, 100%, 50%)");
    expect(onChange).toHaveBeenLastCalledWith({ r: 255, g: 0, b: 0, a: 128 });
    await type("oklch(1 0 0 / 0.5)");
    expect(onChange).toHaveBeenLastCalledWith({ r: 255, g: 255, b: 255, a: 128 });
    expect(screen.queryByRole("status")).toBeNull();
    await type("oklch(0.7 0.35 150)");
    const taken = onChange.mock.lastCall![0];
    expect(screen.getByRole("status").textContent).toContain(code.value);
    expect(taken.g).toBeGreaterThan(150);
    await type("oklch(2 0 0)");
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(onChange.mock.lastCall![0]).toEqual(taken);
  });

  it("shows and takes the value in the chosen form, keeps the form, and typing back what is shown changes nothing", async () => {
    localStorage.removeItem("layouthero:colour-format-v1");
    const first = setup();
    await first.user.click(swatch());
    const format = () => screen.getByRole<HTMLSelectElement>("combobox", { name: /Color format|Format koloru/ });
    const value = () => screen.getByRole<HTMLInputElement>("textbox", { name: /Fill: (value in|wartość w)/ });
    expect(value().value).toBe("#1428C8");
    await first.user.selectOptions(format(), "rgb");
    expect(value().value).toBe("20, 40, 200");
    await first.user.selectOptions(format(), "oklch");
    const shown = value().value;
    expect(shown.split(" ")).toHaveLength(3);
    await first.user.clear(value());
    await first.user.type(value(), `${shown}{Enter}`);
    expect(first.onChange).not.toHaveBeenCalled();
    await first.user.clear(value());
    await first.user.type(value(), "1 0 0{Enter}");
    expect(first.onChange.mock.calls).toEqual([[{ r: 255, g: 255, b: 255, a: 128 }]]);
    expect(value().value).toBe("1 0 0");
    expect(localStorage.getItem("layouthero:colour-format-v1")).toBe("oklch");
    await first.user.clear(value());
    await first.user.type(value(), "1 9 0{Enter}");
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(first.onChange).toHaveBeenCalledTimes(1);
  });
});
