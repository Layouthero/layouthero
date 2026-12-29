// A window that opens again shows its new drafts in its first frame: an effect that resets them comes after it.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import * as React from "react";
import { BatchRenameDialog } from "./BatchRenameDialog.tsx";
import { ReplaceColorDialog } from "./ReplaceColorDialog.tsx";
import { MoveToPageDialog } from "../editor/PageDialogs.tsx";
import { pageActionDocument } from "./pageActions.fixture.ts";

afterEach(cleanup);

/** Draws the window closed, open, changed, closed and open again; `seen` reads each frame of the last opening as it is committed. */
function reopened(window: (open: boolean) => React.ReactElement, change: () => void, seen: () => string): string[] {
  const frames: string[] = [];
  let watching = false;
  const drawn = (open: boolean) => <React.Profiler id="window" onRender={() => { if (watching) frames.push(seen()); }}>{window(open)}</React.Profiler>;
  const view = render(drawn(true));
  change();
  view.rerender(drawn(false));
  watching = true;
  view.rerender(drawn(true));
  return frames;
}

const value = (label: string) => (screen.getByLabelText(label, { selector: "input, select" }) as HTMLInputElement).value;
const choose = (label: string, to: string) => fireEvent.change(screen.getByLabelText(label, { selector: "input, select" }), { target: { value: to } });
const nothing = () => {};

describe("a window of 0.4.11 that opens again", () => {
  const document = pageActionDocument();
  document.manifest.pages[0]!.nodes[0]!.paint = { kind: "solid", r: 200, g: 30, b: 40, a: 255 };
  const apply = () => ({ ok: false as const, error: { code: "VALIDATION" as const, message: "" } });

  it("rename starts at its scope again", () => {
    const frames = reopened(
      (open) => <BatchRenameDialog open={open} document={document} pageId="p-a" selection={["next"]} onCommand={apply} onClose={nothing} />,
      () => choose("Zakres", "file"),
      () => value("Zakres"),
    );
    expect(frames[0]).toBe("selection");
  });

  it("replace color has no new color yet", () => {
    const frames = reopened(
      (open) => <ReplaceColorDialog open={open} document={document} onCommand={apply} onClose={nothing} />,
      () => {
        const field = screen.getByLabelText("Nowy kolor", { selector: "input" });
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: "#00ff00" } });
        fireEvent.blur(field);
      },
      () => value("Nowy kolor"),
    );
    expect(frames[0]?.toLowerCase()).not.toContain("00ff00");
  });

  it("move to page starts at the first other page", () => {
    const ids = ["next"];
    const frames = reopened(
      (open) => <MoveToPageDialog open={open ? ids : null} document={document} pageId="p-a" sceneNodes={null} onCommand={apply} onClose={nothing} onDone={nothing} />,
      () => choose("Strona", "p-c"),
      () => value("Strona"),
    );
    expect(frames[0]).toBe("p-b");
  });
});
