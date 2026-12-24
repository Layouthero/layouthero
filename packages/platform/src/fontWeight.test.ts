// Import of `font-weight` and `font-family` from a static page into the faces of Inter.
import { describe, expect, it } from "vitest";
import { validateStrict } from "@layouthero/core";
import { importCodePage } from "./index";

function load(html: string, css: string) {
  const result = importCodePage({ page_name: "p", html: `<body>${html}</body>`, css }, { flow: true, viewport_width: 800 });
  expect(validateStrict(result.document).ok).toBe(true);
  const texts = result.document.manifest.pages[0]!.nodes.filter((node) => node.kind === "text");
  return {
    of: (characters: string) => texts.find((node) => node.text!.characters === characters)!.text!.font_id,
    messages: result.report.missing.map((entry) => entry.message).filter((message) => message.startsWith("font-")),
  };
}

describe("font-weight of an imported page", () => {
  it("reads names and numbers, inherits them and knows the bold headings of a browser", () => {
    const { of, messages } = load(
      `<h1>A</h1><h2 class="plain">B</h2><section class="box"><p>C</p><p class="own">D</p><h3 class="same">E</h3></section><p>F</p>`,
      `body{font-family:Inter, sans-serif} .plain{font-weight:normal} .box{font-weight:500} .own{font-weight:600} .same{font-weight:inherit}`,
    );
    expect(["A", "B", "C", "D", "E", "F"].map(of)).toEqual([
      "inter-bold-4.0", "inter-regular-4.0", "inter-medium-4.0", "inter-semibold-4.0", "inter-medium-4.0", "inter-regular-4.0",
    ]);
    expect(messages).toEqual([]);
  });

  it("names a weight and a family it had to replace", () => {
    const { of, messages } = load(`<p class="thin">A</p><p class="black">B</p><p class="bolder">C</p>`, `.thin{font-weight:200} .black{font-weight:900;font-family:Georgia, serif} .bolder{font-weight:bolder}`);
    expect(["A", "B", "C"].map(of)).toEqual(["inter-regular-4.0", "inter-bold-4.0", "inter-regular-4.0"]);
    expect(messages).toEqual([
      "font-weight: 200 is shown as Inter Regular, the nearest weight of the import.",
      "font-weight: 900 is shown as Inter Bold, the nearest weight of the import.",
      "font-family: Georgia, serif is shown as Inter, the only font family of the import.",
      "font-weight: bolder is not a plain weight and is not imported.",
    ]);
  });
});
