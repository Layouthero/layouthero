import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Notice } from "./Notice.tsx";

describe("Notice with an action", () => {
  it("shows the button and runs the action, then closes", () => {
    const onAction = vi.fn();
    const onClose = vi.fn();
    render(<Notice level="info" onClose={onClose} action={{ label: "Show", onAction }}>2 links lead nowhere now.</Notice>);
    expect(screen.getByTestId("editor-notice")).toHaveTextContent("2 links lead nowhere now.");
    fireEvent.click(screen.getByTestId("editor-notice-action"));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows no button without an action", () => {
    render(<Notice level="info">Deleted 1 layers.</Notice>);
    expect(screen.queryByTestId("editor-notice-action")).toBeNull();
  });
});
