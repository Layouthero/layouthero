// V5-F14: the window that exports chosen layers, or an export area, as one picture. What it shows is the file itself: the picture is
// made at once with the choices in front of the person, its size stands under it, and Save hands over those bytes.
import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { PICTURE_FORMAT_NAMES, readPictureRequest, type Document, type PictureFormat, type PictureRequest, type PictureSource } from "@layouthero/core";
import { picturePrivacy } from "@layouthero/export";
import type { PictureLoss } from "@layouthero/export";
import { Button } from "../components/Button.tsx";
import { ColourField } from "../components/ColourField.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { formatBytes } from "../components/formatBytes.ts";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import { PrivateLayersNote } from "../components/PrivateLayersNote.tsx";
import { Slider } from "../components/Slider.tsx";
import { coreMessageText } from "../i18n/coreMessages.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";
import type { MessageKey } from "../i18n/pl.ts";
import { saveFile } from "../support/saveFile.ts";
import type { ExportAssetInput } from "./exportAreas.ts";
import type { PictureRunResult, PictureStage } from "./exportPicture.ts";
import { startPicture } from "./exportRunner.ts";
import { copySvgCode } from "./copyPicture.ts";
import { keepChoices, readChoices, requestFields, type PictureChoices } from "./pictureSettings.ts";

/** Typing is let finish before the picture is drawn again. */
const WAIT_MS = 250;

const SCALES = [1, 2, 3] as const;
const PICTURE_SCALES = [1, 2, 3, 4] as const;

/** The words of the engine and of the export package for what SVG cannot express. */
const LOSSES: Readonly<Record<string, MessageKey>> = {
  blur: "picture.loss.blur",
  "background blur": "picture.loss.backgroundBlur",
  "angular gradient": "picture.loss.angularGradient",
  path: "picture.loss.path",
  "soft shadow": "picture.loss.softShadow",
  "missing picture": "picture.loss.missingImage",
  "boolean shape": "picture.loss.booleanShape",
  "picture made smaller": "picture.loss.smaller",
  "place not measured": "picture.loss.place",
  text: "picture.loss.text",
  link: "picture.loss.link",
  "too much picture data for some programs": "picture.loss.tooMuch",
};

export interface PictureExportDialogProps {
  document: Document;
  pageId: string;
  /** The chosen layers, drawn as one picture, or an export area. */
  source: PictureSource;
  /** The stored files of the design, asked for each time the picture is drawn. */
  assets: () => ExportAssetInput[] | Promise<ExportAssetInput[]>;
  /** Whether private and confidential layers are taken to begin with, as in the list the window was opened from. */
  includePrivate?: boolean;
  onClose: () => void;
}

/** `url` is what the window shows: the file itself, or for a PDF the picture that stands for it. */
type Made = Extract<PictureRunResult, { ok: true }> & { url: string };
type Shown =
  | { kind: "working"; stage: PictureStage }
  /** `of` is the request the file was made for: after another choice it is not offered for a moment longer. */
  | { kind: "done"; of: string; made: Made }
  | { kind: "failed"; message: string }
  | { kind: "cancelled" };

export function PictureExportDialog({ document, pageId, source, assets, includePrivate = false, onClose }: PictureExportDialogProps): React.ReactElement {
  const { t, tCount, locale } = useI18n();
  const id = React.useId();
  const [choices, setChoices] = React.useState(readChoices);
  const [draft, setDraft] = React.useState(() => formatLocaleNumber(choices.numbers[choices.by], locale));
  const [shown, setShown] = React.useState<Shown>({ kind: "working", stage: "drawing" });
  const [again, setAgain] = React.useState(0);
  const [saved, setSaved] = React.useState("");
  const running = React.useRef<(() => void) | null>(null);
  const [included, setIncluded] = React.useState(includePrivate);
  // The source is a new object on every render of the caller.
  const sourceKey = JSON.stringify(source);
  const privacy = React.useMemo(() => picturePrivacy(document, pageId, JSON.parse(sourceKey) as PictureSource), [document, pageId, sourceKey]);
  /** What is drawn: null when every chosen layer is left out. */
  const drawnSource = included ? source : privacy.source;

  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  const layers = source.kind === "layers" ? source.layer_ids.flatMap((layer) => page?.nodes.find((node) => node.id.value === layer) ?? []) : [];
  const area = source.kind === "area" ? page?.export_areas?.find((item) => item.id.value === source.area_id) : undefined;
  const name = area?.name ?? (layers.length === 1 ? layers[0]!.name : tCount("picture.layers", layers.length));
  const hasFrame = layers.some((node) => node.kind === "frame");

  const choose = (more: Partial<PictureChoices>): void => {
    const next = { ...choices, ...more };
    setChoices(next);
    keepChoices(next);
  };
  const chooseNumber = (value: number, by = choices.by): void => choose({ by, numbers: { ...choices.numbers, [by]: value } });
  const typeNumber = (raw: string): void => {
    setDraft(raw);
    const value = numberDraft(raw, locale);
    if (Number.isFinite(value) && value > 0) chooseNumber(value);
  };
  const chooseBy = (by: PictureChoices["by"]): void => {
    setDraft(formatLocaleNumber(choices.numbers[by], locale));
    choose({ by });
  };

  const read = readPictureRequest({
    page_id: pageId,
    source: drawnSource ?? source,
    ...requestFields(choices, numberDraft(draft, locale)),
  });
  // The request as text, with the choice about private layers: the picture is drawn again when either says something else.
  const wanted = read.ok && drawnSource ? JSON.stringify([included, read.request]) : "";
  const problem = read.ok ? "" : coreMessageText(read.message);

  const drawnDocument = included ? document : privacy.document;
  const input = React.useRef({ document: drawnDocument, assets });
  input.current = { document: drawnDocument, assets };

  React.useEffect(() => {
    setSaved("");
    if (!wanted) return undefined;
    let current = true;
    let url = "";
    let cancel = (): void => {};
    setShown({ kind: "working", stage: "drawing" });
    const draw = async (): Promise<void> => {
      const { document: design, assets: stored } = input.current;
      const files = await stored();
      if (!current) return;
      const run = startPicture(
        { document: design, request: (JSON.parse(wanted) as [boolean, PictureRequest])[1], assets: files },
        { onStage: (stage) => current && setShown({ kind: "working", stage }) },
      );
      cancel = run.cancel;
      const result = await run.promise;
      if (!current) return;
      if (!result.ok) return setShown(result.cancelled ? { kind: "cancelled" } : { kind: "failed", message: result.message });
      url = URL.createObjectURL(result.preview ? new Blob([new Uint8Array(result.preview)], { type: "image/png" }) : new Blob([new Uint8Array(result.bytes)], { type: result.mimeType }));
      setShown({ kind: "done", of: wanted, made: { ...result, url } });
    };
    const timer = setTimeout(() => {
      void draw().catch(() => {
        if (current) setShown({ kind: "failed", message: t("picture.failed") });
      });
    }, WAIT_MS);
    const stop = (): void => {
      clearTimeout(timer);
      cancel();
    };
    running.current = () => {
      current = false;
      stop();
      setShown({ kind: "cancelled" });
    };
    return () => {
      current = false;
      running.current = null;
      stop();
      if (url) URL.revokeObjectURL(url);
    };
  }, [wanted, again]);

  const made = shown.kind === "done" && shown.of === wanted ? shown.made : null;
  const save = (): void => {
    if (!made) return;
    saveFile(made.fileName, new Blob([new Uint8Array(made.bytes)], { type: made.mimeType }));
    setSaved(t("picture.saved", { file: made.fileName }));
  };

  const { format } = choices;
  const svg = format === "svg";
  const pdf = format === "pdf";
  const hasQuality = format !== "png" && !svg && !pdf && !(format === "webp" && choices.lossless);
  const copyCode = (): void => {
    if (!made) return;
    void copySvgCode(new TextDecoder().decode(made.bytes)).then((copied) => setSaved(t(copied ? "picture.copiedCode" : "picture.copySvgRefused")));
  };
  const lossLine = ({ name: layer, what, picture, shapes }: PictureLoss): string =>
    t(shapes ? "picture.loss.asShapes" : picture ? "picture.loss.asPicture" : "picture.loss.leftOut", { name: layer, what: LOSSES[what] ? t(LOSSES[what]) : what });
  const color = { ...choices.color, a: 255 };
  const colorField = (
    <ColourField
      ariaLabel={t("picture.color")}
      name={t("picture.color")}
      value={color}
      onChange={({ r, g, b }) => choose({ color: { r, g, b } })}
    />
  );
  const check = (label: string, checked: boolean, change: (next: boolean) => void): React.ReactElement => (
    <label className="lh-picture-check">
      <input type="checkbox" checked={checked} onChange={(event) => change(event.currentTarget.checked)} />
      <span>{label}</span>
    </label>
  );

  return (
    <ConfirmDialog
      open
      size="wide"
      title={t("picture.title", { name })}
      onClose={onClose}
      actions={
        <>
          <span className="lh-picture-saved" role="status">{saved}</span>
          <Button variant="ghost" size="comfortable" onClick={onClose}>{t("picture.close")}</Button>
          {svg ? <Button variant="ghost" size="comfortable" disabled={!made} onClick={copyCode}>{t("picture.copyCode")}</Button> : null}
          <Button variant="primary" size="comfortable" disabled={!made} onClick={save}>{t("picture.save", { format: PICTURE_FORMAT_NAMES[format] })}</Button>
        </>
      }
    >
      <div className="lh-picture-export" data-testid="picture-export">
        <div className="lh-picture-preview">
          <div className="lh-picture-stage" data-testid="picture-stage">
            {problem ? (
              <p role="alert">{problem}</p>
            ) : !drawnSource ? (
              <p role="alert">{t("picture.private.all")}</p>
            ) : made ? (
              <img src={made.url} alt={t("picture.previewOf", { name })} data-testid="picture-preview" />
            ) : shown.kind === "failed" ? (
              <p role="alert">{shown.message}</p>
            ) : shown.kind === "cancelled" ? (
              <div>
                <p role="status">{t("core.picture.cancelled")}</p>
                <Button variant="ghost" size="comfortable" onClick={() => setAgain((count) => count + 1)}>{t("picture.again")}</Button>
              </div>
            ) : (
              <div aria-busy="true">
                <p role="status">
                  {shown.kind === "working" && shown.stage === "writing" ? t("picture.writing", { format: PICTURE_FORMAT_NAMES[format] }) : t("picture.drawing")}
                </p>
                <progress aria-label={t("picture.progress")} />
                <Button variant="ghost" size="comfortable" onClick={() => running.current?.()}>{t("picture.cancel")}</Button>
              </div>
            )}
          </div>
          <p className="lh-picture-facts" data-testid="picture-facts">
            {made ? t("picture.facts", { width: formatLocaleNumber(made.width, locale), height: formatLocaleNumber(made.height, locale), size: formatBytes(made.bytes.length, locale) }) : "\u00a0"}
          </p>
          {made?.preview && made.losses?.some((loss) => !loss.picture && !loss.shapes && loss.what !== "link") ? (
            <p role="status" className="lh-picture-hint">
              {t("picture.pdfPreview")}
            </p>
          ) : null}
          {made?.textAsShapes ? (
            <p role="status" className="lh-picture-hint" data-testid="picture-text-as-shapes">
              {t("picture.pdfText")}
            </p>
          ) : null}
          {made?.leftOut ? (
            <p role="status" className="lh-picture-hint lh-picture-hidden" data-testid="picture-left-out">
              {t("picture.leftOut", { names: made.leftOut.join(", ") })}
            </p>
          ) : null}
          {made?.hidden ? (
            <p role="status" className="lh-picture-hint lh-picture-hidden" data-testid="picture-hidden">
              {t("picture.hiddenLeftOut", { names: made.hidden.join(", ") })}
            </p>
          ) : null}
        </div>

        <div className="lh-picture-settings">
          <PrivateLayersNote leftOut={privacy.left} included={included} onChange={setIncluded} />
          <Fieldset>
            <legend>{t("picture.format")}</legend>
            <div className="lh-segmented lh-picture-formats">
              {(Object.keys(PICTURE_FORMAT_NAMES) as PictureFormat[]).map((item) => (
                <Button key={item} variant="ghost" size="compact" aria-pressed={format === item} onClick={() => choose({ format: item })}>
                  {PICTURE_FORMAT_NAMES[item]}
                </Button>
              ))}
            </div>
          </Fieldset>
          {format === "jpg" ? (
            <div className="lh-picture-row" data-testid="picture-jpg-background">
              <span>{t("picture.background")}</span>
              {colorField}
              <p className="lh-picture-hint">{t("picture.jpgHint")}</p>
            </div>
          ) : null}

          <div className="lh-picture-row">
            <label htmlFor={`${id}-by`}>{t("picture.size")}</label>
            <div className="lh-picture-size">
              <select id={`${id}-by`} className="lh-inspector-input" value={choices.by} onChange={(event) => chooseBy(event.currentTarget.value as PictureChoices["by"])}>
                <option value="scale">{t("picture.by.scale")}</option>
                <option value="width">{t("picture.by.width")}</option>
                <option value="height">{t("picture.by.height")}</option>
              </select>
              <LocaleNumberInput aria-label={t(`picture.value.${choices.by}`)} value={draft} onChange={typeNumber} />
            </div>
            {choices.by === "scale" ? (
              <div className="lh-segmented" role="group" aria-label={t("picture.by.scale")}>
                {SCALES.map((scale) => (
                  <Button
                    key={scale}
                    variant="ghost"
                    size="compact"
                    aria-pressed={choices.numbers.scale === scale}
                    onClick={() => {
                      setDraft(formatLocaleNumber(scale, locale));
                      chooseNumber(scale, "scale");
                    }}
                  >
                    {`${scale}×`}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>

          {hasQuality ? (
            <div className="lh-picture-row">
              <span>{t("picture.quality")}</span>
              <div className="lh-picture-quality">
                <Slider label={t("picture.quality")} value={choices.quality} min={1} max={100} step={1} onCommit={(quality) => choose({ quality })} />
                <output>{choices.quality}</output>
              </div>
            </div>
          ) : null}
          {format === "webp" ? check(t("picture.lossless"), choices.lossless, (lossless) => choose({ lossless })) : null}
          {svg ? (
            <>
              <div className="lh-picture-row">
                <label htmlFor={`${id}-text`}>{t("picture.svgText")}</label>
                <select id={`${id}-text`} className="lh-inspector-input" value={choices.svgText} onChange={(event) => choose({ svgText: event.currentTarget.value as PictureChoices["svgText"] })}>
                  <option value="outlines">{t("picture.svgText.outlines")}</option>
                  <option value="text">{t("picture.svgText.text")}</option>
                </select>
                {choices.svgText === "text" || made?.fontsNotInside ? <p className="lh-picture-hint">{t("picture.svgFonts")}</p> : null}
              </div>
              {check(t("picture.layerIds"), choices.layerIds, (layerIds) => choose({ layerIds }))}
            </>
          ) : null}
          {svg || pdf ? (
            <div className="lh-picture-row">
              {check(t(pdf ? "picture.pictures.pdf" : "picture.pictures"), choices.pictures, (pictures) => choose({ pictures }))}
              {choices.pictures ? (
                <>
                  <label htmlFor={`${id}-picture-scale`}>{t("picture.pictureScale")}</label>
                  <select id={`${id}-picture-scale`} className="lh-inspector-input" value={choices.pictureScale} onChange={(event) => choose({ pictureScale: Number(event.currentTarget.value) })}>
                    {PICTURE_SCALES.map((scale) => (
                      <option key={scale} value={scale}>{`${scale}×`}</option>
                    ))}
                  </select>
                </>
              ) : null}
              {made?.losses?.length ? (
                <ul className="lh-picture-losses" data-testid="picture-losses" aria-label={t("picture.losses")}>
                  {made.losses.map((loss) => (
                    <li key={`${loss.layer} ${loss.what} ${loss.picture}`}>{lossLine(loss)}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {check(t("picture.trim"), choices.trim, (trim) => choose({ trim }))}

          <details className="lh-picture-more">
            <summary>{t("picture.more")}</summary>
            {format !== "jpg" ? (
              <div className="lh-picture-row">
                {check(t("picture.opaque"), choices.opaque, (opaque) => choose({ opaque }))}
                {choices.opaque ? colorField : null}
              </div>
            ) : null}
            <div className="lh-picture-row">
              <label htmlFor={`${id}-resampling`}>{t("picture.resampling")}</label>
              <select
                id={`${id}-resampling`}
                className="lh-inspector-input"
                value={choices.resampling}
                onChange={(event) => choose({ resampling: event.currentTarget.value as PictureChoices["resampling"] })}
              >
                <option value="smooth">{t("picture.resampling.smooth")}</option>
                <option value="sharp">{t("picture.resampling.sharp")}</option>
                <option value="pixels">{t("picture.resampling.pixels")}</option>
              </select>
            </div>
            {/* An export area grows for shadows only, as in the export of areas; layers also for blurs and strokes. */}
            {check(t(source.kind === "area" ? "exportAreas.includeShadows" : "picture.outside"), choices.outside, (outside) => choose({ outside }))}
            {hasFrame ? check(t("picture.frameFill"), choices.frameFill, (frameFill) => choose({ frameFill })) : null}
          </details>
        </div>
      </div>
    </ConfirmDialog>
  );
}
