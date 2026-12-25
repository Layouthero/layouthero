// V5-E02: the list of Google Fonts, inside the dialog of project fonts. Looking through it asks nobody for
// anything; a file is downloaded only after the person agreed, and only the files they chose: for a sample or to
// add them. What came is held while its family is open.
import * as React from "react";
import {
  POLISH_LETTERS,
  fontLetters,
  inspectFontFile,
  sha256Hex,
  type FontFileErrorCode,
  type FontLetters,
  type ProjectFont,
} from "@layouthero/core";
import { addSampleFace, engineFontFamily, loadEngineFaces } from "../canvas/engineFaces.ts";
import type { FontOrigin } from "../canvas/projectFontFile.ts";
import {
  downloadGoogleFont,
  googleFontsAgreed,
  loadGoogleFonts,
  searchFamilies,
  setGoogleFontsAgreed,
  type FontDownload,
  type GoogleCategory,
  type GoogleFace,
  type GoogleFamily,
  type GoogleFonts,
} from "../fonts/googleFonts.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

/** As many families as are listed at once; typing a name narrows the list. */
const SHOWN = 50;

const CATEGORIES: Record<GoogleCategory, MessageKey> = {
  "sans-serif": "fonts.google.sansSerif",
  serif: "fonts.google.serif",
  display: "fonts.google.display",
  handwriting: "fonts.google.handwriting",
  monospace: "fonts.google.monospace",
};

const FAILURES: Record<Extract<FontDownload, { ok: false }>["reason"], MessageKey> = {
  not_agreed: "fonts.google.err.notAgreed",
  offline: "fonts.google.err.offline",
  too_large: "fonts.err.tooLarge",
  busy: "fonts.google.err.busy",
  failed: "fonts.google.err.failed",
};

const REFUSED: Record<FontFileErrorCode, MessageKey> = {
  FONT_TOO_LARGE: "fonts.err.tooLarge",
  FONT_FORMAT: "fonts.err.format",
  FONT_DAMAGED: "fonts.err.damaged",
  FONT_NOT_EMBEDDABLE: "fonts.err.notEmbeddable",
};

/** As many characters of the chosen layer as a sample writes. */
const SAMPLE_CHARACTERS = 80;

/** What is shown of one file: its own letters at one or two weights, or why there are none. */
type Sample = { sha256: string; weights: number[]; has: FontLetters } | { refused: MessageKey };

export interface DownloadedFont {
  file: { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };
  origin: FontOrigin;
}

export interface GoogleFontsPickerProps {
  /** The files the project lists already. */
  fonts: readonly ProjectFont[];
  /** The characters of the chosen text layer, to write the samples with. */
  sampleText?: string;
  onBack: () => void;
  onClose: () => void;
  /** The files that came, to be checked and stored; `failures` says of each other one why it did not. */
  onDownloaded: (files: DownloadedFont[], failures: string[]) => void;
}

function useOnline(): boolean {
  const [online, setOnline] = React.useState(() => navigator.onLine !== false);
  React.useEffect(() => {
    const read = () => setOnline(navigator.onLine !== false);
    window.addEventListener("online", read);
    window.addEventListener("offline", read);
    return () => {
      window.removeEventListener("online", read);
      window.removeEventListener("offline", read);
    };
  }, []);
  return online;
}

/** What is chosen when a family is opened: the upright file, of a static family the regular one. */
function firstChoice(family: GoogleFamily): string[] {
  const upright = family.faces.filter((face) => !face.italic);
  const face = upright.find((entry) => entry.weight === 400) ?? upright[0] ?? family.faces[0];
  return face ? [face.path] : [];
}

export const GoogleFontsPicker: React.FC<GoogleFontsPickerProps> = ({ fonts, sampleText, onBack, onClose, onDownloaded }) => {
  const { t, locale } = useI18n();
  const ids = React.useId();
  const online = useOnline();
  const [list, setList] = React.useState<GoogleFonts | "failed" | null>(null);
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState<GoogleCategory | "">("");
  const [family, setFamily] = React.useState<GoogleFamily | null>(null);
  const [chosen, setChosen] = React.useState<readonly string[]>([]);
  const [agreed, setAgreed] = React.useState(googleFontsAgreed);
  const [progress, setProgress] = React.useState<{ number: number; count: number } | null>(null);
  const [failures, setFailures] = React.useState<readonly string[]>([]);
  const [samples, setSamples] = React.useState<ReadonlyMap<string, Sample>>(new Map());
  const shown = React.useRef(true);
  /** What came for the open family, so that no file is asked for twice. */
  const fetched = React.useRef(new Map<string, FontDownload>());
  const faces = React.useRef<(() => void)[]>([]);
  /** Grows when the open family is left: what is still on its way belongs to nobody then. */
  const visit = React.useRef(0);

  const drop = React.useCallback(() => {
    visit.current += 1;
    fetched.current.clear();
    for (const remove of faces.current.splice(0)) remove();
  }, []);

  React.useEffect(() => {
    shown.current = true;
    loadGoogleFonts().then(
      (loaded) => shown.current && setList(loaded),
      () => shown.current && setList("failed"),
    );
    return () => {
      shown.current = false;
      drop();
    };
  }, [drop]);

  const loaded = list && list !== "failed" ? list : null;
  const found = React.useMemo(() => (loaded ? searchFamilies(loaded.families, query, category) : []), [loaded, query, category]);
  const inProject = new Set(fonts.flatMap((font) => (font.source.kind === "google_fonts" ? [font.source.path] : [])));
  const wanted = family ? family.faces.filter((face) => chosen.includes(face.path) && !inProject.has(face.path)) : [];

  const agree = (value: boolean) => {
    setGoogleFontsAgreed(value);
    setAgreed(googleFontsAgreed());
  };

  const choose = (next: GoogleFamily | null) => {
    drop();
    setSamples(new Map());
    setProgress(null);
    setFamily(next);
    setChosen(next ? firstChoice(next) : []);
    setFailures([]);
  };

  /** Whether the family that was open when this is asked for is still open. */
  const stay = () => {
    const mine = visit.current;
    return () => shown.current && mine === visit.current;
  };

  /** The file, from the network only when it has not come yet. A file that did not come is asked for again. */
  const fetchFile = async (commit: string, face: GoogleFace, here: () => boolean, number: number, count: number) => {
    const known = fetched.current.get(face.path);
    if (known) return known;
    setProgress({ number, count });
    const download = await downloadGoogleFont(commit, face.path);
    if (here() && (download.ok || download.reason === "too_large")) fetched.current.set(face.path, download);
    return download;
  };

  /** The checks of an own file, then a face of the page that is not one of the project. */
  const readSample = async (face: GoogleFace, bytes: Uint8Array, here: () => boolean): Promise<Sample> => {
    const read = inspectFontFile(bytes);
    if (!read.ok) return { refused: REFUSED[read.code] };
    const { info } = read;
    // The weights the entry of the project would have; a variable file is also shown at its boldest.
    const weight = info.weightRange ? info.weight : face.weight;
    const sha256 = await sha256Hex(bytes);
    try {
      const remove = await addSampleFace(sha256, bytes, info.weightRange ? info.weightRange.join(" ") : String(weight));
      if (here()) faces.current.push(remove);
      else remove();
    } catch {
      return { refused: "fonts.err.damaged" };
    }
    return { sha256, weights: [...new Set([weight, info.weightRange?.[1] ?? weight])], has: fontLetters(bytes) };
  };

  const showSample = async () => {
    if (!loaded || !family || wanted.length === 0) return;
    const here = stay();
    // The letters a file lacks are written with the faces of the engine, as on the canvas.
    void loadEngineFaces();
    for (const [index, face] of wanted.entries()) {
      if (fetched.current.has(face.path) && samples.has(face.path)) continue;
      const download = await fetchFile(loaded.commit, face, here, index + 1, wanted.length);
      if (!here()) return;
      const sample = download.ok ? await readSample(face, download.bytes, here) : { refused: FAILURES[download.reason] };
      if (!here()) return;
      setSamples((current) => new Map(current).set(face.path, sample));
    }
    setProgress(null);
  };

  const add = async () => {
    if (!loaded || !family || wanted.length === 0) return;
    const here = stay();
    const files: DownloadedFont[] = [];
    const refused: string[] = [];
    setFailures([]);
    for (const [index, face] of wanted.entries()) {
      const download = await fetchFile(loaded.commit, face, here, index + 1, wanted.length);
      // The family or the dialog was left in the meantime: nothing of this reaches the project.
      if (!here()) return;
      if (!download.ok) {
        refused.push(`${face.file}: ${t(FAILURES[download.reason])}`);
        continue;
      }
      const { bytes } = download;
      files.push({
        file: { name: face.file, size: bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer },
        origin: {
          source: { kind: "google_fonts", commit: loaded.commit, path: face.path },
          family: family.name,
          weight: face.weight,
          license: family.license,
        },
      });
    }
    setProgress(null);
    if (files.length > 0) onDownloaded(files, refused);
    else setFailures(refused);
  };

  const faceName = (of: GoogleFamily, face: GoogleFace): string => {
    const style = t(face.italic ? "fonts.google.italic" : "fonts.google.upright");
    if (!of.variable) return t("fonts.google.face", { style, weight: String(face.weight) });
    return of.weightRange ? t("fonts.google.face.weights", { style, weight: of.weightRange.join("–") }) : style;
  };

  const summary = (of: GoogleFamily): string =>
    [
      t(CATEGORIES[of.category]),
      of.variable && of.weightRange
        ? t("fonts.weight", { weight: of.weightRange.join("–") })
        : t("fonts.google.files", { count: String(of.faces.length) }),
    ].join(" · ");

  const written = [...(sampleText?.replace(/\s+/gu, " ").trim() || t("fonts.google.sample.text"))].slice(0, SAMPLE_CHARACTERS).join("");

  /** What the file has no glyph for, said as the inspector says it: only the Polish interface names Polish letters apart. */
  const lacking = (has: FontLetters): string[] => {
    const letters = [...new Set(written)].filter((letter) => !/[\s\p{C}]/u.test(letter) && !has(letter.codePointAt(0)!));
    const polish = locale === "pl" ? letters.filter((letter) => POLISH_LETTERS.includes(letter)) : [];
    const others = letters.filter((letter) => !polish.includes(letter));
    return [
      polish.length > 0 ? t("fonts.google.sample.lacksPolish", { letters: polish.join(" ") }) : "",
      others.length > 0 ? t("fonts.google.sample.lacksLetters", { letters: others.join(" ") }) : "",
    ].filter(Boolean);
  };

  const sampled = wanted.flatMap((face) => {
    const sample = samples.get(face.path);
    return sample ? [{ face, sample }] : [];
  });

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={family ? family.name : t("fonts.google.title")}
      size="medium"
      actions={
        <>
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--comfortable"
            onClick={() => (family ? choose(null) : onBack())}
          >
            {t("fonts.google.back")}
          </button>
          {family ? (
            <button
              type="button"
              className="lh-button lh-button--primary lh-button--comfortable"
              disabled={!agreed || !online || progress !== null || wanted.length === 0}
              onClick={() => void add()}
            >
              {t("fonts.add.confirm")}
            </button>
          ) : null}
        </>
      }
    >
      <div className="lh-fonts" data-testid="project-fonts">
        {agreed ? (
          <div className="lh-fonts-row">
            <p className="lh-inspector-hint">{t("fonts.google.allowed")}</p>
            <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={() => agree(false)}>
              {t("fonts.google.forbid")}
            </button>
          </div>
        ) : (
          <div className="lh-fonts-consent">
            <p>{t("fonts.google.consent")}</p>
            <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" onClick={() => agree(true)}>
              {t("fonts.google.allow")}
            </button>
          </div>
        )}
        {online ? null : (
          <p className="lh-library-warning" role="status">
            {t("fonts.google.offline")}
          </p>
        )}
        {failures.length > 0 ? (
          <div role="alert">
            {failures.map((text) => (
              <p key={text} className="lh-field-error">
                {text}
              </p>
            ))}
          </div>
        ) : null}
        {list === null ? (
          <p className="lh-asset-meta" role="status">
            {t("fonts.google.loading")}
          </p>
        ) : list === "failed" ? (
          <p className="lh-field-error" role="alert">
            {t("fonts.google.listFailed")}
          </p>
        ) : family ? (
          <>
            <p className="lh-asset-meta">{[t(CATEGORIES[family.category]), t("fonts.google.license", { license: family.license })].join(" · ")}</p>
            {family.scripts.length > 0 ? <p className="lh-asset-meta">{t("fonts.google.scripts", { names: family.scripts.join(", ") })}</p> : null}
            {family.variable && !family.weightRange ? <p className="lh-inspector-hint">{t("fonts.google.defaultOnly")}</p> : null}
            <fieldset className="lh-fonts-faces lh-fonts-scroll">
              <legend>{t("fonts.google.choose")}</legend>
              {family.faces.map((face) => (
                <label key={face.path}>
                  <input
                    type="checkbox"
                    checked={inProject.has(face.path) || chosen.includes(face.path)}
                    disabled={inProject.has(face.path) || progress !== null}
                    onChange={(event) => {
                      const on = event.currentTarget.checked;
                      setChosen((current) => (on ? [...current, face.path] : current.filter((path) => path !== face.path)));
                    }}
                  />
                  <span>{inProject.has(face.path) ? t("fonts.google.inProject", { name: faceName(family, face) }) : faceName(family, face)}</span>
                </label>
              ))}
            </fieldset>
            <button
              type="button"
              className="lh-button lh-button--ghost lh-button--comfortable lh-fonts-show"
              disabled={!agreed || !online || progress !== null || wanted.length === 0}
              onClick={() => void showSample()}
            >
              {t("fonts.google.sample.show")}
            </button>
            {sampled.length > 0 ? (
              <ul className="lh-fonts-samples lh-fonts-scroll" aria-label={t("fonts.google.sample.title")}>
                {sampled.map(({ face, sample }) => (
                  <li key={face.path}>
                    {"refused" in sample ? (
                      <>
                        <span className="lh-asset-meta">{faceName(family, face)}</span>
                        <p className="lh-field-error" role="alert">{t(sample.refused)}</p>
                      </>
                    ) : (
                      <>
                        {sample.weights.map((weight) => (
                          <React.Fragment key={weight}>
                            <span className="lh-asset-meta">
                              {t("fonts.google.face", { style: t(face.italic ? "fonts.google.italic" : "fonts.google.upright"), weight: String(weight) })}
                            </span>
                            <p
                              className="lh-fonts-sample"
                              dir="auto"
                              style={{ fontFamily: engineFontFamily(`font:${sample.sha256}@${weight}`), fontWeight: weight, fontOpticalSizing: "none", fontSynthesis: "none" }}
                            >
                              {written}
                            </p>
                          </React.Fragment>
                        ))}
                        {lacking(sample.has).map((line) => (
                          <p key={line} className="lh-library-warning">{line}</p>
                        ))}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
            {progress ? (
              <p className="lh-asset-meta" role="status">
                {t("fonts.google.downloading", { number: String(progress.number), count: String(progress.count) })}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <label htmlFor={`${ids}-search`}>{t("fonts.google.search")}</label>
            <input
              id={`${ids}-search`}
              className="lh-inspector-input"
              type="search"
              data-autofocus=""
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            <label htmlFor={`${ids}-category`}>{t("fonts.google.category")}</label>
            <select
              id={`${ids}-category`}
              className="lh-inspector-input"
              value={category}
              onChange={(event) => setCategory(event.currentTarget.value as GoogleCategory | "")}
            >
              <option value="">{t("fonts.google.all")}</option>
              {list.categories.map((entry) => (
                <option key={entry} value={entry}>
                  {t(CATEGORIES[entry])}
                </option>
              ))}
            </select>
            <p className="lh-asset-meta" role="status">
              {found.length === 0
                ? t("fonts.google.none")
                : found.length > SHOWN
                  ? t("fonts.google.shown", { shown: String(SHOWN), count: String(found.length) })
                  : t("fonts.google.count", { count: String(found.length) })}
            </p>
            <ul className="lh-asset-list lh-fonts-scroll" aria-label={t("fonts.google.title")}>
              {found.slice(0, SHOWN).map((entry) => (
                <li key={entry.id}>
                  <button type="button" className="lh-asset-card lh-fonts-family" onClick={() => choose(entry)}>
                    <strong className="lh-fonts-name">{entry.name}</strong>{" "}
                    <span className="lh-asset-meta">{summary(entry)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </ConfirmDialog>
  );
};
