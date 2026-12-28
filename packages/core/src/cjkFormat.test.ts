// V5-E03 (0.3.10): `document.script_fonts.cjk`, `text.language` and `text.cjk.1`. The cases are shared with
// `benchmarks/native/core/tests/cjk_format.rs`, so both cores say the same.
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/v41-cjk-format/cases.json";
import {
  DocumentStore, computeRequiredFeatures, copyNodeStyle, fromJson, toJson, validateStrict, type Document, type Operation,
} from "./index";

type Case = { name: string; script_fonts?: unknown; text?: Record<string, unknown>; overrides?: Record<string, unknown>; features?: string[]; error?: string; refused?: boolean; component?: Record<string, unknown> };
type OperationCase = { name: string; start: unknown; operation: Record<string, unknown>; result?: unknown; error?: string; refused?: boolean };

/** The wire text of the base document with what the case adds. */
function wire(given: Pick<Case, "script_fonts" | "text" | "overrides" | "component">): string {
  const document = structuredClone(cases.document) as unknown as { manifest: { pages: { nodes: Record<string, unknown>[] }[]; required_features?: string[] }; script_fonts?: unknown };
  const label = document.manifest.pages[0]!.nodes[1] as { text: Record<string, unknown>; overrides: Record<string, unknown> };
  if (given.script_fonts) document.script_fonts = given.script_fonts;
  if (given.component) (document as unknown as { components: unknown[] }).components.push(given.component);
  Object.assign(label.text, given.text);
  Object.assign(label.overrides, given.overrides);
  return JSON.stringify(document);
}

const feature = /^text\.(emoji|cjk)\./;

describe("the shared cases of text.cjk.1", () => {
  for (const given of cases.documents as Case[]) {
    it(given.name, () => {
      if (given.error || given.refused) {
        expect(() => {
          const checked = validateStrict(fromJson(wire(given)));
          if (!checked.ok) throw new Error(checked.error.message);
        }).toThrow(given.error ?? /.*/);
        return;
      }
      const document = fromJson(wire(given));
      expect(validateStrict(document).ok).toBe(true);
      expect(computeRequiredFeatures(document).filter((name) => feature.test(name)).sort()).toEqual([...given.features!].sort());
      const written = toJson(document);
      expect(toJson(fromJson(written))).toBe(written);
      const label = (JSON.parse(written) as typeof cases.document).manifest.pages[0]!.nodes[1]!;
      expect(label.text).toMatchObject(given.text ?? {});
      expect(label.overrides).toEqual(given.overrides ?? {});
      expect((JSON.parse(written) as { script_fonts?: unknown }).script_fonts).toEqual(given.script_fonts);
    });
  }

  for (const given of cases.operations as OperationCase[]) {
    it(`SetFallbackFonts: ${given.name}`, () => {
      const store = new DocumentStore({ document: fromJson(wire({ script_fonts: given.start ?? undefined })) });
      const before = store.getDocument().script_fonts;
      const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "SetFallbackFonts", ...given.operation } as Operation] });
      if (given.error || given.refused) {
        expect(applied.ok).toBe(false);
        if (given.error && !applied.ok) expect(applied.error.message).toContain(given.error);
        expect(store.getDocument().script_fonts).toEqual(before);
        return;
      }
      expect(applied.ok).toBe(true);
      expect(store.getDocument().script_fonts ?? null).toEqual(given.result);
      expect(store.undo().ok).toBe(true);
      expect(store.getDocument().script_fonts).toEqual(before);
    });
  }
});

describe("text.language in commands and copies", () => {
  const document = (): Document => fromJson(wire({}));
  const label = (of: Document) => of.manifest.pages[0]!.nodes[1]!;
  const patch = (language: unknown) => {
    const store = new DocumentStore({ document: document() });
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: { value: "label" }, patch: { text: { ...label(store.getDocument()).text!, language: language as never } } }],
    });
    return { applied, store };
  };

  it("is written by a command, and null takes it away", () => {
    const { applied, store } = patch("ko");
    expect(applied.ok).toBe(true);
    expect(label(store.getDocument()).text!.language).toBe("ko");
    const cleared = patch(null);
    expect(cleared.applied.ok).toBe(true);
    expect(toJson(cleared.store.getDocument())).not.toContain('"language"');
  });

  it("takes both Chinese and refuses what is no language of a file", () => {
    for (const good of ["zh-Hans", "zh-Hant"]) expect(patch(good).applied.ok, good).toBe(true);
    for (const bad of ["zh", "zh-CN", "zh-TW", "fr", 1]) expect(patch(bad).applied.ok, String(bad)).toBe(false);
  });

  it("is not part of the look that is pasted on another layer", () => {
    const { store } = patch("ja");
    const copied = copyNodeStyle(label(store.getDocument()), store.getDocument());
    expect(JSON.stringify(copied)).not.toContain('"language"');
  });
});
