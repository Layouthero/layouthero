import { afterEach, describe, expect, it, vi } from "vitest";
import { focusWhatIsPressed } from "./pressFocus.ts";

describe("the pressed button takes the focus in Safari", () => {
  let stop = () => undefined as void;
  afterEach(() => {
    stop();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });
  const press = (vendor: string) => {
    vi.spyOn(window.navigator, "vendor", "get").mockReturnValue(vendor);
    document.body.innerHTML = '<button id="a"><span></span></button><button id="roving" tabindex="-1"></button><label><i></i><input type="checkbox" id="box"></label><p></p>';
    stop = focusWhatIsPressed();
    for (const element of document.querySelectorAll("span, #roving, i, p")) element.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    return ["a", "roving", "box"].map((id) => document.getElementById(id)!.getAttribute("tabindex"));
  };

  it("marks what is pressed, also through its label, and leaves an order of its own alone", () => {
    expect(press("Apple Computer, Inc.")).toEqual(["0", "-1", "0"]);
    expect(document.querySelector("p")!.hasAttribute("tabindex")).toBe(false);
  });

  it("does nothing in the other browsers", () => {
    expect(press("Google Inc.")).toEqual([null, "-1", null]);
    stop();
    expect(press("")).toEqual([null, "-1", null]);
  });
});
