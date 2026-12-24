import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useFileDropGuard } from "./useFileDropGuard.ts";

function Guarded() {
  useFileDropGuard();
  return (
    <>
      <p data-testid="text">text</p>
      <input data-testid="file" type="file" />
      <div data-testid="taker" onDrop={(event) => event.preventDefault()} />
    </>
  );
}

function letGo(target: Element, types: string[], type = "drop") {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = { types, dropEffect: "copy" };
  Object.assign(event, { dataTransfer });
  target.dispatchEvent(event);
  return { prevented: event.defaultPrevented, effect: dataTransfer.dropEffect };
}

describe("useFileDropGuard", () => {
  it("does not let the browser open a file that nothing takes", () => {
    const { getByTestId, unmount } = render(<Guarded />);
    expect(letGo(getByTestId("text"), ["Files"], "dragover")).toEqual({ prevented: true, effect: "none" });
    expect(letGo(getByTestId("text"), ["Files"])).toEqual({ prevented: true, effect: "none" });
    // What takes the file says how; a file field and dragged text work as before.
    expect(letGo(getByTestId("taker"), ["Files"])).toEqual({ prevented: true, effect: "copy" });
    expect(letGo(getByTestId("file"), ["Files"])).toEqual({ prevented: false, effect: "copy" });
    expect(letGo(getByTestId("text"), ["text/plain"])).toEqual({ prevented: false, effect: "copy" });
    unmount();
    expect(letGo(document.body, ["Files"])).toEqual({ prevented: false, effect: "copy" });
  });
});
