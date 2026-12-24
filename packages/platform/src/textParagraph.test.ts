// Import of `text-align` and `line-height` from a static page into `text.align` and `text.line_height`.
import { describe, expect, it } from "vitest";
import { validateStrict } from "@layouthero/core";
import { importCodePage } from "./index";

function load(html: string, css: string, flow = true) {
  const result = importCodePage({ page_name: "p", html: `<body>${html}</body>`, css }, { flow, viewport_width: 800 });
  expect(validateStrict(result.document).ok).toBe(true);
  const texts = result.document.manifest.pages[0]!.nodes.filter((node) => node.kind === "text");
  return {
    of: (characters: string) => {
      const { align, line_height } = texts.find((node) => node.text!.characters === characters)!.text!;
      return { align, line_height };
    },
    messages: result.report.missing.map((entry) => entry.message),
  };
}

describe("text-align and line-height of an imported page", () => {
  it("reads px, a multiple, a percentage and em, and inherits them as CSS does", () => {
    const { of, messages } = load(
      `<p class="px">A</p><p class="times">B</p><section class="box"><h2>C</h2><p class="own">D</p></section><p class="em">E</p><p>F</p>`,
      `.px{line-height:30px;text-align:center} .times{font-size:20px;line-height:1.5} .box{font-size:10px;line-height:200%;text-align:right}
       h2{font-size:40px} .own{text-align:left;line-height:normal} .em{line-height:2em}`,
    );
    expect(of("A")).toEqual({ align: "center", line_height: 30 });
    expect(of("B")).toEqual({ align: undefined, line_height: 30 });
    expect(of("C")).toEqual({ align: "right", line_height: 20 }); // 200 % of the section's 10 px
    expect(of("D")).toEqual({ align: "left", line_height: undefined });
    expect(of("E")).toEqual({ align: undefined, line_height: 32 });
    expect(of("F")).toEqual({ align: undefined, line_height: undefined });
    expect(messages.filter((message) => /text-align|line-height/.test(message))).toEqual([]);
  });

  it("a plain multiple is inherited as a multiple", () => {
    const { of } = load(`<section class="box"><h2>C</h2></section>`, `.box{font-size:10px;line-height:2} h2{font-size:40px}`);
    expect(of("C").line_height).toBe(80);
  });

  it("names a value it cannot keep, in both kinds of import", () => {
    for (const flow of [true, false]) {
      const { of, messages } = load(`<p class="x">A</p>`, `.x{text-align:justify;line-height:0.1}`, flow);
      expect(of("A")).toEqual({ align: undefined, line_height: undefined });
      expect(messages.some((message) => message.includes("text-align: justify"))).toBe(true);
      expect(messages.some((message) => message.includes("line-height: 0.1"))).toBe(true);
    }
  });

  it("says that inline elements of a centred block stay at its start", () => {
    const { messages } = load(`<div class="c"><a href="#x">Link</a><p>Text</p></div>`, `.c{text-align:center}`);
    expect(messages.some((message) => message.startsWith("text-align: center is kept on text layers"))).toBe(true);
  });
});
