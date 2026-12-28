// What the core says in English is read in the language of the interface.
import { describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  computeColumnGridMetrics,
  createExportAreaCommand,
  parseId,
  scriptFontsError, textLanguageError,
  planClipboardPaste,
  isolateLayers,
  pictureLimitProblem,
  pictureScaleProblem,
  planSystemClipboardPaste,
  readPictureRequest,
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
const picture = { page_id: "page", source: { kind: "layers", layer_ids: ["frame"] } };
const withNodes = (nodes: Document["manifest"]["pages"][number]["nodes"]): Document => ({
  ...document,
  manifest: { ...document.manifest, pages: [{ ...document.manifest.pages[0]!, nodes }] },
});
const hidden = withNodes([{ ...node, visible: false }]);
const inInstance = withNodes([
  { ...node, kind: "instance", children: [parseId("child")] },
  { ...node, id: parseId("child"), parent_id: node.id },
]);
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
    [said(readPictureRequest({})), "Żądanie obrazu jest nieprawidłowe."],
    [said(readPictureRequest({ ...picture, extra: 1 })), "Żądanie obrazu nie ma pola extra."],
    [said(readPictureRequest({ page_id: "page" })), "Obraz wymaga obszaru eksportu albo co najmniej jednej warstwy."],
    [said(readPictureRequest({ ...picture, format: "gif" })), "Format obrazu to png, jpg, webp, avif, svg albo pdf."],
    [said(readPictureRequest({ ...picture, size: { by: "scale", value: 0 } })), "Skala obrazu to liczba od 0,01 do 64."],
    [said(readPictureRequest({ ...picture, size: { by: "width", value: 0 } })), "Szerokość lub wysokość obrazu to całkowita liczba pikseli od 1."],
    [said(readPictureRequest({ ...picture, quality: 0 })), "Jakość obrazu to liczba całkowita od 1 do 100."],
    [said(readPictureRequest({ ...picture, outside: 1 })), "Pole outside obrazu przyjmuje wartość true albo false."],
    [said(readPictureRequest({ ...picture, resampling: "soft" })), "Metoda skalowania obrazu to smooth, sharp albo pixels."],
    [said(readPictureRequest({ ...picture, format: "jpg", background: "transparent" })), "JPG nie może być przezroczysty. Wybierz kolor tła."],
    [said(readPictureRequest({ ...picture, background: "red" })), "Tło obrazu jest przezroczyste albo ma kolor z r, g i b od 0 do 255."],
    [pictureLimitProblem("webp", 20_000, 10)!, "Obraz miałby 20000 × 10 pikseli. Najwięcej dla WebP to 16383 pikseli na boku i 67,1 megapikseli."],
    [said(readPictureRequest({ ...picture, svg: {} })), "Tylko obraz SVG ma ustawienia SVG."],
    [said(readPictureRequest({ ...picture, format: "svg", svg: 1 })), "Ustawienia SVG są nieprawidłowe."],
    [said(readPictureRequest({ ...picture, format: "svg", svg: { ids: true } })), "Ustawienia SVG nie mają pola ids."],
    [said(readPictureRequest({ ...picture, format: "svg", svg: { pictures: 1 } })), "Pole pictures ustawień SVG przyjmuje wartość true albo false."],
    [said(readPictureRequest({ ...picture, format: "svg", svg: { picture_scale: 5 } })), "Skala obrazów wewnątrz SVG to liczba od 1 do 4."],
    [said(readPictureRequest({ ...picture, format: "svg", svg: { text: "curves" } })), "Tekst w SVG to outlines albo text."],
    [pictureLimitProblem("svg", 40_000, 10)!, "SVG miałby 40000 × 10 pikseli. Najwięcej dla SVG to 32767 pikseli na boku."],
    // What the writer of the file says (packages/export).
    ["SVG pictures cannot be written here.", "Nie można tu zapisać obrazu SVG."],
    ["A picture inside the SVG would be 9000 × 9000 pixels, more than 67.1 megapixels. Choose a smaller picture scale, or leave such parts out.", "Obraz wewnątrz SVG miałby 9000 × 9000 pikseli, ponad 67,1 megapikseli. Wybierz mniejszą skalę obrazów albo pomiń te części."],
    ["The SVG would be larger than 64 MiB, the most for an SVG.", "SVG miałby więcej niż 64 MiB, czyli więcej, niż może mieć SVG."],
    ["The SVG would have more than 200000 paths, the most for an SVG.", "SVG miałby więcej niż 200000 ścieżek, czyli więcej, niż może mieć SVG."],
    ["An image of this design is not there, so the SVG cannot be made.", "Brakuje zdjęcia z tego projektu, więc nie można utworzyć SVG."],
    ["The picture of Photo is too large for an SVG, even as a smaller copy. Use a smaller image, or leave the layer out.", "Zdjęcie warstwy Photo jest za duże na SVG, nawet jako mniejsza kopia. Użyj mniejszego zdjęcia albo pomiń tę warstwę."],
    [pictureScaleProblem(600, 6000, 6000)!, "Obraz miałby 6000 × 6000 pikseli. Największe powiększenie to 512 razy względem rozmiaru w projekcie."],
    [pictureScaleProblem(0.001, 1, 1)!, "Obraz miałby 1 × 1 pikseli. Najmniejszy rozmiar to 1/256 rozmiaru w projekcie."],
    [said(isolateLayers(document, "page", ["gone"])), "Warstwy gone nie ma na tej stronie."],
    [said(isolateLayers(hidden, "page", ["frame"])), "Warstwa F jest ukryta."],
    [said(isolateLayers(inInstance, "page", ["child"])), "Warstwa F jest wewnątrz instancji komponentu. Wyeksportuj instancję."],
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
      [textLanguageError("zh-CN")!, "text.language musi być zh-Hans, zh-Hant, ja lub ko"],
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
