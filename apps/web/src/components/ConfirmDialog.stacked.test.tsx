// @vitest-environment jsdom
// A dialog opened from a dialog: Escape closes the one in front only, and the focus goes back into the one behind.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

afterEach(cleanup);

function Two() {
  const [behind, setBehind] = React.useState(true);
  const [front, setFront] = React.useState(false);
  return (
    <>
      <ConfirmDialog open={behind} onClose={() => setBehind(false)} title="Behind" actions={<button type="button" onClick={() => setFront(true)}>Open</button>}>
        behind
      </ConfirmDialog>
      <ConfirmDialog open={front} onClose={() => setFront(false)} title="Front" actions={<button type="button">Inside</button>}>
        front
      </ConfirmDialog>
    </>
  );
}

describe("two dialogs", () => {
  it("Escape closes the one in front and leaves the one behind", async () => {
    render(<Two />);
    const open = screen.getByRole("button", { name: "Open" });
    open.focus();
    fireEvent.click(open);
    await waitFor(() => expect(screen.getByRole("button", { name: "Inside" })).toHaveFocus());
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Front" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Behind" })).toBeInTheDocument();
    expect(open).toHaveFocus();
    fireEvent.keyDown(open, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Behind" })).toBeNull();
  });
});
