import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Drawer } from "./Drawer";
import { ConfirmDialog } from "./ConfirmDialog";

describe("Drawer header offset", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
    document.documentElement.style.removeProperty("--lh-header-height");
  });

  it("publishes where the header ends while open and clears it on close", () => {
    const header = document.createElement("header");
    header.className = "lh-header";
    header.getBoundingClientRect = () => ({ bottom: 123.2 }) as DOMRect;
    document.body.appendChild(header);

    const view = render(
      <Drawer isOpen onClose={() => undefined} title="Inspector">
        <p>content</p>
      </Drawer>,
    );
    expect(document.documentElement.style.getPropertyValue("--lh-header-height")).toBe("124px");
    view.rerender(
      <Drawer isOpen={false} onClose={() => undefined} title="Inspector">
        <p>content</p>
      </Drawer>,
    );
    expect(document.documentElement.style.getPropertyValue("--lh-header-height")).toBe("");
  });

  it("keeps focus where it is when the parent re-renders with a new onClose", async () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const view = render(
      <Drawer isOpen onClose={() => undefined} title="Assets">
        <input aria-label="search" />
      </Drawer>,
    );
    const input = view.getByLabelText("search");
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    expect(document.activeElement).toBe(input);
    view.rerender(
      <Drawer isOpen onClose={() => undefined} title="Assets">
        <input aria-label="search" />
      </Drawer>,
    );
    // Before the fix the effect re-ran: focus jumped to the trigger until the next frame.
    expect(document.activeElement).toBe(input);
  });

  it("calls the latest onClose on Escape", () => {
    const calls: string[] = [];
    const view = render(
      <Drawer isOpen onClose={() => calls.push("old")} title="Assets"><p>x</p></Drawer>,
    );
    view.rerender(<Drawer isOpen onClose={() => calls.push("new")} title="Assets"><p>x</p></Drawer>);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(calls).toEqual(["new"]);
  });

  it("leaves Escape to a dialog that was opened inside it", () => {
    const calls: string[] = [];
    const panel = (asks: boolean) => (
      <Drawer isOpen onClose={() => calls.push("panel")} title="Inspector">
        <ConfirmDialog open={asks} onClose={() => calls.push("dialog")} title="Delete?" actions={null}><p>x</p></ConfirmDialog>
      </Drawer>
    );
    const view = render(panel(false));
    // The panel listens first, as it does in the app: the question opens later.
    view.rerender(panel(true));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(calls).toEqual(["dialog"]);
    // It stands beside the panel, not inside: a panel that slides in would hold the window in its own box.
    expect(document.querySelector(".lh-drawer .lh-modal-overlay")).toBeNull();
    expect(document.querySelector(".lh-modal-overlay")).not.toBeNull();
  });
});
