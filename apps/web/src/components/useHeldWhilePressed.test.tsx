// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useHeldWhilePressed } from "./useHeldWhilePressed.ts";

const Line = ({ text, owner = "a" }: { text: string | null; owner?: string }) => <output>{useHeldWhilePressed(text, owner)}</output>;
const said = () => screen.getByRole("status").textContent;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("a message above what can be pressed", () => {
  it("shows at once when nothing is pressed", () => {
    const view = render(<Line text={null} />);
    view.rerender(<Line text="Not a number" />);
    expect(said()).toBe("Not a number");
  });

  it("neither comes nor goes until the pointer is released and its click given", () => {
    const view = render(<Line text={null} />);
    fireEvent.pointerDown(document.body);
    view.rerender(<Line text="Not a number" />);
    expect(said()).toBe("");
    fireEvent.pointerUp(document.body);
    expect(said()).toBe("");
    act(() => vi.runAllTimers());
    expect(said()).toBe("Not a number");
    fireEvent.pointerDown(document.body);
    view.rerender(<Line text={null} />);
    expect(said()).toBe("Not a number");
    fireEvent.pointerCancel(document.body);
    act(() => vi.runAllTimers());
    expect(said()).toBe("");
  });

  it("does not hold what was said about another layer", () => {
    const view = render(<Line text="Not a number" />);
    fireEvent.pointerDown(document.body);
    view.rerender(<Line text={null} owner="b" />);
    expect(said()).toBe("");
    fireEvent.pointerUp(document.body);
    act(() => vi.runAllTimers());
  });
});
