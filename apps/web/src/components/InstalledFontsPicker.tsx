// V5-E03: the fonts installed on this computer, inside the dialog of project fonts. The permission to read
// them is asked only when this window opens, by that one press; nothing leaves the computer. A face is taken
// out of a collection by its PostScript name and handed to the same check as a file, with the licence stated
// here, before anything is added. Mirrors GoogleFontsPicker: the same dialog, keys and styles.
import * as React from "react";
import { MAX_LICENSE_CHARS, fontFromCollection, inspectFontFile, type Document } from "@layouthero/core";
import { faceFileName, faceInProject, familyOfFace, isPlainStyle, isSlanted, ownFamilyOfFace, styleName, styleWeight } from "../canvas/installedFaces.ts";
import { prepareProjectFont, type FontRefusal, type PreparedFont } from "../canvas/projectFontFile.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

/** As many families as are listed at once; typing a name narrows the list. */
const SHOWN = 50;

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

const COLLECTION_REFUSALS = {
  FONT_DAMAGED: "fonts.err.damaged",
  FONT_FORMAT: "fonts.err.format",
  FONT_TOO_LARGE: "fonts.err.tooLarge",
  FONT_FACE_NOT_FOUND: "fonts.err.damaged",
} as const;

declare global {
  interface Window {
    queryLocalFonts?: () => Promise<LocalFont[]>;
  }
}

/** One face as `window.queryLocalFonts` hands it over. */
export interface LocalFont {
  family: string;
  style: string;
  fullName: string;
  postscriptName: string;
  blob(): Promise<Blob>;
}

interface Family {
  name: string;
  faces: LocalFont[];
}

export interface InstalledFontsPickerProps {
  document: Document;
  /** Bytes of the stored project files by their SHA-256. */
  sizes: Readonly<Record<string, number>>;
  onBack: () => void;
  onClose: () => void;
  /** Opens the file chooser instead, for a browser that gives no access. */
  onAddFile: () => void;
  /** Stores the file and puts it in the document; a message when it could not. */
  onAdd: (prepared: PreparedFont) => Promise<string | null>;
}

const groupFamilies = (fonts: LocalFont[]): Family[] => {
  const byFamily = new Map<string, Family>();
  for (const font of fonts) {
    let family = byFamily.get(font.family);
    if (!family) {
      family = { name: font.family, faces: [] };
      byFamily.set(font.family, family);
    }
    if (!family.faces.some((face) => face.postscriptName === font.postscriptName)) family.faces.push(font);
  }
  return [...byFamily.values()];
};

/** Whether an empty list means that the person said no: Chromium then answers with no fonts instead of an error. */
async function accessRefused(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: "local-fonts" as PermissionName })).state !== "granted";
  } catch {
    // A browser that does not know this permission by name: a computer without one font is the less likely reason.
    return true;
  }
}

/** A family drawn in its own letters, only while it is in view. The browser finds it by its name; no file is read here. */
const FamilyPreview: React.FC<{ family: string; text: string }> = ({ family, text }) => {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [inView, setInView] = React.useState(false);
  React.useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver !== "function") return undefined;
    const observer = new IntersectionObserver((entries) => setInView(entries.some((entry) => entry.isIntersecting)), { rootMargin: "200px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <span
      ref={ref}
      className="lh-fonts-sample"
      aria-hidden="true"
      style={inView ? { fontFamily: JSON.stringify(family), fontSynthesis: "none" } : { visibility: "hidden" }}
    >
      {text}
    </span>
  );
};

export const InstalledFontsPicker: React.FC<InstalledFontsPickerProps> = ({ document, sizes, onBack, onClose, onAddFile, onAdd }) => {
  const { t, locale } = useI18n();
  const ids = React.useId();
  const [status, setStatus] = React.useState<"loading" | "ready" | "unsupported" | "denied" | "empty">("loading");
  const [families, setFamilies] = React.useState<readonly Family[]>([]);
  const [query, setQuery] = React.useState("");
  const [family, setFamily] = React.useState<Family | null>(null);
  const [chosen, setChosen] = React.useState<readonly string[]>([]);
  const [license, setLicense] = React.useState("");
  const [progress, setProgress] = React.useState<{ number: number; count: number } | null>(null);
  const [refusals, setRefusals] = React.useState<readonly string[]>([]);
  const shown = React.useRef(true);
  const inFlight = React.useRef(false);
  /** Grows when the family is left or the window is closed: work still on its way belongs to nobody then. */
  const visit = React.useRef(0);
  const latest = React.useRef({ document, sizes });
  latest.current = { document, sizes };

  React.useEffect(() => {
    shown.current = true;
    // The one press that opens this window asks for the permission; a second press starts nothing new.
    if (inFlight.current) return undefined;
    inFlight.current = true;
    if (typeof window.queryLocalFonts !== "function") {
      setStatus("unsupported");
      return undefined;
    }
    void window
      .queryLocalFonts()
      .then(async (fonts) => {
        const refused = fonts.length === 0 && (await accessRefused());
        if (!shown.current) return;
        const grouped = groupFamilies(fonts);
        setFamilies(grouped.sort((a, b) => a.name.localeCompare(b.name, locale)));
        setStatus(refused ? "denied" : grouped.length === 0 ? "empty" : "ready");
      })
      .catch(() => {
        // A refused permission and a refused policy are both this sentence; no browser wording is shown.
        if (shown.current) setStatus("denied");
      });
    return () => {
      shown.current = false;
      visit.current += 1;
    };
  }, [locale]);

  const found = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return families;
    return families.filter(
      (entry) => entry.name.toLowerCase().includes(needle) || entry.faces.some((face) => face.style.toLowerCase().includes(needle)),
    );
  }, [families, query]);
  const fonts = latest.current.document.fonts ?? [];
  const inProject = (face: LocalFont, of: Family): boolean => faceInProject(fonts, of, face);
  const wanted = family ? family.faces.filter((face) => chosen.includes(face.postscriptName) && !inProject(face, family)) : [];

  const stay = () => {
    const mine = visit.current;
    return () => shown.current && mine === visit.current;
  };

  const choose = (next: Family | null) => {
    visit.current += 1;
    setProgress(null);
    setFamily(next);
    setChosen(next ? next.faces.filter((face) => !inProject(face, next)).map((face) => face.postscriptName) : []);
    setRefusals([]);
    setLicense("");
  };

  const add = async () => {
    if (!family || wanted.length === 0 || !license.trim()) return;
    const here = stay();
    const stated = license.trim();
    setRefusals([]);
    const refused: string[] = [];
    let variableAdded = false;
    const inOrder = [...wanted.filter((face) => isPlainStyle(face.style)), ...wanted.filter((face) => !isPlainStyle(face.style))];
    for (const [index, face] of inOrder.entries()) {
      setProgress({ number: index + 1, count: wanted.length });
      if (!here()) return;
      let bytes: Uint8Array;
      try {
        const buffer = await face.blob().then((blob) => blob.arrayBuffer());
        bytes = new Uint8Array(buffer as ArrayBuffer);
      } catch {
        if (!here()) return;
        refused.push(`${styleName(family, face)}: ${t("fonts.err.unreadable")}`);
        continue;
      }
      if (!here()) return;
      const extracted = fontFromCollection(bytes, face.postscriptName);
      if (!extracted.ok) {
        refused.push(`${styleName(family, face)}: ${t(COLLECTION_REFUSALS[extracted.code])}`);
        continue;
      }
      // The weight the file really has; prepareProjectFont re-checks the bytes itself.
      const inspected = inspectFontFile(extracted.bytes);
      const prepare = (name: string) =>
        prepareProjectFont(
          latest.current.document,
          { name: faceFileName(family, face), size: extracted.bytes.byteLength, arrayBuffer: async () => extracted.bytes.slice().buffer as ArrayBuffer },
          latest.current.sizes,
          { source: { kind: "file" }, family: name, weight: inspected.ok ? inspected.info.weight : 400, license: stated },
        ).catch(() => ({ ok: false as const, reason: "damaged" as const, family: undefined }));
      // A variable file holds every style of its family, whichever of them was asked for.
      const variable = inspected.ok && inspected.info.weightRange !== undefined && inspected.info.weightRange !== null;
      let made = await prepare(variable ? family.name : familyOfFace(family.name, face.style));
      if (!made.ok && made.reason === "same_weight") made = await prepare(ownFamilyOfFace(family.name, face.style));
      // Two makers, one family name, one style name: the last way is the name that only this font has.
      if (!made.ok && made.reason === "same_weight") made = await prepare(face.postscriptName);
      // The file came with an earlier style of this press, and only the weight tells the two apart.
      if (!made.ok && made.reason === "duplicate" && variableAdded && familyOfFace(family.name, face.style) === family.name) continue;
      if (!here()) return;
      if (!made.ok) {
        refused.push(`${styleName(family, face)}: ${t(REFUSALS[made.reason], { family: made.family ?? "" })}`);
        continue;
      }
      const fault = await onAdd(made.value);
      if (!here()) return;
      if (fault !== null) refused.push(`${styleName(family, face)}: ${fault}`);
      else if (variable) variableAdded = true;
    }
    setProgress(null);
    if (!here()) return;
    setRefusals(refused);
    if (refused.length === 0) choose(null);
  };

  /** The name the font gives the style comes first: two styles of one family can share a weight and a slant. */
  const faceName = (face: LocalFont, of: Family): string => {
    const style = t(isSlanted(face.style) ? "fonts.google.italic" : "fonts.google.upright");
    const weight = styleWeight(face.style);
    return [styleName(of, face), weight === null ? style : t("fonts.google.face", { style, weight: String(weight) })].filter(Boolean).join(" · ");
  };

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={family ? family.name : t("fonts.installed.title")}
      size="medium"
      actions={
        <>
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--comfortable"
            onClick={() => (family ? choose(null) : onBack())}
          >
            {t("fonts.installed.back")}
          </button>
          {family ? (
            <button
              type="button"
              className="lh-button lh-button--primary lh-button--comfortable"
              disabled={progress !== null || wanted.length === 0 || !license.trim()}
              onClick={() => void add()}
            >
              {t("fonts.add.confirm")}
            </button>
          ) : null}
        </>
      }
    >
      <div className="lh-fonts" data-testid="project-fonts">
        {refusals.length > 0 ? (
          <div role="alert">
            {refusals.map((text) => (
              <p key={text} className="lh-field-error">
                {text}
              </p>
            ))}
          </div>
        ) : null}
        {status === "loading" ? (
          <p className="lh-asset-meta" role="status">
            {t("fonts.installed.loading")}
          </p>
        ) : status !== "ready" ? (
          <>
            <p>{t(`fonts.installed.${status}`)}</p>
            <button type="button" className="lh-button lh-button--primary lh-button--comfortable" onClick={onAddFile}>
              {t("fonts.addFile")}
            </button>
          </>
        ) : family ? (
          <>
            <fieldset className="lh-fonts-faces lh-fonts-scroll">
              <legend>{t("fonts.installed.choose")}</legend>
              {family.faces.map((face) => (
                <label key={face.postscriptName}>
                  <input
                    type="checkbox"
                    checked={inProject(face, family) || chosen.includes(face.postscriptName)}
                    disabled={inProject(face, family) || progress !== null}
                    onChange={(event) => {
                      const on = event.currentTarget.checked;
                      setChosen((current) => (on ? [...current, face.postscriptName] : current.filter((name) => name !== face.postscriptName)));
                    }}
                  />
                  <span>{inProject(face, family) ? t("fonts.installed.inProject", { name: faceName(face, family) }) : faceName(face, family)}</span>
                </label>
              ))}
            </fieldset>
            <label htmlFor={`${ids}-license`}>{t("fonts.license")}</label>
            <input
              id={`${ids}-license`}
              className="lh-inspector-input"
              maxLength={MAX_LICENSE_CHARS}
              required
              value={license}
              aria-describedby={`${ids}-license-hint`}
              onChange={(event) => setLicense(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && license.trim() && wanted.length > 0) void add();
              }}
            />
            <p id={`${ids}-license-hint`} className="lh-inspector-hint">
              {t("fonts.installed.license.hint")}
            </p>
            {progress ? (
              <p className="lh-asset-meta" role="status">
                {t("fonts.installed.reading", { number: String(progress.number), count: String(progress.count) })}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <label htmlFor={`${ids}-search`}>{t("fonts.installed.search")}</label>
            <input
              id={`${ids}-search`}
              className="lh-inspector-input"
              type="search"
              data-autofocus=""
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            <p className="lh-asset-meta" role="status">
              {found.length === 0
                ? t("fonts.installed.none")
                : found.length > SHOWN
                  ? t("fonts.installed.shown", { shown: String(SHOWN), count: String(found.length) })
                  : t("fonts.installed.count", { count: String(found.length) })}
            </p>
            <ul className="lh-asset-list lh-fonts-scroll" aria-label={t("fonts.installed.title")}>
              {found.slice(0, SHOWN).map((entry) => (
                <li key={entry.name}>
                  <button type="button" className="lh-asset-card lh-fonts-family" onClick={() => choose(entry)}>
                    <strong className="lh-fonts-name">{entry.name}</strong>{" "}
                    <span className="lh-asset-meta">{t("fonts.installed.styles", { count: String(entry.faces.length) })}</span>
                    <FamilyPreview family={entry.name} text={t("fonts.installed.sample")} />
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
