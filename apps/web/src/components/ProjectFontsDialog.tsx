// V5-E02: the fonts of the project. A font file is added with the licence the user states, listed with the
// weights it really has, and removed only when nothing is drawn with it.
import * as React from "react";
import {
  LICENSE_NOT_STATED,
  MAX_LICENSE_CHARS,
  familyFaces,
  projectFamilies,
  type Document,
  type FontUses,
  type Operation,
  type ProjectFont,
} from "@layouthero/core";
import { prepareProjectFont, type FontRefusal, type PreparedFont } from "../canvas/projectFontFile.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

const REFUSALS: Record<FontRefusal, MessageKey> = {
  too_large: "fonts.err.tooLarge",
  format: "fonts.err.format",
  damaged: "fonts.err.damaged",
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
  /** Files dropped on the window, still to be looked at. */
  dropped: readonly File[];
  onDroppedTaken: () => void;
  /** Stores the file and puts it in the document; a message when it could not. */
  onAdd: (prepared: PreparedFont) => Promise<string | null>;
  onChange: (operation: Operation) => FontChange;
}

const weightsOf = (font: ProjectFont): string => (font.weight_range ? font.weight_range.join("–") : String(font.weight));

export const ProjectFontsDialog: React.FC<ProjectFontsDialogProps> = (props) => {
  const { open, onClose, document, sizes, dropped, onDroppedTaken, onAdd, onChange } = props;
  const { t, locale } = useI18n();
  const input = React.useRef<HTMLInputElement>(null);
  const ids = React.useId();
  const [waiting, setWaiting] = React.useState<readonly File[]>([]);
  const [pending, setPending] = React.useState<PreparedFont | null>(null);
  const [license, setLicense] = React.useState("");
  const [refusals, setRefusals] = React.useState<readonly string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [refusedRemoval, setRefusedRemoval] = React.useState<{ sha256: string; text: string } | null>(null);
  const latest = React.useRef({ document, sizes });
  latest.current = { document, sizes };

  const take = (files: readonly File[]) => {
    setRefusals([]);
    setWaiting((current) => [...current, ...files]);
  };

  React.useEffect(() => {
    if (!open || dropped.length === 0) return;
    take(dropped);
    onDroppedTaken();
  }, [open, dropped, onDroppedTaken]);

  // One file at a time: each is read, checked and then asked about.
  React.useEffect(() => {
    const file = waiting[0];
    if (!open || !file || pending || busy) return;
    setBusy(true);
    void (async () => {
      const made = await prepareProjectFont(latest.current.document, file, latest.current.sizes).catch(
        () => ({ ok: false as const, reason: "damaged" as const, family: undefined }),
      );
      setWaiting((current) => current.slice(1));
      setBusy(false);
      if (made.ok && made.value.listed) {
        const fault = await onAdd(made.value);
        if (fault !== null) setRefusals((current) => [...current, `${file.name}: ${fault}`]);
      } else if (made.ok) {
        setLicense("");
        setPending(made.value);
      } else {
        setRefusals((current) => [...current, `${file.name}: ${t(REFUSALS[made.reason], { family: made.family ?? "" })}`]);
      }
    })();
  }, [open, waiting, pending, busy, t, onAdd]);

  const close = () => {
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

  return (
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
            <button type="button" className="lh-button lh-button--primary lh-button--comfortable" data-autofocus="" disabled={busy} onClick={() => input.current?.click()}>
              {t("fonts.addFile")}
            </button>
          </>
        )
      }
    >
      <div className="lh-fonts" data-testid="project-fonts">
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
        {refusals.length > 0 ? (
          <div role="alert">
            {refusals.map((text, index) => (
              <p key={index} className="lh-field-error">
                {text}
              </p>
            ))}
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
                    ].join(" · ")}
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
  );
};
