// A count of one takes the singular: "Deleted 1 layer." and never "1 layers".
import { describe, expect, it } from "vitest";
import { en } from "./en.ts";
import { resolveMessage, translate } from "./index.ts";

const FORM = /\{(\w+)\|([^{}|]*)\|([^{}|]*)\}/g;

/**
 * Messages where a number stands before a plural and can never be one: limits of the program, sizes in pixels
 * and parts shown only from two on. A new message with a count belongs here only with such a reason.
 */
const NEVER_ONE = new Set([
  "inspector.guides.full", "audit.truncated", "review.context.summary", "review.local.cap.tokens", "product.technical", "handOver.tooMany", "handOver.tooLarge", "exportAll.tooMany",
  "exportAll.tooLarge", "deliver.code.capped", "tasks.reserve", "tasks.fitsAll", "tasks.fitsPart", "exportDiag.modeCombinations", "exportDiag.strokeLimit", "exportDiag.textOutlines", "complib.msg.keywordsLimit",
  "complib.msg.descriptionLimit", "pathEdit.report.tooMany",
]);

describe("counts in English", () => {
  it("choose the word by the number, also inside the marks of a page from right to left", () => {
    expect(translate("en", "layers.deleted", { count: 1 })).toBe("Deleted 1 layer.");
    expect(translate("en", "layers.deleted", { count: 2 })).toBe("Deleted 2 layers.");
    expect(translate("en", "layers.deleted", { count: 0 })).toBe("Deleted 0 layers.");
    expect(translate("en", "batchRename.msg.renamed", { count: 1 })).toBe("Renamed 1 layer.");
    expect(translate("en", "findReplace.msg.replaced", { count: 2 })).toBe("Replaced 2 matches.");
    expect(translate("en", "layers.deleted", { count: "\u20681\u2069" })).toBe("Deleted \u20681\u2069 layer.");
    expect(translate("en", "cmd.hier.ungrouped", { count: 1, children: 3 })).toBe("Ungrouped 1 group, 3 layers.");
    expect(translate("en", "pages.delete.done", { count: 1 })).toBe("Deleted pages: 1. Undo brings it back.");
    expect(translate("en", "pages.delete.done", { count: 3 })).toBe("Deleted pages: 3. Undo brings them back.");
    expect(translate("en", "instMay.keep", { count: 1 })).toBe("1 instance has changed this. It keeps it.");
    expect(resolveMessage("en", "x", {}, { x: "{count} {count|layer|layers}" })).toBe("{count} {count|layer|layers}");
  });

  it("have both words everywhere, and a value of that name", () => {
    for (const [key, text] of Object.entries(en)) {
      for (const [form, name, one, more] of text.matchAll(FORM)) {
        expect(text.includes(`{${name}}`), `${key}: ${form}`).toBe(true);
        expect(one !== more && one!.length > 0 && more!.length > 0, `${key}: ${form}`).toBe(true);
      }
    }
  });

  it("write no ending in brackets, as in layer(s)", () => {
    expect(Object.entries(en).filter(([, text]) => /[a-z]\((?:s|es)\)/.test(text)).map(([key]) => key)).toEqual([]);
  });

  it("leave no count with only a plural behind it", () => {
    const only = Object.entries(en)
      .filter(([key]) => !/\.(one|two|few|many|other|zero)$/.test(key) && !NEVER_ONE.has(key))
      .filter(([, text]) => /\{(count|children|total|n|number|columns|fields|texts|images|minutes)\} (?:[a-z-]+ )?(?:layers|frames|instances|groups|items|tokens|changes|fixes|findings|assets|files|areas|columns|cols|rows|places|points|copies|sections|pages|values|differences|conflicts|minutes|links|styles|images|colors|components|variants|combinations|operations|texts|fields|thumbnails|screens|parts)\b/.test(text))
      .map(([key, text]) => `${key}: ${text}`);
    expect(only.join("\n")).toBe("");
  });
});
