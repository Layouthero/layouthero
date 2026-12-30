// The core's sentence about a percent of a side that hugs, in the two languages of the app.
import { describe, expect, it } from "vitest";
import { percentOfHugSentence, type PercentOfHug } from "@layouthero/core";
import { exportDiagnosticText } from "./exportMessages";
import { findingText, layoutDiagnosticText } from "./engineMessages";

const names = { layer: (id: string) => id, readable: (text: string) => text };
const cases: PercentOfHug[] = [
  { axis: "width", of: "parent", percent: 50, size: 120 },
  { axis: "height", of: "main_frame", percent: 12.5, size: 40.25 },
  { axis: "width", of: "main_frame", percent: 10, size: null },
  { axis: "height", of: "parent", percent: 75, size: null },
];

describe("percent of a side that hugs, in words", () => {
  it("says it in Polish, in the export and in the check", () => {
    const polish = cases.map((found) => exportDiagnosticText({ ruleId: "PERCENT_OF_HUG", message: percentOfHugSentence(found) }, "pl", names));
    expect(polish).toEqual([
      "Rodzic bierze szerokość z zawartości, więc 50% tej wartości nie ma rozmiaru. Zostaje ostatni rozmiar: 120 px. Ustaw dla rodzica stałą szerokość albo Wypełnij, albo podaj rozmiar tej warstwy w px.",
      "Ramka główna bierze wysokość z zawartości, więc 12,5% tej wartości nie ma rozmiaru. Zostaje ostatni rozmiar: 40,25 px. Ustaw dla ramki głównej stałą wysokość albo Wypełnij, albo podaj rozmiar tej warstwy w px.",
      "Ramka główna bierze szerokość z zawartości, więc 10% tej wartości nie ma rozmiaru. O rozmiarze decyduje Wypełnij albo Dopasuj tej warstwy. Ustaw dla ramki głównej stałą szerokość albo Wypełnij, albo podaj rozmiar tej warstwy w px.",
      "Rodzic bierze wysokość z zawartości, więc 75% tej wartości nie ma rozmiaru. O rozmiarze decyduje Wypełnij albo Dopasuj tej warstwy. Ustaw dla rodzica stałą wysokość albo Wypełnij, albo podaj rozmiar tej warstwy w px.",
    ]);
    // The check adds the widths it found it at after the sentence.
    expect(cases.map((found) => layoutDiagnosticText({ code: "PERCENT_OF_HUG", message: `${percentOfHugSentence(found)} (320 px)` }, "pl"))).toEqual(polish);
  });

  it("says it in English as the core writes it", () => {
    for (const found of cases) {
      const sentence = percentOfHugSentence(found);
      expect(exportDiagnosticText({ ruleId: "PERCENT_OF_HUG", message: sentence }, "en", names)).toBe(sentence);
      expect(layoutDiagnosticText({ code: "PERCENT_OF_HUG", message: sentence }, "en")).toBe(sentence);
    }
  });

  it("says once for a component how many layers it is about, in both languages", () => {
    const issue = { ruleId: "PERCENT_OF_HUG", severity: "warning", message: `Component "Card “S” (layers: 1)" (layers: 5): ${percentOfHugSentence(cases[0]!)}`, evidence: { revision: 1, snapshotHash: "" } } as const;
    expect(findingText(issue, "pl", names)).toMatch(/^W komponencie „Card “S” \(layers: 1\)” \(warstwy: 5\): Rodzic bierze szerokość/);
    expect(findingText(issue, "en", names)).toMatch(/^In the component “Card “S” \(layers: 1\)” \(layers: 5\): The parent takes its width/);
  });
});
