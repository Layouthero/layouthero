import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { en, pl } from "./index.ts";

/**
 * P2-B-05: words of the program's insides that a person who designs screens never needs.
 * They may stand only in the texts listed below, each with its reason. Do not add an entry just to get green.
 */
const INSIDE = [
  /\bM\d-\d\d/, /\bGO\d\d\b/, /\bAI\d\d\b/, /\bK\d\d\b/, /\bRS\d\d\b/, /\bUX\d\d\b/, // numbers of tasks
  /\brow_gap\b/, /\bpages\[/, /\bSetStyle\b/, // names in the code and in the file
  /IndexedDB/i, /service worker/i, /Cache Storage/i, /\bpersisted\b/, /\bloopback\b/i, /allowlist/i, /\bWASM\b/, /\bSHA-256\b/, /\bhash\w*/i,
  /\bprovenance\b/i, /\bauthority\b/i, /deterministyczn/i, /\bdeterministic/i,
  /usług\w* polece/i, /command service/i, /\bwęz(eł|ł\w+)/i, /\bnodes?\b(?!\.js)/i, /renderer/i,
  /\brewizj/i, /\brevisions?\b/i, // a state of the design is a version, in every part of the program
  /\((gap|row|column|wrap|grid|overflow|frame|text|pan)\)/i,
];

/** Texts for a person who runs servers, downloads a build or reports an error. */
const ALLOWED = new Set<string>([
  "product.download.version", // the checksum a person compares after a download has to name its kind
]);

const withoutParams = (text: string): string => text.replace(/\{[^}]*\}/g, "");

describe("the interface speaks plainly (P2-B-05)", () => {
  for (const [locale, catalog] of [["pl", pl], ["en", en]] as const) {
    it(`${locale}: no text names the insides of the program`, () => {
      const found = Object.entries(catalog)
        .filter(([key, text]) => !ALLOWED.has(key) && INSIDE.some((word) => word.test(withoutParams(text))))
        .map(([key, text]) => `${key}: ${text}`);
      expect(found).toEqual([]);
    });
  }

  // Assessment no. 21: one name for one thing. The program writes American English, as its menus and its file format do.
  it("en: one spelling, no color next to colour", () => {
    const british = /colour|\bcentre|centring|licence|\bgrey|behaviour|favourite|catalogue|(?:optim|organ|recogn|synchron|minim|custom|summar|author|serial)is(?:e|ed|es|ing|ation)\b/i;
    expect(Object.entries(en).filter(([, text]) => british.test(withoutParams(text))).map(([key, text]) => `${key}: ${text}`)).toEqual([]);
  });

  it("every check of the audit and of the export has a name for a person", () => {
    const code = ["quality", "export"].flatMap((name) => {
      const dir = join(import.meta.dirname, "../../../../packages", name, "src");
      return readdirSync(dir).filter((file) => file.endsWith(".ts") && !file.includes(".test.")).map((file) => readFileSync(join(dir, file), "utf8"));
    }).join("\n");
    const ids = new Set([...code.matchAll(/ruleId: "([A-Z_]+)"/g)].map((match) => match[1]!));
    expect(ids.size).toBeGreaterThan(30);
    expect([...ids].filter((id) => !(`rule.${id}` in pl) || !(`rule.${id}` in en))).toEqual([]);
  });
});
