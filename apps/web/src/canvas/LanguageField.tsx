// The language of the project and of one page (`export.reading.1`), shown while nothing is selected. A language
// that nobody chose is shown as the guess the export would write.
import * as React from "react";
import { MAX_LANGUAGE_TAG, languageError, type Document, type Page } from "@layouthero/core";
import { guessedLanguage } from "@layouthero/export";
import { useI18n } from "../i18n/index.ts";
import { DraftText } from "./ReadingField.tsx";
import type { NodeCommandResult } from "./nodeCommand.ts";

/** The languages the inspector offers; the site-checks fix uses the same list. */
export const COMMON_LANGUAGES = [
  "en", "pl", "cs", "sk", "de", "fr", "es", "it", "pt", "pt-BR", "nl", "sv", "da", "nb", "fi", "hu", "ro", "bg", "hr", "sl",
  "lt", "lv", "et", "el", "uk", "ru", "tr", "ar", "he", "hi", "vi", "id", "ja", "ko", "zh-Hans", "zh-Hant",
];
const OTHER = "other";

/** A tag in words, `Polish (pl)`; the tag alone where the browser knows no name. */
export function namesIn(locale: string): (tag: string) => string {
  const names = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames([locale], { type: "language" }) : null;
  return (tag) => {
    let name: string | undefined;
    try {
      name = names?.of(tag);
    } catch {
      // A tag the browser does not read; it stands as written.
    }
    return name && name !== tag ? `${name.charAt(0).toLocaleUpperCase(locale)}${name.slice(1)} (${tag})` : tag;
  };
}

const LanguageChoice: React.FC<{
  label: string;
  /** What the empty choice says. */
  none: string;
  value: string | undefined;
  field: string;
  named: (tag: string) => string;
  onChange: (language: string | null) => void;
}> = ({ label, none, value, field, named, onChange }) => {
  const { t } = useI18n();
  const [typing, setTyping] = React.useState(false);
  const [wrong, setWrong] = React.useState(false);
  const errorId = React.useId();
  const list = React.useRef<HTMLSelectElement>(null);
  // A code entered with Enter takes its field away: the keyboard goes back to the list that holds it now.
  const [back, setBack] = React.useState(false);
  React.useEffect(() => {
    if (!back) return;
    list.current?.focus();
    setBack(false);
  }, [back]);
  const listed = value === undefined || COMMON_LANGUAGES.includes(value) ? COMMON_LANGUAGES : [value, ...COMMON_LANGUAGES];
  return (
    <>
      <label className="lh-element-row">
        <span>{label}</span>
        <select
          ref={list}
          className="lh-inspector-input"
          data-field={field}
          value={typing ? OTHER : (value ?? "")}
          onChange={(event) => {
            const next = event.currentTarget.value;
            setWrong(false);
            setTyping(next === OTHER);
            if (next !== OTHER) onChange(next || null);
          }}
        >
          <option value="">{none}</option>
          {listed.map((tag) => (
            <option key={tag} value={tag}>{named(tag)}</option>
          ))}
          <option value={OTHER}>{t("language.other")}</option>
        </select>
      </label>
      {typing ? (
        <label className="lh-element-row">
          <span>{t("language.code")}</span>
          <DraftText
            data-field={`${field}-code`}
            maxLength={MAX_LANGUAGE_TAG}
            disabled={false}
            value=""
            placeholder="pt-BR"
            onCommit={(code) => {
              const tag = code.trim();
              const refused = languageError(tag, "language") !== null;
              setWrong(refused);
              if (refused) return;
              setBack(window.document.activeElement?.getAttribute("data-field") === `${field}-code`);
              setTyping(false);
              onChange(tag);
            }}
          />
        </label>
      ) : null}
      {wrong ? <p className="lh-inspector-status lh-inspector-status--error" role="alert" id={errorId}>{t("language.wrong")}</p> : null}
    </>
  );
};

export const LanguageField: React.FC<{
  document: Document;
  page: Page;
  apply: (built: NodeCommandResult) => boolean;
}> = ({ document, page, apply }) => {
  const { t, locale } = useI18n();
  const named = React.useMemo(() => namesIn(locale), [locale]);
  const project = document.manifest.language;
  const guess = React.useMemo(() => ({ project: guessedLanguage(document), page: guessedLanguage(document, page.id.value) }), [document, page.id.value]);
  const set = (language: string | null, onPage: boolean) => {
    if ((language ?? undefined) === (onPage ? page.language : project)) return;
    apply({
      ok: true,
      batch: {
        expected_revision: document.manifest.revision,
        operations: [{ kind: "SetLanguage", ...(onPage ? { page_id: page.id } : {}), language }],
      },
    });
  };
  return (
    <div className="lh-language" data-testid="language-field">
      <LanguageChoice field="project-language" label={t("language.project")} value={project} named={named}
        none={t("language.guessed", { name: named(guess.project) })} onChange={(language) => set(language, false)} />
      <LanguageChoice key={page.id.value} field="page-language" label={t("language.page")} value={page.language} named={named}
        none={project === undefined ? t("language.guessed", { name: named(guess.page) }) : t("language.asProject", { name: named(project) })}
        onChange={(language) => set(language, true)} />
      <p className="lh-inspector-hint">{t("language.hint")}</p>
    </div>
  );
};
