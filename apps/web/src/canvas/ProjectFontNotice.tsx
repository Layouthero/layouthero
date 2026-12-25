// V5-E02: what the engine reports about the project font of one layer, said beside its font fields.
import * as React from "react";
import { POLISH_LETTERS, type Node } from "@layouthero/core";
import type { RendererDiagnostic } from "@layouthero/renderer";
import { useI18n } from "../i18n/index.ts";

export const ProjectFontNotice: React.FC<{ node: Node; diagnostics: readonly RendererDiagnostic[] | undefined }> = ({ node, diagnostics }) => {
  const { t, locale } = useI18n();
  const own = (diagnostics ?? []).filter((item) => item.nodeId === node.id.value);
  const lacking = new Set<string>();
  // The engine counts characters, not UTF-16 units.
  const text = [...(node.text?.characters ?? "")];
  for (const item of own) {
    if (item.code !== "FONT_LETTERS_MISSING") continue;
    for (const range of item.ranges ?? []) for (const letter of text.slice(range.start, range.end)) lacking.add(letter);
  }
  // Only the Polish interface names the Polish letters apart; elsewhere they are letters like any other.
  const polish = locale === "pl" ? [...lacking].filter((letter) => POLISH_LETTERS.includes(letter)) : [];
  const others = [...lacking].filter((letter) => !polish.includes(letter));
  // An italic the typeface of a part does not have (`text.runs.1`): drawn upright, never slanted.
  const slanted = own.flatMap((item) => {
    if (item.code !== "FONT_ITALIC_MISSING") return [];
    const [, family, what] = /"(.*)" has no (italic|upright face)/.exec(item.message) ?? [];
    return family ? [t(what === "italic" ? "fonts.italicMissing" : "fonts.uprightMissing", { family })] : [];
  });
  const lines = [
    own.some((item) => item.code === "FONT_FILE_MISSING") ? t("fonts.fileMissing") : "",
    ...slanted,
    polish.length > 0 ? t("fonts.lacksPolish", { letters: polish.join(" ") }) : "",
    others.length > 0 ? t("fonts.lacksLetters", { letters: others.join(" ") }) : "",
  ].filter(Boolean);
  if (lines.length === 0) return null;
  return (
    <div role="status" data-testid="project-font-notice">
      {lines.map((line) => (
        <p key={line} className="lh-library-warning">
          {line}
        </p>
      ))}
    </div>
  );
};
