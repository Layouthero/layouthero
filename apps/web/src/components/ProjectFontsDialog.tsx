// V5-E02: the fonts of the project. A font file is added with the licence the user states, listed with the
// weights it really has, and removed only when nothing is drawn with it.
import * as React from "react";
import {
  LICENSE_NOT_STATED,
  MAX_LICENSE_CHARS,
  TEXT_LANGUAGES,
  documentCjkLanguage,
  documentHasCjkText,
  familyFaces,
  projectFamilies,
  type Document,
  type FontUses,
  type Operation,
  type ProjectFont,
} from "@layouthero/core";
import { hasSymbols } from "../canvas/symbolPicker.ts";
import { prepareProjectFont, type FontOrigin, type FontRefusal, type PreparedFont } from "../canvas/projectFontFile.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { GoogleFontsPicker, type DownloadedFont } from "./GoogleFontsPicker.tsx";
import { InstalledFontsPicker } from "./InstalledFontsPicker.tsx";

const REFUSALS: Record<FontRefusal, MessageKey> = {
  too_large: "fonts.err.tooLarge",
  format: "fonts.err.format",
  damaged: "fonts.err.damaged",
  unreadable: "fonts.err.unreadable",
  not_embeddable: "fonts.err.notEmbeddable",
  limit_files: "fonts.err.limitFiles",
  limit_bytes: "fonts.err.limitBytes",
  duplicate: "fonts.err.duplicate",
  same_weight: "fonts.err.sameWeight",
};

export type FontChange = { ok: true } | { ok: false; message: string; uses?: FontUses };

export interface ProjectFontsDialogProps {
  open: boolean;
  onClose: () => void;
  document: Document;
  /** Bytes of the stored project files by their SHA-256. */
  sizes: Readonly<Record<string, number>>;
  /** The characters of the chosen text layer, to try a typeface with. */
  sampleText?: string;
  /** Files dropped on the window, still to be looked at. */
  dropped: readonly File[];
  onDroppedTaken: () => void;
  /** Stores the file and puts it in the document; a message when it could not. */
  onAdd: (prepared: PreparedFont) => Promise<string | null>;
  onChange: (operation: Operation) => FontChange;
  /** Opens the symbols of a symbol font; absent when nothing can open them. */
  onShowSymbols?: (font: ProjectFont) => void;
  /** How many fonts the document names and does not have. */
  missing?: number;
  onReplaceMissing?: () => void;
}

/** A file that waits to be looked at; one of Google Fonts says where it came from. */
interface Waiting {
  file: { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };
  origin?: FontOrigin;
}

const weightsOf = (font: ProjectFont): string => (font.weight_range ? font.weight_range.join("–") : String(font.weight));

export const ProjectFontsDialog: React.FC<ProjectFontsDialogProps> = (props) => {
  const { open, onClose, document, sizes, sampleText, dropped, onDroppedTaken, onAdd, onChange, missing = 0, onReplaceMissing, onShowSymbols } = props;
  const { t, locale } = useI18n();
  const input = React.useRef<HTMLInputElement>(null);
  const ids = React.useId();
  const [waiting, setWaiting] = React.useState<readonly Waiting[]>([]);
  const [google, setGoogle] = React.useState(false);
  const [installed, setInstalled] = React.useState(false);
  const [pending, setPending] = React.useState<PreparedFont | null>(null);
  const [license, setLicense] = React.useState("");
  const [refusals, setRefusals] = React.useState<readonly string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [refusedRemoval, setRefusedRemoval] = React.useState<{ sha256: string; text: string } | null>(null);
  const latest = React.useRef({ document, sizes });
  latest.current = { document, sizes };

  const take = (files: readonly File[]) => {
    setRefusals([]);
    setWaiting((current) => [...current, ...files.map((file) => ({ file }))]);
  };

  React.useEffect(() => {
    if (!open || dropped.length === 0) return;
    take(dropped);
    onDroppedTaken();
  }, [open, dropped, onDroppedTaken]);

  // One file at a time: each is read, checked and then asked about.
  React.useEffect(() => {
    const next = waiting[0];
    if (!open || !next || pending || busy) return;
    const { file, origin } = next;
    setBusy(true);
    void (async () => {
      const made = await prepareProjectFont(latest.current.document, file, latest.current.sizes, origin).catch(
        () => ({ ok: false as const, reason: "damaged" as const, family: undefined }),
      );
      setWaiting((current) => current.slice(1));
      // Nothing is asked about a file whose licence is known, and the next one waits until this one is in the document.
      if (made.ok && (made.value.listed || origin)) {
        const fault = await onAdd(made.value);
        setBusy(false);
        if (fault !== null) setRefusals((current) => [...current, `${file.name}: ${fault}`]);
        return;
      }
      setBusy(false);
      if (made.ok) {
        setLicense("");
        setPending(made.value);
      } else {
        setRefusals((current) => [...current, `${file.name}: ${t(REFUSALS[made.reason], { family: made.family ?? "" })}`]);
      }
    })();
  }, [open, waiting, pending, busy, t, onAdd]);

  const downloaded = (files: DownloadedFont[], failures: string[]) => {
    setGoogle(false);
    setRefusals(failures);
    setWaiting((current) => [...current, ...files]);
  };

  const close = () => {
    setGoogle(false);
    setInstalled(false);
    setWaiting([]);
    setPending(null);
    setRefusals([]);
    setRefusedRemoval(null);
    onClose();
  };

  const add = async () => {
    if (!pending) return;
    setBusy(true);
    const stated = license.trim() || LICENSE_NOT_STATED;
    const fault = await onAdd({ ...pending, font: { ...pending.font, license: stated } });
    setBusy(false);
    setPending(null);
    if (fault !== null) setRefusals((current) => [...current, `${pending.font.name}: ${fault}`]);
  };

  const remove = (font: ProjectFont) => {
    const result = onChange({ kind: "RemoveProjectFont", sha256: font.sha256 });
    if (result.ok) {
      setRefusedRemoval(null);
      return;
    }
    const names = (list: FontUses["layers"]) => list.map((entry) => entry.name).join(", ");
    const text = result.uses
      ? [
          t("fonts.inUse", { family: font.family }),
          result.uses.layers.length > 0 ? t("fonts.inUse.layers", { names: names(result.uses.layers) }) : "",
          result.uses.styles.length > 0 ? t("fonts.inUse.styles", { names: names(result.uses.styles) }) : "",
        ]
          .filter(Boolean)
          .join(" ")
      : result.message;
    setRefusedRemoval({ sha256: font.sha256, text });
  };

  const state = (font: ProjectFont, value: string) => {
    if ((value.trim() || LICENSE_NOT_STATED) === font.license) return;
    const result = onChange({ kind: "SetProjectFontLicense", sha256: font.sha256, license: value });
    if (!result.ok) setRefusals([result.message]);
  };

  const families = projectFamilies(document.fonts);
  const licenseField = (id: string, value: string, extra: React.ComponentProps<"input">) => (
    <input id={id} className="lh-inspector-input" maxLength={MAX_LICENSE_CHARS} defaultValue={value} {...extra} />
  );

  const cjkShown = React.useMemo(
    () => open && (documentCjkLanguage(document) !== undefined || (document.manifest !== undefined && documentHasCjkText(document))),
    [open, document],
  );

  if (open && google && !pending) {
    return <GoogleFontsPicker fonts={document.fonts ?? []} sampleText={sampleText} onBack={() => setGoogle(false)} onClose={close} onDownloaded={downloaded} />;
  }

  // Outside both windows and at the same place next to each: the window of installed fonts opens the chooser
  // and closes, and a file input that went away with it would never hand the file over.
  const chooser = open ? (
    <input
      ref={input}
      type="file"
      accept=".ttf,.otf"
      multiple
      hidden
      data-testid="project-font-input"
      onChange={(event) => {
        take([...(event.currentTarget.files ?? [])]);
        event.currentTarget.value = "";
      }}
    />
  ) : null;

  if (open && installed && !pending) {
    return (
      <>
        {chooser}
        <InstalledFontsPicker
          document={document}
          sizes={sizes}
          onBack={() => setInstalled(false)}
          onClose={close}
          onAddFile={() => {
            setInstalled(false);
            input.current?.click();
          }}
          onAdd={onAdd}
        />
      </>
    );
  }

  return (
    <>
      {chooser}
      <ConfirmDialog
        open={open}
        onClose={close}
        title={pending ? t("fonts.add.title", { family: pending.font.family }) : t("fonts.title")}
        size="medium"
        actions={
          pending ? (
            <>
              <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" data-autofocus="" onClick={() => setPending(null)}>
                {t("fonts.cancel")}
              </button>
              <button type="button" className="lh-button lh-button--primary lh-button--comfortable" disabled={busy} onClick={() => void add()}>
                {t("fonts.add.confirm")}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" onClick={close}>
                {t("fonts.close")}
              </button>
              <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" disabled={busy} onClick={() => setGoogle(true)}>
                {t("fonts.google.title")}
              </button>
              <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" disabled={busy} onClick={() => setInstalled(true)}>
                {t("fonts.installed.title")}
              </button>
              <button type="button" className="lh-button lh-button--primary lh-button--comfortable" data-autofocus="" disabled={busy} onClick={() => input.current?.click()}>
                {t("fonts.addFile")}
              </button>
            </>
          )
        }
      >
        <div className="lh-fonts" data-testid="project-fonts">
          {refusals.length > 0 ? (
            <div role="alert">
              {refusals.map((text, index) => (
                <p key={index} className="lh-field-error">
                  {text}
                </p>
              ))}
            </div>
          ) : null}
          {!pending && cjkShown ? (
            <label className="lh-fonts-row">
              <span>{t("fonts.cjk")}</span>
              <select
                className="lh-inspector-input"
                aria-label={t("fonts.cjk")}
                value={documentCjkLanguage(document) ?? "off"}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  const result = onChange({ kind: "SetFallbackFonts", cjk: next === "off" ? null : (next as (typeof TEXT_LANGUAGES)[number]) });
                  setRefusals(result.ok ? [] : [result.message]);
                }}
              >
                <option value="off">{t("fonts.cjk.off")}</option>
                {TEXT_LANGUAGES.map((tag) => (
                  <option key={tag} value={tag}>
                    {t(`inspector.textLanguage.${tag}`)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {!pending && missing > 0 && onReplaceMissing ? (
            <div className="lh-fonts-row" data-testid="missing-fonts-notice">
              <p className="lh-library-warning">{t("replaceFonts.notice", { count: missing })}</p>
              <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" onClick={onReplaceMissing}>
                {t("replaceFonts.open")}
              </button>
            </div>
          ) : null}
          {pending ? (
            <>
              <p className="lh-asset-meta">
                {[pending.font.name, t("fonts.weight", { weight: weightsOf(pending.font) })].join(" · ")}
              </p>
              {pending.missingPolish && locale === "pl" ? (
                <p className="lh-library-warning" role="status">
                  {t("fonts.missingPolish", { letters: [...pending.missingPolish].join(" ") })}
                </p>
              ) : null}
              <label htmlFor={`${ids}-new`}>{t("fonts.license")}</label>
              {licenseField(`${ids}-new`, "", {
                "aria-describedby": `${ids}-hint`,
                onChange: (event) => setLicense(event.currentTarget.value),
                onKeyDown: (event) => {
                  if (event.key === "Enter") void add();
                },
              })}
              <p id={`${ids}-hint`} className="lh-inspector-hint">
                {t("fonts.license.hint")}
              </p>
            </>
          ) : families.length === 0 ? (
            <p className="lh-inspector-hint">{t("fonts.empty")}</p>
          ) : (
            <ul className="lh-asset-list" aria-label={t("fonts.title")}>
              {families.flatMap(({ fonts }) =>
                fonts.map((font) => (
                  <li key={font.sha256} className="lh-asset-card" data-project-font={font.sha256}>
                    <div className="lh-fonts-row">
                      <strong className="lh-fonts-name">{font.family}</strong>
                      {onShowSymbols && hasSymbols(font) ? (
                        <button
                          type="button"
                          className="lh-button lh-button--ghost lh-button--compact"
                          onClick={() => onShowSymbols(font)}
                        >
                          {t("symbols.show")}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="lh-button lh-button--ghost lh-button--compact"
                        aria-label={t("fonts.remove.named", { family: font.family, weight: weightsOf(font) })}
                        onClick={() => remove(font)}
                      >
                        {t("fonts.remove")}
                      </button>
                    </div>
                    <p className="lh-asset-meta">
                      {[
                        font.weight_range
                          ? t("fonts.weight", { weight: weightsOf(font) })
                          : familyFaces(font.family, [font])[0]!.style,
                        font.name,
                        font.source.kind === "google_fonts" ? t("fonts.google.title") : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <label htmlFor={`${ids}-${font.sha256}`} className="lh-asset-meta">
                      {t("fonts.license")}
                    </label>
                    {licenseField(`${ids}-${font.sha256}`, font.license === LICENSE_NOT_STATED ? "" : font.license, {
                      key: font.license,
                      placeholder: t("fonts.license.notStated"),
                      onBlur: (event) => state(font, event.currentTarget.value),
                      onKeyDown: (event) => {
                        if (event.key === "Enter") state(font, event.currentTarget.value);
                      },
                    })}
                    {refusedRemoval?.sha256 === font.sha256 ? (
                      <p className="lh-field-error" role="alert">
                        {refusedRemoval.text}
                      </p>
                    ) : null}
                  </li>
                )),
              )}
            </ul>
          )}
          {waiting.length > 0 || busy ? (
            <p className="lh-asset-meta" role="status">
              {t("fonts.reading")}
            </p>
          ) : null}
        </div>
      </ConfirmDialog>
    </>
  );
};
