// Replace missing fonts: each name the project does not have, where it is used, and what to use in its place.
// Before anything is written it says how many layers change and which letters a new font lacks.
import * as React from "react";
import {
  BUNDLED_FACES,
  allFamilies,
  facesToRead,
  fontLetters,
  lettersLacking,
  missingFonts,
  parseProjectFace,
  planFontReplacement,
  type Document,
  type FontLetters,
  type FontPlan,
  type FontUse,
  type FontUseKind,
  type MissingFont,
  type Operation,
} from "@layouthero/core";
import { keptFontFile } from "@layouthero/renderer";
import { engineFontFiles } from "../canvas/engineFaces.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

export interface ReplaceFontsDialogProps {
  document: Document;
  onClose: () => void;
  /** Writes the batch; a message when it was refused. */
  onReplace: (operations: Operation[], changedLayers: number) => string | null;
  onManageFonts: () => void;
}

const USES: Record<FontUseKind, MessageKey> = {
  layer: "replaceFonts.uses.layer",
  range: "replaceFonts.uses.range",
  override: "replaceFonts.uses.override",
  component: "replaceFonts.uses.component",
  variant: "replaceFonts.uses.variant",
  default: "replaceFonts.uses.default",
  style: "replaceFonts.uses.style",
  variable: "replaceFonts.uses.variable",
};

/** How many names one line of uses writes out, and how many letters one line names. */
const NAMED = 4;
const LETTERS = 60;

const lettersText = (letters: readonly string[]): string => letters.slice(0, LETTERS).join(" ") + (letters.length > LETTERS ? " …" : "");

/** The character maps of the faces of a plan; null while they are read. */
function useLetters(plan: FontPlan | null): ((face: string) => FontLetters | undefined) | null {
  const faces = plan ? facesToRead(plan).join(" ") : "";
  const [read, setRead] = React.useState<{ faces: string; letters: Map<string, FontLetters> } | null>(null);
  React.useEffect(() => {
    if (!faces) return undefined;
    let current = true;
    const wanted = faces.split(" ");
    void engineFontFiles(BUNDLED_FACES.filter((face) => wanted.includes(face.id)))
      .catch(() => new Map<string, Uint8Array>())
      .then((bundled) => {
        if (!current) return;
        const letters = new Map<string, FontLetters>();
        for (const face of wanted) {
          const project = parseProjectFace(face);
          const bytes = project ? keptFontFile(project.sha256) : bundled.get(face);
          if (bytes) letters.set(face, fontLetters(bytes));
        }
        setRead({ faces, letters });
      });
    return () => {
      current = false;
    };
  }, [faces]);
  if (!faces) return () => undefined;
  return read?.faces === faces ? (face) => read.letters.get(face) : null;
}

export const ReplaceFontsDialog: React.FC<ReplaceFontsDialogProps> = ({ document, onClose, onReplace, onManageFonts }) => {
  const { t } = useI18n();
  const ids = React.useId();
  const [chosen, setChosen] = React.useState<Readonly<Record<string, string>>>({});
  const [fault, setFault] = React.useState<string | null>(null);
  const missing = React.useMemo(() => missingFonts(document), [document]);
  const families = React.useMemo(() => allFamilies(document.fonts), [document.fonts]);
  const choices = React.useMemo(
    () => missing.flatMap(({ name }) => (chosen[name] && families.includes(chosen[name]!) ? [{ from: name, family: chosen[name]! }] : [])),
    [missing, families, chosen],
  );
  const planned = React.useMemo(() => (choices.length > 0 ? planFontReplacement(document, choices) : null), [document, choices]);
  const plan = planned?.ok ? planned.plan : null;
  const lettersOf = useLetters(plan);
  const lacking = plan && lettersOf ? lettersLacking(plan, lettersOf) : [];

  const nameOf = (name: string): string => {
    const gone = /^font:([0-9a-f]{64})$/.exec(name);
    return gone ? t("replaceFonts.removedFile", { id: gone[1]!.slice(0, 8) }) : name;
  };

  const usesOf = (font: MissingFont): { kind: FontUseKind; names: string }[] => {
    const byKind = new Map<FontUseKind, FontUse[]>();
    for (const use of font.uses) byKind.set(use.kind, [...(byKind.get(use.kind) ?? []), use]);
    return [...byKind].map(([kind, uses]) => ({
      kind,
      names: [uses.slice(0, NAMED).map((use) => use.name).join(", "), uses.length > NAMED ? t("viewport.note.more", { count: uses.length - NAMED }) : ""]
        .filter(Boolean)
        .join(" "),
    }));
  };

  const replace = () => {
    if (!plan) return;
    const refused = onReplace(plan.operations, plan.changedLayers);
    if (refused === null) onClose();
    else setFault(refused);
  };

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("replaceFonts.title")}
      size="medium"
      actions={
        <>
          <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" data-autofocus="" onClick={onClose}>
            {t("fonts.close")}
          </button>
          <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" onClick={onManageFonts}>
            {t("fonts.manage")}
          </button>
          <button
            type="button"
            className="lh-button lh-button--primary lh-button--comfortable"
            // Not before the letters are read: they are said before the change.
            disabled={!plan || plan.operations.length === 0 || !lettersOf}
            onClick={replace}
          >
            {t("replaceFonts.apply")}
          </button>
        </>
      }
    >
      <div className="lh-fonts" data-testid="replace-fonts">
        {missing.length === 0 ? (
          <p className="lh-inspector-hint">{t("replaceFonts.none")}</p>
        ) : (
          <>
            <p className="lh-inspector-hint">{t("replaceFonts.intro")}</p>
            <ul className="lh-asset-list" aria-label={t("replaceFonts.title")}>
              {missing.map((font, index) => (
                <li key={font.name} className="lh-asset-card" data-missing-font={font.name}>
                  <strong className="lh-fonts-name">{nameOf(font.name)}</strong>
                  <p className="lh-asset-meta">
                    {usesOf(font).map((use) => (
                      <span key={use.kind} className="lh-fonts-use">
                        {t(USES[use.kind], { names: use.names })}
                      </span>
                    ))}
                  </p>
                  <label htmlFor={`${ids}-${index}`} className="lh-asset-meta">
                    {t("replaceFonts.with", { name: nameOf(font.name) })}
                  </label>
                  <select
                    id={`${ids}-${index}`}
                    className="lh-inspector-input lh-fonts-select"
                    value={chosen[font.name] ?? ""}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setFault(null);
                      setChosen((current) => ({ ...current, [font.name]: value }));
                    }}
                  >
                    <option value="">{t("replaceFonts.keep")}</option>
                    {families.map((family) => (
                      <option key={family} value={family}>
                        {family}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          </>
        )}
        {(document.library?.releases.length ?? 0) > 0 && missing.length > 0 ? <p className="lh-inspector-hint">{t("replaceFonts.releases")}</p> : null}
        <div role="status" data-testid="replace-fonts-summary">
          {plan ? (
            <>
              <p>{t("replaceFonts.changes", { count: plan.changedLayers })}</p>
              {plan.kept.map((use) => (
                <p key={`${use.kind} ${use.id} ${use.from}`} className="lh-library-warning">
                  {t(use.reason === "locked" ? "replaceFonts.stays.locked" : "replaceFonts.stays.default", { name: use.name, font: nameOf(use.from) })}
                </p>
              ))}
              {lacking.map((entry) => (
                <p key={entry.family} className="lh-library-warning">
                  {entry.unchecked
                    ? t("replaceFonts.unchecked", { family: entry.family })
                    : entry.boxes.length > 0
                      ? t("replaceFonts.boxes", { family: entry.family, letters: lettersText(entry.missing), boxes: lettersText(entry.boxes) })
                      : t("replaceFonts.lacks", { family: entry.family, letters: lettersText(entry.missing) })}
                </p>
              ))}
              {plan.uprightRanges > 0 ? <p className="lh-library-warning">{t("replaceFonts.upright", { count: plan.uprightRanges })}</p> : null}
            </>
          ) : null}
        </div>
        {fault ?? (planned && !planned.ok ? planned.error : null) ? (
          <p className="lh-field-error" role="alert">
            {fault ?? (planned && !planned.ok ? planned.error : null)}
          </p>
        ) : null}
      </div>
    </ConfirmDialog>
  );
};
