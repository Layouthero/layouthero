// Screen 6: Import wizard — M2-02.
// Pick file, parse in isolation, report unsupported features, confirm import.
// No document is created until explicit confirmation.

import { TechnicalDetails } from "./TechnicalDetails.tsx";
import * as React from "react";
import { FileText, Upload } from "lucide-react";
import { Button } from "./Button";
import { Drawer } from "./Drawer";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { formatBytes } from "./formatBytes.ts";
import { readImportFile, type ImportDiagnostic, type ImportFileKind } from "./importFile.ts";
import { PICTURE_ACCEPT } from "./pictureFile.ts";

interface ImportWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onImport: (
    kind: ImportFileKind,
    data: Uint8Array,
    diagnostics: ImportDiagnostic[],
    fileName: string,
  ) => void;
}

/** What each kind of file becomes, said before the choice. */
const IMPORT_FORMATS: readonly { name: string; text: MessageKey }[] = [
  { name: "SVG", text: "import.format.svg" },
  { name: "PNG, JPEG, WebP, AVIF, GIF", text: "import.format.image" },
  { name: ".lhproj", text: "import.format.project" },
];

const PICTURE_TYPES: Partial<Record<ImportFileKind, string>> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
};

export const ImportWizard: React.FC<ImportWizardProps> = ({
  isOpen,
  onClose,
  onImport,
}) => {
  const { t, locale } = useI18n();
  const [file, setFile] = React.useState<File | null>(null);
  const [kind, setKind] = React.useState<ImportFileKind>("unknown");
  const [format, setFormat] = React.useState<string | null>(null);
  const [diagnostics, setDiagnostics] = React.useState<ImportDiagnostic[]>([]);
  const [data, setData] = React.useState<Uint8Array | null>(null);
  const [stage, setStage] = React.useState<"picking" | "confirming">("picking");
  const fileInputId = React.useId();

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    if (!f) return;
    setFile(f);
    setKind("unknown");
    setFormat(null);
    setDiagnostics([]);
    setData(null);
    setStage("confirming");
    const read = await readImportFile(f, locale);
    setKind(read.kind);
    setFormat(read.format);
    setData(read.data);
    setDiagnostics(read.diagnostics);
  };

  const confirmImport = () => {
    if (!file || !data) return;
    onImport(kind, data, diagnostics, file.name);
    onClose();
  };

  const reset = () => {
    setFile(null);
    setKind("unknown");
    setFormat(null);
    setDiagnostics([]);
    setData(null);
    setStage("picking");
  };

  // Reopening must start clean: drop file, diagnostics and stage once the wizard closes.
  React.useEffect(() => {
    if (!isOpen) reset();
  }, [isOpen]);

  // The picture is shown through an <img>, where a file can run no script and load nothing else.
  const [preview, setPreview] = React.useState<string | null>(null);
  React.useEffect(() => {
    const type = PICTURE_TYPES[kind];
    if (!data || !type || typeof URL.createObjectURL !== "function") return;
    const url = URL.createObjectURL(new Blob([data.slice()], { type }));
    setPreview(url);
    return () => {
      URL.revokeObjectURL(url);
      setPreview(null);
    };
  }, [data, kind]);

  if (!isOpen) return null;

  const hasErrors = diagnostics.some((d) => d.kind === "error");

  return (
    <Drawer isOpen={isOpen} onClose={onClose} title={t("import.title")}>
      <div className="lh-import">
        {stage === "picking" ? (
          <>
            {/* The file input covers the whole area: a click, a key press and a dropped file all reach it. */}
            <label className="lh-import-drop" htmlFor={fileInputId}>
              <Upload size={22} aria-hidden="true" />
              <strong>{t("import.drop")}</strong>
              <span>{t("import.choose")}</span>
              <input id={fileInputId} type="file" accept={`${PICTURE_ACCEPT},.lhproj`} onChange={handleFile} />
            </label>
            <dl className="lh-import-formats">
              {IMPORT_FORMATS.map(({ name, text }) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{t(text)}</dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <>
            <div className="lh-import-file">
              {preview && !hasErrors ? (
                <img src={preview} alt="" />
              ) : (
                <FileText size={22} aria-hidden="true" />
              )}
              <div>
                <h3 title={file?.name}>{file?.name}</h3>
                <p>
                  {format === null ? null : `${format} · `}
                  {formatBytes(file?.size ?? 0, locale)}
                </p>
              </div>
            </div>
            {diagnostics.map((d, i) => (
              <div
                key={i}
                role={d.kind === "error" ? "alert" : "status"}
                className={`lh-alert lh-alert--${d.kind}`}
              >
                <div>
                  {d.message}
                  {d.detail ? <TechnicalDetails text={d.detail} /> : null}
                </div>
              </div>
            ))}
            {hasErrors ? <p className="lh-hint">{t("import.blocked")}</p> : null}
          </>
        )}

        <div className="lh-drawer-actions">
          {stage === "confirming" ? (
            <Button variant="ghost" size="compact" onClick={reset}>
              {t("import.chooseAnother")}
            </Button>
          ) : null}
          <Button variant="ghost" size="compact" onClick={onClose}>
            {t("import.cancel")}
          </Button>
          {stage === "confirming" ? (
            <Button variant="primary" size="compact" disabled={hasErrors || !data} onClick={confirmImport}>
              {t("import.confirm")}
            </Button>
          ) : null}
        </div>
      </div>
    </Drawer>
  );
};
