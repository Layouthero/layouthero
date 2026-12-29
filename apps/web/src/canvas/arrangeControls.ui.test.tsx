import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ArrangeControls } from "./ArrangeControls.tsx";

afterEach(cleanup);

describe("M6-10.04 arrange status", () => {
  it("drops a refusal once the document changes, e.g. after a shortcut succeeded", () => {
    const view = (revision: number) => (
      <ArrangeControls count={3} revision={revision} onArrange={() => ({ ok: false, message: "refused" })} />
    );
    const { container, rerender } = render(view(1));
    fireEvent.click(container.querySelector('[data-arrange-action="distribute-horizontal"]')!);
    expect(screen.getByRole("alert").textContent).toBe("refused");
    rerender(view(2));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  const buttons = (view: React.ReactElement) => {
    const { container, unmount } = render(view);
    const found = [...container.querySelectorAll<HTMLButtonElement>("[data-arrange-action]")].map((button) => [button.dataset.arrangeAction, button.disabled, button.title] as const);
    unmount();
    return found;
  };
  const refuse = () => ({ ok: false, message: "refused" });

  it("offers one layer no distances, and no row of dead buttons where its frame places it", () => {
    const one = buttons(<ArrangeControls count={1} revision={1} onArrange={refuse} />);
    expect(one.map(([id]) => id)).toEqual(["align-left", "align-hcenter", "align-right", "align-top", "align-vcenter", "align-bottom"]);
    expect(one.every(([, disabled]) => !disabled)).toBe(true);
    const { container } = render(<ArrangeControls count={1} revision={1} onArrange={refuse} blocked="Placed by the frame." />);
    expect(container).toBeEmptyDOMElement();
  });

  it("still turns several layers that their frame places", () => {
    const placed = <ArrangeControls count={3} revision={1} onArrange={refuse} blocked="Placed by the frame." />;
    expect(buttons(placed).map(([id, disabled]) => [id, disabled])).toEqual([["rotate-ccw", false], ["rotate-cw", false]]);
  });

  it("offers two layers no distances yet, with the reason, and three all of them", () => {
    const off = (count: number) => buttons(<ArrangeControls count={count} revision={1} onArrange={refuse} />).filter(([, disabled]) => disabled);
    expect(off(2).map(([id]) => id)).toEqual(["distribute-horizontal", "distribute-vertical"]);
    expect(off(2).every(([, , title]) => title.endsWith("zaznacz co najmniej trzy warstwy."))).toBe(true);
    expect(off(3)).toEqual([]);
  });

  it("does not put thousands of layers into the list to align to", () => {
    const layers = Array.from({ length: 1_000 }, (_, i) => ({ id: `n${i}`, name: `Box ${i}` }));
    const { container } = render(<ArrangeControls count={1_000} revision={1} onArrange={refuse} tools={{ alignTo: "n999", layers, onAlignTo: () => {}, line: null }} />);
    expect(container.querySelectorAll("option").length).toBeLessThan(200);
    expect(container.querySelector('option[value="n999"]')).not.toBeNull();
  });

  it("turns several layers by the same number, or a quarter", () => {
    const done: unknown[] = [];
    render(<ArrangeControls count={2} revision={1} onArrange={(action) => (done.push(action), { ok: true, message: "ok" })} />);
    const field = screen.getByLabelText("Obróć o (°)");
    fireEvent.change(field, { target: { value: "15" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Obróć o 90° w prawo" }));
    expect(done).toEqual([{ kind: "rotate", degrees: 15 }, { kind: "rotate", degrees: 90 }]);
    expect(screen.getByRole("status").textContent).toBe("ok");
  });
});
