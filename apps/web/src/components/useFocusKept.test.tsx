import * as React from "react";
import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useFocusKept } from "./useFocusKept.ts";

function Panel({ first = true }: { first?: boolean }) {
  const root = React.useRef<HTMLDivElement>(null);
  useFocusKept(root);
  const [changed, setChanged] = React.useState(true);
  return (
    <aside aria-label="panel" tabIndex={-1}>
      <button type="button" role="tab">Design</button>
      <div ref={root}>
        {first ? <button type="button">Text</button> : null}
        <input aria-label="size" />
        {changed ? <button type="button" onClick={() => setChanged(false)}>Reset</button> : null}
        <button type="button">After</button>
      </div>
      <button type="button">Outside</button>
    </aside>
  );
}

const press = async (name: string) => {
  const button = screen.getByRole("button", { name });
  button.focus();
  await act(async () => void fireEvent.click(button));
};

describe("useFocusKept", () => {
  it("goes to the button before the one that took itself away, not to a field", async () => {
    render(<Panel />);
    await press("Reset");
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Text" }));
  });

  it("goes to the panel when no button stands before it", async () => {
    render(<Panel first={false} />);
    await press("Reset");
    expect(document.activeElement).toBe(screen.getByRole("complementary", { name: "panel" }));
  });

  it("leaves the focus where somebody else has put it, and a control left by hand alone", async () => {
    render(<Panel />);
    const reset = screen.getByRole("button", { name: "Reset" });
    reset.focus();
    screen.getByRole("button", { name: "Outside" }).focus();
    await act(async () => void fireEvent.click(reset));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Outside" }));
  });

  it("does nothing for a control that was left before it went away", async () => {
    render(<Panel />);
    const reset = screen.getByRole("button", { name: "Reset" });
    reset.focus();
    await act(async () => reset.blur());
    await act(async () => void fireEvent.click(reset));
    expect(document.activeElement).toBe(document.body);
  });
});
