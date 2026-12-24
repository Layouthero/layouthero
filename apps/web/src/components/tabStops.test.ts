import { afterEach, describe, expect, it } from "vitest";
import { keepTab, tabStops } from "./tabStops.ts";

const show = (html: string): HTMLElement => {
  document.body.innerHTML = `<input id="behind"><div id="root" tabindex="-1">${html}</div><input id="after">`;
  return document.getElementById("root")!;
};
/** Presses Tab from `from`. Null: the browser moves the focus itself. */
const tab = (root: HTMLElement, from: string, shiftKey = false): string | null => {
  document.getElementById(from)!.focus();
  const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, cancelable: true });
  keepTab(event, root);
  return event.defaultPrevented ? document.activeElement!.id : null;
};

describe("Tab in a window", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  it("goes from button to button by itself, because Safari passes over them and would leave the window", () => {
    const root = show('<button id="a"></button><button id="b"></button><button id="c"></button>');
    expect([tab(root, "a"), tab(root, "b"), tab(root, "c")]).toEqual(["b", "c", "a"]);
    expect([tab(root, "a", true), tab(root, "c", true)]).toEqual(["c", "b"]);
  });

  it("leaves the step to the browser while a field lies ahead, and takes over behind the last one", () => {
    const root = show('<button id="a"></button><input id="field"><button id="b"></button>');
    expect([tab(root, "a"), tab(root, "field"), tab(root, "b")]).toEqual([null, "b", "a"]);
    expect([tab(root, "b", true), tab(root, "field", true)]).toEqual([null, "a"]);
  });

  it("comes back from the page behind, and stays on an empty window", () => {
    expect(tab(show('<button id="a"></button><button id="b"></button>'), "behind")).toBe("a");
    expect(tab(show('<button id="a"></button><button id="b"></button>'), "after", true)).toBe("b");
    expect(tab(show("<p>Nothing</p>"), "behind")).toBe("root");
  });

  it("stops once at a group of radio buttons, at the chosen one", () => {
    const radios = '<button id="a"></button><input type="radio" name="g" id="r1"><input type="radio" name="g" id="r2" checked><button id="b"></button>';
    const root = show(radios);
    expect([tab(root, "a"), tab(root, "r2"), tab(root, "b", true)]).toEqual(["r2", "b", "r2"]);
    const none = show(radios.replace(" checked", ""));
    expect([tab(none, "a"), tab(none, "r1")]).toEqual(["r1", "b"]);
  });

  it("knows what cannot be reached: disabled, hidden, inert and folded parts", () => {
    const root = show('<button disabled></button><div hidden><button></button></div><div inert><button></button></div><details><summary id="s"></summary><button></button></details><button id="b"></button>');
    expect(tabStops(root).map((item) => item.id)).toEqual(["s", "b"]);
  });
});
