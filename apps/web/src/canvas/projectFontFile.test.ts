// V5-E02: what a picked font file becomes, and each way it is refused.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FONT_LIMITS, LICENSE_NOT_STATED, type Document, type ProjectFont } from "@layouthero/core";
import { describe, expect, it } from "vitest";
import { prepareProjectFont } from "./projectFontFile.ts";

const load = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(join(__dirname, "../../../../packages/core/src/__fixtures__/fonts", name)));
const picked = (name: string, bytes: Uint8Array, size = bytes.length) => ({
  name,
  size,
  arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
});
const documentWith = (...fonts: ProjectFont[]): Document => ({ ...(fonts.length ? { fonts } : {}) }) as unknown as Document;
const prepare = (name: string, document = documentWith(), sizes: Record<string, number> = {}) =>
  prepareProjectFont(document, picked(name, load(name)), sizes);
const prepared = async (name: string) => {
  const made = await prepare(name);
  if (!made.ok) throw new Error(made.reason);
  return made.value;
};

describe("a font file the user picks", () => {
  it("becomes an entry with the family, the weight and the hash of the file, licence not yet stated", async () => {
    const made = await prepared("box-regular.ttf");
    expect(made.font).toMatchObject({ family: "Box Sans", name: "box-regular.ttf", weight: 400, license: LICENSE_NOT_STATED, source: { kind: "file" } });
    expect(made.font.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(made.mimeType).toBe("font/ttf");
    expect(made.missingPolish).toBe("ĄĆĘŁŃÓŚŹŻąćęłńóśźż");
    expect((await prepared("box-polish.ttf")).missingPolish).toBe("");
    expect((await prepared("box-cff.otf")).mimeType).toBe("font/otf");
    expect((await prepared("box-variable.ttf")).font.weight_range).toEqual([100, 900]);
  });

  it("is refused with a reason of its own: damaged, too large, not to be embedded, another format", async () => {
    const reason = async (file: ReturnType<typeof picked>) => {
      const made = await prepareProjectFont(documentWith(), file, {});
      return made.ok ? "ok" : made.reason;
    };
    const bytes = load("box-regular.ttf");
    expect(await reason(picked("cut.ttf", bytes.subarray(0, 40)))).toBe("damaged");
    let read = false;
    expect(await reason({ name: "big.ttf", size: FONT_LIMITS.maxFileBytes + 1, arrayBuffer: async () => { read = true; return new ArrayBuffer(0); } })).toBe("too_large");
    expect(read).toBe(false);
    expect(await reason(picked("box-restricted.ttf", load("box-restricted.ttf")))).toBe("not_embeddable");
    expect(await reason(picked("web.woff2", new TextEncoder().encode("wOF2 and the rest of a web font")))).toBe("format");
  });

  it("is not taken twice, nor beside another file of the same weight, nor over the limits of a project", async () => {
    const first = (await prepared("box-regular.ttf")).font;
    expect(await prepare("box-regular.ttf", documentWith(first), { [first.sha256]: 1 })).toEqual({ ok: false, reason: "duplicate", family: "Box Sans" });
    // Listed, but its bytes are gone: the same file brings them back.
    expect(await prepare("box-regular.ttf", documentWith(first))).toMatchObject({ ok: true, value: { listed: true, font: first } });
    const other = { ...first, sha256: "a".repeat(64) };
    expect(await prepare("box-regular.ttf", documentWith(other))).toEqual({ ok: false, reason: "same_weight", family: "Box Sans" });
    expect(await prepare("box-bold.ttf", documentWith(other))).toMatchObject({ ok: true });
    expect(await prepare("box-bold.ttf", documentWith(other), { [other.sha256]: FONT_LIMITS.maxProjectBytes })).toEqual({ ok: false, reason: "limit_bytes" });
    const full = Array.from({ length: FONT_LIMITS.maxFiles }, (_, index) => ({ ...first, sha256: index.toString(16).padStart(64, "0"), family: `Family ${index}` }));
    expect(await prepare("box-bold.ttf", documentWith(...full))).toEqual({ ok: false, reason: "limit_files" });
  });
});
