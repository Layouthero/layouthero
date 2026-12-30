// Import of `justify-content` with `align-items` from a static page into `align` and `distribute`.
import { describe, expect, it } from "vitest";
import { validateStrict } from "@layouthero/core";
import { importCodePage } from "./index";

function load(css: string) {
  const html = `<body><div class="x"><p>A</p><p>B</p></div></body>`;
  const result = importCodePage({ page_name: "p", html, css: `.x{${css}}` }, { flow: true, viewport_width: 800 });
  expect(validateStrict(result.document).ok).toBe(true);
  const nodes = result.document.manifest.pages[0]!.nodes;
  const { align, distribute } = nodes.find((node) => node.children.length === 2)!.layout as { align: string; distribute?: string };
  return { align, distribute, messages: result.report.missing.map((entry) => entry.message).filter((message) => !message.startsWith("margin:")) };
}

describe("both axes of an imported flex container", () => {
  it("keeps a header with its ends apart and its children centred", () => {
    expect(load("display:flex;justify-content:space-between;align-items:center")).toEqual({ align: "center", distribute: "between", messages: [] });
    expect(load("display:flex;align-items:center")).toEqual({ align: "center", distribute: "start", messages: [] });
    expect(load("display:flex;flex-direction:column;height:300px;justify-content:center;align-items:flex-end").distribute).toBe("center");
  });

  it("writes one alignment where it says the same", () => {
    expect(load("display:flex;justify-content:center;align-items:center")).toEqual({ align: "center", distribute: undefined, messages: [] });
    expect(load("display:flex;justify-content:space-between")).toEqual({ align: "justify", distribute: undefined, messages: [] });
    expect(load("display:flex;justify-content:space-around")).toEqual({ align: "start", distribute: "around", messages: [] });
    expect(load("display:flex;justify-content:space-evenly")).toEqual({ align: "start", distribute: "evenly", messages: [] });
    expect(load("display:flex")).toEqual({ align: "start", distribute: undefined, messages: [] });
  });

  it("keeps around and evenly exactly, on either axis", () => {
    expect(load("display:flex;justify-content:space-evenly;align-items:center")).toEqual({ align: "center", distribute: "evenly", messages: [] });
    expect(load("display:flex;justify-content:space-around;align-items:flex-end")).toEqual({ align: "end", distribute: "around", messages: [] });
  });
});
