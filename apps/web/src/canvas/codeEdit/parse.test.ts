import { describe, expect, it } from "vitest";
import { MAX_CODE_BYTES, parseMarkup, parseStyles, type MarkupElement } from "./parse.ts";

const elements = (text: string) => parseMarkup(text).nodes.filter((node): node is MarkupElement => node.kind === "element");

describe("E075: the reader of the edited HTML", () => {
  it("keeps the words as written, decodes entities and counts lines and columns", () => {
    const [frame] = elements('<div class="a">\n  <p class="b">Ala &amp; "kot" &lt;3\n  dalej</p>\n</div>');
    const p = frame!.children.find((node): node is MarkupElement => node.kind === "element")!;
    expect([frame!.line, frame!.column, p.line, p.column]).toEqual([1, 1, 2, 3]);
    expect(p.children).toMatchObject([{ kind: "text", text: 'Ala & "kot" <3\n  dalej' }]);
  });

  it("joins the words around a comment and keeps a lone < as a letter", () => {
    expect(elements("<p>a<!-- x -->b < c</p>")[0]!.children).toMatchObject([{ kind: "text", text: "ab < c" }]);
  });

  it.each([
    ["a closing tag that opens nothing", "<div></p></div>", "html_end", 1, 6],
    ["an element left open", "<div>\n<p>x</p>", "html_open", 1, 1],
    ["a quote left open", '<div class="a></div>', "html_tag", 1, 1],
    ["a script", "<script>1</script>", "html_forbidden", 1, 1],
    ["an end inside a comment", "<div><!-- </div>", "html_comment", 1, 6],
  ])("says where %s", (_name, text, code, line, column) => {
    expect(parseMarkup(text).error).toEqual({ code, line, column });
  });
});

describe("E075: the reader of the edited CSS", () => {
  it("reads rules, ranges and positions; comments and braces in strings do not confuse it", () => {
    const { rules, error, broken } = parseStyles('/* a { */\n.a {\n  content: "}";\n  width: 3px\n}\n@media (max-width: 10px) { .a { width: 1px; } }');
    expect(error).toBeNull();
    expect(broken).toEqual([]);
    expect(rules.map((rule) => [rule.media, rule.selector, rule.line])).toEqual([[null, ".a", 2], ["@media (max-width: 10px)", ".a", 6]]);
    expect(rules[0]!.declarations).toEqual([
      { property: "content", value: '"}"', line: 3, column: 3 },
      { property: "width", value: "3px", line: 4, column: 3 },
    ]);
  });

  it("marks a line it cannot read and reads the rest", () => {
    const { rules, broken } = parseStyles(".a {\n  width 3px;\n  height: 4px;\n}");
    expect(broken).toEqual([{ line: 2, column: 3, selector: ".a", media: null }]);
    expect(rules[0]!.declarations.map((item) => item.property)).toEqual(["height"]);
  });

  it.each([
    ["a rule left open", ".a { width: 1px;", "css_open"],
    ["a comment left open", ".a { } /*", "css_comment"],
    ["a brace that closes nothing", "} .a { }", "css_end"],
  ])("refuses the part with %s", (_name, text, code) => {
    expect(parseStyles(text).error?.code).toBe(code);
  });
});

describe("E075: a hostile text is refused or read in under a second", () => {
  const size = MAX_CODE_BYTES - 16;
  const fill = (unit: string) => unit.repeat(Math.floor(size / unit.length));
  const texts = [
    "<", "<a", "<a ", "<div>", "</a>", "<!--", "&", "&amp", "a=\"", "<p x=", "{", "}", ".a{", "/*", "\"", "@media x{", "x:(", ":;", "<br>", "<b></b>",
  ].map(fill);
  texts.push("x".repeat(size), `.a{${"a:b;".repeat(40_000)}}`, "<p>".repeat(100) + "</p>".repeat(100));

  it("for both parts", () => {
    for (const text of texts) {
      const started = performance.now();
      parseMarkup(text);
      parseStyles(text);
      expect(performance.now() - started, text.slice(0, 20)).toBeLessThan(1000);
    }
  });

  it("refuses more than the limits", () => {
    expect(parseMarkup("x".repeat(MAX_CODE_BYTES + 1)).error?.code).toBe("too_large");
    expect(parseStyles("ą".repeat(MAX_CODE_BYTES / 2 + 1)).error?.code).toBe("too_large");
    expect(parseMarkup("<div>".repeat(65)).error?.code).toBe("too_deep");
    expect(parseMarkup("<br>".repeat(20_001)).error?.code).toBe("too_many");
  });
});
