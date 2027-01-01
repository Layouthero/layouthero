// V5-W03, "Page settings": how one page is found and shown when shared. One save is one `SetPageWeb`.
import * as React from "react";
import { MAX_WEB_DESCRIPTION_CHARS, MAX_WEB_PATH_CHARS, MAX_WEB_TITLE_CHARS, charLength, parseId, reservedWebPath, webPathShapeError, type Document, type OperationSetPageWeb, type Page } from "@layouthero/core";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { FileButton, usePictureUrl } from "./fields.tsx";
import { FramePreview } from "./FramePreview.tsx";
import { pickSocialPicture } from "./pickPicture.ts";
import { hasPublishedNames, pageFileNames, pictureDraftOf, pictureFrames, privateLayers, siteBatch, titleToday, type PictureDraft, type SiteApply, type SiteAssets } from "./siteFields.ts";

export interface PageSettingsDialogProps {
  /** The page whose settings are open; null when the window is closed. */
  pageId: string | null;
  document: Document;
  assets: SiteAssets;
  onApply: SiteApply;
  onClose: () => void;
  onOpenSiteSettings: () => void;
}

export const PageSettingsDialog: React.FC<PageSettingsDialogProps> = (props) => {
  const page = props.document.manifest.pages.find((item) => item.id.value === props.pageId);
  // A page taken away from outside closes its window: an undo must not bring the window back with it.
  const gone = props.pageId !== null && !page;
  const close = React.useRef(props.onClose);
  close.current = props.onClose;
  React.useEffect(() => {
    if (gone) close.current();
  }, [gone]);
  return page ? <Form key={page.id.value} {...props} page={page} /> : null;
};

const Form: React.FC<PageSettingsDialogProps & { page: Page }> = ({ page, document, assets, onApply, onClose, onOpenSiteSettings }) => {
  const { t, locale } = useI18n();
  const ids = React.useId();
  const stored = page.web ?? {};
  const pages = document.manifest.pages;
  const home = pages[0]?.id.value === page.id.value;
  const imageKey = JSON.stringify(stored.image ?? null);
  // Each draft belongs to the value it was typed over: a change from outside starts that field again.
  const [name, setName] = useStateOf(stored.title ?? "", stored.title ?? "");
  const [description, setDescription] = useStateOf(stored.description ?? "", stored.description ?? "");
  const [path, setPath] = useStateOf(stored.path ?? "", stored.path ?? "");
  const [picture, setPicture] = useStateOf<PictureDraft>(imageKey, pictureDraftOf(stored.image));
  const [hidden, setHidden] = useStateOf(stored.hidden === true, stored.hidden === true);
  // `path` when it is the address name that was refused: the field says so too.
  const [error, setError] = React.useState<{ text: string; path?: true } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const withheld = React.useMemo(() => privateLayers(document), [document]);
  const frames = pictureFrames(page, withheld);
  // The chosen frame, wherever it is: one chosen earlier may have become private, moved or been taken away since.
  const chosen = picture.kind === "frame" ? pages.flatMap((item) => item.nodes.map((node) => ({ node, pageId: item.id.value }))).find(({ node }) => node.id.value === picture.id) : undefined;
  const chosenPrivate = chosen !== undefined && withheld.has(chosen.node.id.value);
  const chosenGone = picture.kind === "frame" && !chosen;
  // The file as it is named now, and as it would be with what is typed.
  const index = pages.indexOf(page);
  const fileNow = pageFileNames(pages)[index]!;
  // A name that will be refused moves nothing.
  const taken = pages.some((item) => item !== page && item.web?.path?.toLowerCase() === path.toLowerCase());
  const refused = path !== "" && (webPathShapeError(path) !== null || reservedWebPath(path) || taken);
  const fileNext = home || refused ? fileNow : pageFileNames(pages.map((item) => (item === page ? { ...item, web: { ...stored, path: path || undefined } } : item)))[index]!;
  const pictureUrl = usePictureUrl(assets, picture.kind === "asset" ? picture.ref : null, picture.kind === "file" ? picture.file : undefined);
  const latest = React.useRef(document);
  latest.current = document;
  // A window closed while its file is being stored changes nothing.
  const open = React.useRef(true);
  React.useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const chooseFile = async (file: File) => {
    const picked = await pickSocialPicture(file, locale);
    if (!picked.ok) return setError({ text: picked.message });
    setError(null);
    setPicture({ kind: "file", file: picked.file });
  };
  const nameTooLong = charLength(name.trim()) > MAX_WEB_TITLE_CHARS;
  const descriptionTooLong = charLength(description.trim()) > MAX_WEB_DESCRIPTION_CHARS;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const patch: OperationSetPageWeb["patch"] = {};
    if (name.trim() !== (stored.title ?? "")) patch.title = name.trim() || null;
    if (description.trim() !== (stored.description ?? "")) patch.description = description.trim() || null;
    if (!home && path !== (stored.path ?? "")) patch.path = path || null;
    if (hidden !== (stored.hidden === true)) patch.hidden = hidden;
    let image: OperationSetPageWeb["patch"]["image"];
    if (picture.kind === "frame") image = { node_id: parseId(picture.id) };
    else if (picture.kind === "asset") image = { asset_ref: picture.ref };
    else if (picture.kind === "none") image = null;
    if (picture.kind === "file") {
      setBusy(true);
      const kept = await assets.save({ bytes: picture.file.bytes, mimeType: picture.file.mimeType });
      if (!open.current) return;
      setBusy(false);
      if (!kept.ok) return setError({ text: storageErrorMessage(kept.error) });
      image = { asset_ref: kept.value.sha256 };
    }
    if (JSON.stringify(image ?? null) !== imageKey) patch.image = image;
    if (Object.keys(patch).length === 0) return onClose();
    const result = onApply(siteBatch(latest.current, [{ kind: "SetPageWeb", id: page.id, patch }]));
    if (!result.ok) {
      const developer = (result.error.details as { developerMessage?: string } | undefined)?.developerMessage ?? result.error.message;
      return setError({ text: commandErrorText(result.error), ...(developer.startsWith("web.path") ? { path: true } : {}) });
    }
    onClose();
  };

  const form = `${ids}-form`;
  const tooLong = (max: number) => <p className="lh-field-error">{t("siteFields.tooLong", { max })}</p>;
  const pictureValue = picture.kind === "frame" ? `frame:${picture.id}` : picture.kind === "none" ? "none" : "file";
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("pageSettings.title")}
      size="medium"
      actions={
        <>
          <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" onClick={onClose}>{t("siteFields.cancel")}</button>
          <button type="submit" form={form} className="lh-button lh-button--primary lh-button--comfortable" disabled={busy || nameTooLong || descriptionTooLong}>{t("siteFields.save")}</button>
        </>
      }
    >
      <form id={form} className="lh-site-form" noValidate onSubmit={(event) => void save(event)}>
        {error ? <p id={`${ids}-error`} className="lh-field-error" role="alert">{error.text}</p> : null}
        <div className="lh-field">
          <label htmlFor={`${ids}-title`}>{t("pageSettings.name")}</label>
          <input id={`${ids}-title`} data-autofocus="" type="text" autoComplete="off" dir="auto" value={name} placeholder={titleToday(document, page.id.value)} aria-describedby={`${ids}-title-hint`} aria-invalid={nameTooLong || undefined} onChange={(event) => setName(event.currentTarget.value)} />
          {nameTooLong ? tooLong(MAX_WEB_TITLE_CHARS) : null}
          <p id={`${ids}-title-hint`} className="lh-inspector-hint">{t("pageSettings.name.hint")}</p>
        </div>
        <div className="lh-field">
          <label htmlFor={`${ids}-description`}>{t("pageSettings.description")}</label>
          <textarea id={`${ids}-description`} dir="auto" rows={3} value={description} aria-describedby={`${ids}-count`} aria-invalid={descriptionTooLong || undefined} onChange={(event) => setDescription(event.currentTarget.value.replace(/[\r\n\t]+/g, " "))} />
          {descriptionTooLong ? tooLong(MAX_WEB_DESCRIPTION_CHARS) : null}
          <p id={`${ids}-count`} className="lh-inspector-hint lh-site-count">{`${formatLocaleNumber(charLength(description), locale)} / ${formatLocaleNumber(MAX_WEB_DESCRIPTION_CHARS, locale)}`}</p>
        </div>
        <div className="lh-field">
          <label htmlFor={`${ids}-path`}>{t("pageSettings.path")}</label>
          <input id={`${ids}-path`} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={MAX_WEB_PATH_CHARS} readOnly={home} value={home ? "index" : path} placeholder={fileNow} aria-describedby={error?.path ? `${ids}-error ${ids}-path-hint` : `${ids}-path-hint`} aria-invalid={error?.path} onChange={(event) => { setPath(event.currentTarget.value); setError(null); }} />
          <p id={`${ids}-path-hint`} className="lh-inspector-hint">{t(home ? "pageSettings.path.home" : "pageSettings.path.hint")}</p>
          {hasPublishedNames(document) && fileNext !== fileNow && !error?.path ? <p className="lh-inspector-hint" role="status">{t("pageSettings.path.moves", { from: `${fileNow}.html`, to: `${fileNext}.html` })}</p> : null}
        </div>
        <div className="lh-field">
          <label htmlFor={`${ids}-picture`}>{t("pageSettings.picture")}</label>
          <div className="lh-site-row">
            <select
              id={`${ids}-picture`}
              value={pictureValue}
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (value === "none") setPicture({ kind: "none" });
                else if (value.startsWith("frame:")) setPicture({ kind: "frame", id: value.slice("frame:".length) });
              }}
            >
              <option value="none">{t("pageSettings.picture.none")}</option>
              {picture.kind === "asset" ? <option value="file">{t("pageSettings.picture.stored")}</option> : null}
              {picture.kind === "file" ? <option value="file">{t("pageSettings.picture.file", { name: picture.file.name })}</option> : null}
              {picture.kind === "frame" && !frames.some((frame) => frame.id === picture.id) ? (
                <option value={pictureValue} disabled={chosenPrivate || chosenGone}>
                  {!chosen ? t("pageSettings.picture.gone") : chosenPrivate ? t("pageSettings.picture.private", { name: chosen.node.name }) : chosen.node.name}
                </option>
              ) : null}
              <optgroup label={t("pageSettings.picture.frames")}>
                {frames.map((frame) => <option key={frame.id} value={`frame:${frame.id}`}>{layerLabel(frame.name)}</option>)}
              </optgroup>
            </select>
            <FileButton accept="image/png,image/jpeg" label={t("pageSettings.picture.choose")} onFile={(file) => void chooseFile(file)} />
          </div>
          {document.manifest.site?.url === undefined ? (
            <div className="lh-site-row">
              <p className="lh-inspector-hint">{t("pageSettings.picture.needsAddress")}</p>
              <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" onClick={onOpenSiteSettings}>{t("pageSettings.picture.openSite")}</button>
            </div>
          ) : null}
          {chosenPrivate || chosenGone ? <p className="lh-field-error" role="status">{t(chosenPrivate ? "pageSettings.picture.privateNote" : "pageSettings.picture.goneNote")}</p> : null}
          {chosen && !chosenPrivate ? <FramePreview document={document} pageId={chosen.pageId} frameId={chosen.node.id.value} assets={assets} /> : null}
          {pictureUrl ? <img className="lh-site-picture" src={pictureUrl} alt={t("pageSettings.picture.preview")} /> : null}
        </div>
        <div>
          <label className="lh-site-check">
            <input type="checkbox" checked={hidden} aria-describedby={`${ids}-hidden-hint`} onChange={(event) => setHidden(event.currentTarget.checked)} />
            <span>{t("pageSettings.hidden")}</span>
          </label>
          <p id={`${ids}-hidden-hint`} className="lh-inspector-hint">{t("pageSettings.hidden.hint")}</p>
        </div>
      </form>
    </ConfirmDialog>
  );
};
