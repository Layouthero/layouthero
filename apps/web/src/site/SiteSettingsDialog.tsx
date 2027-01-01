// V5-W03, "Site settings": what the whole website says to search engines. One save is one `SetSite`.
import * as React from "react";
import { MAX_SITE_FILES, normalizedSiteUrl, siteFileByteLength, siteUrlError, type Document, type OperationSetSite } from "@layouthero/core";
import { formatBytes } from "../components/formatBytes.ts";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { useI18n } from "../i18n/index.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { FileButton, usePictureUrl } from "./fields.tsx";
import { SiteFileDialog } from "./SiteFileDialog.tsx";
import { pickIcon } from "./pickPicture.ts";
import { pictureDraftOf, siteBatch, type PictureDraft, type SiteApply, type SiteAssets } from "./siteFields.ts";

export interface SiteSettingsDialogProps {
  open: boolean;
  document: Document;
  assets: SiteAssets;
  onApply: SiteApply;
  onClose: () => void;
}

export const SiteSettingsDialog: React.FC<SiteSettingsDialogProps> = (props) => (props.open ? <Form {...props} /> : null);

const Form: React.FC<SiteSettingsDialogProps> = ({ document, assets, onApply, onClose }) => {
  const { t, locale } = useI18n();
  const ids = React.useId();
  const stored = document.manifest.site ?? {};
  const iconRef = stored.icon?.asset_ref ?? "";
  const files = stored.files ?? [];
  const atFileLimit = files.length >= MAX_SITE_FILES;
  // Each draft belongs to the value it was typed over: a change from outside starts that field again.
  const [address, setAddress] = useStateOf(stored.url ?? "", stored.url ?? "");
  const [icon, setIcon] = useStateOf<PictureDraft>(iconRef, pictureDraftOf(stored.icon));
  const [hidden, setHidden] = useStateOf(stored.hidden === true, stored.hidden === true);
  // `address` when it is the address that was refused: the field says so too.
  const [error, setError] = React.useState<{ text: string; address?: true } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [editingFile, setEditingFile] = React.useState<string | null>(null);
  const [deletingPath, setDeletingPath] = React.useState<string | null>(null);
  const addFileRef = React.useRef<HTMLButtonElement>(null);
  const deletingFile = deletingPath === null ? undefined : files.find((file) => file.path.toLowerCase() === deletingPath.toLowerCase());
  React.useEffect(() => {
    if (deletingPath !== null && !deletingFile) setDeletingPath(null);
  }, [deletingPath, deletingFile]);
  const iconUrl = usePictureUrl(assets, icon.kind === "asset" ? icon.ref : null, icon.kind === "file" ? icon.file : undefined);
  const latest = React.useRef(document);
  latest.current = document;
  const confirmDeleteFile = () => {
    if (!deletingFile) return;
    const result = onApply(siteBatch(latest.current, [{ kind: "DeleteSiteFile", path: deletingFile.path }]));
    setDeletingPath(null);
    if (!result.ok) return setError({ text: commandErrorText(result.error) });
    requestAnimationFrame(() => addFileRef.current?.focus());
  };
  // A window closed while its file is being stored changes nothing.
  const open = React.useRef(true);
  React.useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const chooseIcon = async (file: File) => {
    const picked = await pickIcon(file, locale);
    if (!picked.ok) return setError({ text: picked.message });
    setError(null);
    setIcon({ kind: "file", file: picked.file });
  };
  const typed = normalizedSiteUrl(address.trim());
  const folder = siteUrlError(typed) === null && typed.slice("https://".length).includes("/");

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const patch: OperationSetSite["patch"] = {};
    if (typed !== (stored.url ?? "")) patch.url = address.trim() || null;
    if (icon.kind === "file") {
      setBusy(true);
      const kept = await assets.save({ bytes: icon.file.bytes, mimeType: icon.file.mimeType });
      if (!open.current) return;
      setBusy(false);
      if (!kept.ok) return setError({ text: storageErrorMessage(kept.error) });
      if (kept.value.sha256 !== iconRef) patch.icon = { asset_ref: kept.value.sha256 };
    } else if (icon.kind === "none" && iconRef) patch.icon = null;
    if (hidden !== (stored.hidden === true)) patch.hidden = hidden;
    if (Object.keys(patch).length === 0) return onClose();
    const result = onApply(siteBatch(latest.current, [{ kind: "SetSite", patch }]));
    if (!result.ok) {
      const developer = (result.error.details as { developerMessage?: string } | undefined)?.developerMessage ?? result.error.message;
      return setError({ text: commandErrorText(result.error), ...(developer.startsWith("manifest.site.url") ? { address: true } : {}) });
    }
    onClose();
  };

  const form = `${ids}-form`;
  return (
    <>
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("siteSettings.title")}
      size="medium"
      actions={
        <>
          <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" onClick={onClose}>{t("siteFields.cancel")}</button>
          <button type="submit" form={form} className="lh-button lh-button--primary lh-button--comfortable" disabled={busy}>{t("siteFields.save")}</button>
        </>
      }
    >
      <form id={form} className="lh-site-form" noValidate onSubmit={(event) => void save(event)}>
        {error ? <p id={`${ids}-error`} className="lh-field-error" role="alert">{error.text}</p> : null}
        <div className="lh-field">
          <label htmlFor={`${ids}-address`}>{t("siteSettings.address")}</label>
          <input id={`${ids}-address`} data-autofocus="" type="url" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} value={address} placeholder="https://example.com" aria-describedby={error?.address ? `${ids}-error ${ids}-address-hint` : `${ids}-address-hint`} aria-invalid={error?.address} onChange={(event) => { setAddress(event.currentTarget.value); setError(null); }} />
          <p id={`${ids}-address-hint`} className="lh-inspector-hint">{t("siteSettings.address.hint")}</p>
          {!stored.url && address.trim() !== "" ? <p className="lh-inspector-hint" role="status">{t("siteSettings.address.writes")}</p> : null}
          {folder ? <p className="lh-inspector-hint" role="status">{t("siteSettings.address.folder")}</p> : null}
        </div>
        <div className="lh-field" role="group" aria-labelledby={`${ids}-icon`}>
          <span id={`${ids}-icon`} className="lh-site-label">{t("siteSettings.icon")}</span>
          <div className="lh-site-row">
            {iconUrl ? [16, 32].map((size) => <img key={size} className="lh-site-icon" src={iconUrl} width={size} height={size} alt={t("siteSettings.icon.preview", { size })} />) : null}
            <FileButton accept="image/png,image/svg+xml" label={t("siteSettings.icon.choose")} onFile={(file) => void chooseIcon(file)} />
            {icon.kind !== "none" ? <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" onClick={() => setIcon({ kind: "none" })}>{t("siteSettings.icon.remove")}</button> : null}
          </div>
        </div>
        <div className="lh-field" role="group" aria-labelledby={`${ids}-files`}>
          <span id={`${ids}-files`} className="lh-site-label">{t("siteSettings.files")}</span>
          <p id={`${ids}-files-hint`} className="lh-inspector-hint">{t("siteSettings.files.hint")}</p>
          {files.length > 0 ? (
            <ul className="lh-site-files">
              {files.map((file) => (
                <li key={file.path} className="lh-site-file">
                  <span className="lh-site-file-path" title={file.path}>{file.path}</span>
                  <span className="lh-site-file-size">{formatBytes(siteFileByteLength(file.text), locale)}</span>
                  <span className="lh-site-file-actions">
                    <button type="button" className="lh-button lh-button--ghost lh-button--compact" aria-label={t("siteSettings.files.editAria", { path: file.path })} onClick={() => setEditingFile(file.path)}>{t("siteSettings.files.edit")}</button>
                    <button type="button" className="lh-button lh-button--ghost lh-button--compact" aria-label={t("siteSettings.files.deleteAria", { path: file.path })} onClick={() => setDeletingPath(file.path)}>{t("siteSettings.files.delete")}</button>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="lh-site-row">
            <button ref={addFileRef} type="button" className="lh-button lh-button--ghost lh-button--comfortable" disabled={atFileLimit} aria-describedby={atFileLimit ? `${ids}-files-limit` : `${ids}-files-hint`} onClick={() => setEditingFile("")}>{t("siteSettings.files.add")}</button>
          </div>
          {atFileLimit ? <p id={`${ids}-files-limit`} className="lh-inspector-hint">{t("siteSettings.files.limit", { max: MAX_SITE_FILES })}</p> : null}
        </div>
        <div>
          <label className="lh-site-check">
            <input type="checkbox" checked={hidden} aria-describedby={`${ids}-hidden-hint`} onChange={(event) => setHidden(event.currentTarget.checked)} />
            <span>{t("siteSettings.hidden")}</span>
          </label>
          <p id={`${ids}-hidden-hint`} className="lh-inspector-hint">{t("siteSettings.hidden.hint")}</p>
        </div>
      </form>
    </ConfirmDialog>
    <SiteFileDialog editingPath={editingFile} document={document} onApply={onApply} onClose={() => setEditingFile(null)} />
    <ConfirmDialog
      open={deletingFile !== undefined}
      onClose={() => setDeletingPath(null)}
      title={t("siteSettings.files.deleteTitle", { path: deletingFile?.path ?? "" })}
      tone="danger"
      actions={
        <>
          <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" data-autofocus="" onClick={() => setDeletingPath(null)}>{t("siteFields.cancel")}</button>
          <button type="button" className="lh-button lh-button--danger lh-button--comfortable" onClick={confirmDeleteFile}>{t("siteSettings.files.delete")}</button>
        </>
      }
    >
      <p>{t("siteSettings.files.deleteBody")}</p>
    </ConfirmDialog>
  </>
  );
};
