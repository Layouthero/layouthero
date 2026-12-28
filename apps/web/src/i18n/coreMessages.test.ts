// What the core says in English is read in the language of the interface.
import { describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  computeColumnGridMetrics,
  createExportAreaCommand,
  parseId,
  scriptFontsError, textLanguageError,
  planClipboardPaste,
  planSystemClipboardPaste,
  serializeClipboard,
  type Document,
} from "@layouthero/core";
import { coreMessageText } from "./coreMessages.ts";

const node = {
  id: parseId("frame"), kind: "frame" as const, name: "F", parent_id: null, children: [], visible: true, locked: true,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" as const }, size_mode: ["fixed", "fixed"] as ["fixed", "fixed"],
  min: [0, 0] as [number, number], max: [1000, 1000] as [number, number], paint: { kind: "none" as const }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
};
const document: Document = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
    created_at: "2026-12-24T00:00:00Z", updated_at: "2026-12-24T00:00:00Z", active_branch: null, revision: 1,
    pages: [{ id: parseId("page"), name: "P", nodes: [node], ordered_root_ids: [node.id] }],
  },
  tokens: [],
  components: [],
};
const rect = { x: 0, y: 0, width: 1, height: 1 };
const said = (result: { ok: boolean; message?: string; error?: string }) => (result.message ?? result.error)!;

describe("messages of the core", () => {
  const payload = serializeClipboard(document, "page", ["frame"]);
  const cases: Array<[string, string]> = [
    [said(planClipboardPaste({ document, pageId: "nowhere", payload })), "Nie znaleziono strony nowhere."],
    [said(planClipboardPaste({ document, pageId: "page", payload, parentId: "nothing" })), "Nie znaleziono ramki docelowej nothing."],
    [said(planClipboardPaste({ document, pageId: "page", payload, parentId: "frame" })), "Cel jest zablokowany. Wybierz innego rodzica."],
    [said(planSystemClipboardPaste({ document, pageId: "page", entries: [] })), "Brak danych do wklejenia."],
    [said(computeColumnGridMetrics(100, { count: 0, margin: 0, gutter: 0 })), "Liczba kolumn musi być liczbą całkowitą z zakresu 1..64."],
    [said(computeColumnGridMetrics(10, { count: 12, margin: 4, gutter: 4 })), "Szerokość kolumny wynosi -3.5 px (zbyt mała szerokość ramki lub zbyt duże marginesy/odstępy)."],
    [said(createExportAreaCommand({ document, pageId: "page", rect: { ...rect, width: 0 } })), "Szerokość i wysokość obszaru eksportu muszą być większe od zera."],
    [said(createExportAreaCommand({ document, pageId: "page", name: " ", rect })), "Nazwa obszaru eksportu nie może być pusta."],
  ];

  it("are Polish in the Polish interface and left as they are in the English one", () => {
    for (const [english, polish] of cases) {
      expect(coreMessageText(english, "pl")).toBe(polish);
      expect(coreMessageText(english, "en")).toBe(english);
    }
  });

  it("reads the emoji switch of the core in the interface language", () => {
    const cases: Array<[string, string]> = [
      [scriptFontsError("yes")!, "script_fonts musi być obiektem"],
      [scriptFontsError({ emoji: true, other: true })!, "script_fonts ma nieznany klucz: other"],
      [scriptFontsError({})!, "script_fonts nie może być puste"],
      [scriptFontsError({ emoji: false })!, "script_fonts.emoji może być tylko true"],
      [textLanguageError("zh-Hans")!, "text.language zh-Hans nie jest jeszcze dostępne: ta wersja rysuje ja i ko"],
      [scriptFontsError({ cjk: "fr" })!, "script_fonts.cjk musi być zh-Hans, zh-Hant, ja lub ko"],
    ];
    for (const [english, polish] of cases) {
      expect(coreMessageText(english, "pl")).toBe(polish);
      expect(coreMessageText(english, "en")).toBe(english);
    }
  });

  it("an unknown message is shown as it came", () => {
    expect(coreMessageText("Something else.", "pl")).toBe("Something else.");
  });
});
