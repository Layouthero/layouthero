import * as React from "react";
import { createPortal } from "react-dom";
import type { SupportCategory } from "@layouthero/provider";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { downloadText } from "./downloadText";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { keptCrashReports, withdrawCrashConsent } from "./crashDiagnostics";
import { buildSupportFile, mentionsPrivateProject, SECURITY_POLICY_URL, SUPPORT_CATEGORIES } from "./supportForm";

const CATEGORY_LABEL: Record<SupportCategory, MessageKey> = {
  crash: "supportForm.category.crash",
  file_loss: "supportForm.category.fileLoss",
  suggestion: "supportForm.category.suggestion",
  security_private: "supportForm.category.security",
};

/** GO11: separates crashes, lost files, suggestions and private security reports. Saves a file only. */
export function SupportDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const id = React.useId();
  const [category, setCategory] = React.useState<SupportCategory>("crash");
  const [description, setDescription] = React.useState("");
  const [confirmedNoProject, setConfirmedNoProject] = React.useState(false);
  const [preview, setPreview] = React.useState<{ text: string; fileName: string } | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [kept, setKept] = React.useState(() => keptCrashReports().length);
  const [withdrawn, setWithdrawn] = React.useState<boolean | null>(null);
  const revision = React.useRef(0);

  const risky = mentionsPrivateProject(description);
  const blocked = description.trim().length === 0 || (risky && !confirmedNoProject);
  // Any change makes the preview stale: what is saved is always what is on screen.
  const changed = () => {
    revision.current += 1;
    setPreview(null);
    setSaved(false);
  };
  const show = async () => {
    const asked = revision.current;
    const built = await buildSupportFile(category, description);
    if (asked === revision.current) setPreview(built);
  };
  const save = () => {
    if (!preview || blocked) return;
    downloadText(preview.fileName, preview.text, "application/json");
    setSaved(true);
  };

  return createPortal(
    <ConfirmDialog
      open
      size="medium"
      onClose={onClose}
      title={t("supportForm.title")}
      actions={
        <>
          {kept > 0 ? (
            <Button
              variant="danger"
              onClick={() => {
                setWithdrawn(withdrawCrashConsent());
                setKept(keptCrashReports().length);
                changed();
              }}
            >
              {t("crash.withdraw", { count: kept })}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            {t("crash.close")}
          </Button>
          <Button variant="ghost" disabled={blocked} onClick={() => void show()}>
            {t("supportForm.preview")}
          </Button>
          <Button variant="primary" disabled={blocked || !preview} onClick={save}>
            {t("supportForm.save")}
          </Button>
        </>
      }
    >
      <p>{t("supportForm.notSent")}</p>
      <div className="lh-field">
        <label htmlFor={`${id}-category`}>{t("supportForm.category")}</label>
        <select
          id={`${id}-category`}
          data-autofocus
          value={category}
          onChange={(event) => {
            setCategory(event.target.value as SupportCategory);
            changed();
          }}
        >
          {SUPPORT_CATEGORIES.map((entry) => (
            <option key={entry} value={entry}>
              {t(CATEGORY_LABEL[entry])}
            </option>
          ))}
        </select>
      </div>
      {category === "security_private" ? (
        <p>
          {t("supportForm.securityHint")}{" "}
          <a href={SECURITY_POLICY_URL} target="_blank" rel="noopener noreferrer">
            {t("supportForm.securityLink")}
          </a>
        </p>
      ) : null}
      {category === "crash" ? <p>{kept > 0 ? t("supportForm.crashAttached") : t("supportForm.crashNone")}</p> : null}
      <p id={`${id}-warning`}>{t("supportForm.privacyWarning")}</p>
      <div className="lh-field">
        <label htmlFor={`${id}-description`}>{t("supportForm.description")}</label>
        <textarea
          id={`${id}-description`}
          rows={5}
          aria-describedby={`${id}-warning`}
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
            setConfirmedNoProject(false);
            changed();
          }}
        />
      </div>
      {risky ? (
        <>
          <p className="lh-alert lh-alert--error" role="alert" data-testid="support-private-warning">
            {t("supportForm.looksPrivate")}
          </p>
          <label className="lh-checkbox-row">
            <input type="checkbox" checked={confirmedNoProject} onChange={(event) => setConfirmedNoProject(event.target.checked)} />
            <span>{t("supportForm.confirmNoProject")}</span>
          </label>
        </>
      ) : null}
      {preview ? (
        <pre className="lh-support-preview" tabIndex={0} aria-label={t("supportForm.previewLabel")} data-testid="support-preview">
          {preview.text}
        </pre>
      ) : null}
      <p role="status" data-testid="support-status">
        {saved && preview ? t("supportForm.saved", { file: preview.fileName }) : null}
        {withdrawn === true ? t("crash.withdrawn") : null}
        {withdrawn === false ? t("crash.withdrawFailed") : null}
      </p>
    </ConfirmDialog>,
    document.body,
  );
}
