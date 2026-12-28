/** Reads and checks a file from the computer, for the import window and for files dropped on the canvas. */
import { MAX_ASSET_BYTES, sanitizeSvg, svgImportRejection, svgSize, validateImage } from "@layouthero/core";
import { formatBytes } from "./formatBytes.ts";
import { translateNow as t, type Locale } from "../i18n/index.ts";
import { MAX_ARCHIVE_FILE_BYTES } from "../storage/assets.ts";
import { pictureToKeep, type KeptPicture, type PictureFormat } from "./pictureFile.ts";
import { svgOutcome } from "./svgImport.ts";

export type ImportFileKind = "svg" | "png" | "jpeg" | "gif" | "lhproj" | "unknown";

export interface ImportDiagnostic {
  kind: "error" | "warning" | "info";
  message: string;
  /** Developer text of the check, shown only inside a closed technical disclosure. */
  detail?: string;
}

/** Pictures the project keeps only after they were drawn again. */
const OTHER_PICTURE = /\.(webp|avif|gif|bmp|heic|heif|tiff?)$/i;

const KIND_EXTENSIONS: Record<string, ImportFileKind> = {
  svg: "svg",
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  lhproj: "lhproj",
};

function importKindOf(fileName: string): ImportFileKind {
  const dot = fileName.lastIndexOf(".");
  return (dot === -1 ? undefined : KIND_EXTENSIONS[fileName.slice(dot + 1).toLowerCase()]) ?? "unknown";
}

export function check(kind: ImportFileKind, data: Uint8Array, fileName: string, locale: Locale): ImportDiagnostic[] {
  const max = kind === "lhproj" ? MAX_ARCHIVE_FILE_BYTES : MAX_ASSET_BYTES;
  if (data.length > max) {
    return [{ kind: "error", message: t("import.tooLarge", { size: formatBytes(data.length, locale), max: formatBytes(max, locale) }) }];
  }
  switch (kind) {
    case "svg": {
      const text = new TextDecoder().decode(data);
      if (!/<svg[\s>]/i.test(text)) return [{ kind: "error", message: t("import.invalidSvg") }];
      const sanitized = sanitizeSvg(text);
      const rejection = svgImportRejection(sanitized);
      if (rejection) return [{ kind: "error", message: t("import.svgRejected"), detail: rejection }];
      // What is left out of an accepted file is its DOCTYPE, which says nothing about the drawing.
      const { width, height } = svgSize(sanitized.svg);
      return [
        { kind: "info", message: t("import.validImage", { format: "SVG", width: Math.round(width), height: Math.round(height) }) },
        { kind: "info", message: svgOutcome(sanitized.svg, fileName) },
      ];
    }
    case "png":
    case "jpeg":
    case "gif": {
      const result = validateImage(data);
      if (!result.ok) return result.errors.map((e) => ({ kind: "error", message: t("import.imageInvalid"), detail: e }));
      return [{ kind: "info", message: t("import.validImage", { format: kind.toUpperCase(), width: result.info?.width ?? "", height: result.info?.height ?? "" }) }];
    }
    case "lhproj":
      return [{ kind: "info", message: t("import.archiveDetected") }];
    default:
      return [{ kind: "error", message: t("import.unsupported") }];
  }
}

/** What is said about a picture that is not kept byte for byte. */
export function changes({ from, kind, redrawn, animated, smaller, still }: KeptPicture): ImportDiagnostic[] {
  const saved = kind.toUpperCase();
  return [
    ...(redrawn && from !== saved ? [{ kind: "info" as const, message: t("import.savedAs", { format: from, saved }) }] : []),
    ...(still?.reason === "too-large" ? [{ kind: "warning" as const, message: t("import.gifTooLarge", { max: "10 MB" }) }] : []),
    ...(still?.reason === "too-many-frames" ? [{ kind: "warning" as const, message: t("import.gifTooManyFrames", { max: 1000 }) }] : []),
    ...(animated && redrawn && !still ? [{ kind: "warning" as const, message: t("import.firstFrame") }] : []),
    ...(smaller ? [{ kind: "warning" as const, message: t("import.smaller", { width: smaller.width, height: smaller.height }) }] : []),
  ];
}

export interface ReadImportFile {
  kind: ImportFileKind;
  /** The name of the format of the file, for people. */
  format: string | null;
  data: Uint8Array;
  diagnostics: ImportDiagnostic[];
}

export async function readImportFile(file: File, locale: Locale): Promise<ReadImportFile> {
  const kind = importKindOf(file.name);
  const data = new Uint8Array(await file.arrayBuffer());
  if (kind === "png" || kind === "jpeg" || OTHER_PICTURE.test(file.name)) {
    const read = await pictureToKeep(data);
    if (read?.ok) {
      const { picture } = read;
      return { kind: picture.kind, format: picture.from, data: picture.data, diagnostics: [...check(picture.kind, picture.data, file.name, locale), ...changes(picture)] };
    }
    if (read) return { kind: "unknown", format: read.from, data, diagnostics: [refusal(read, data, locale)] };
    if (kind === "unknown") return { kind, format: null, data, diagnostics: [{ kind: "error", message: t("import.imageInvalid") }] };
  }
  const format = kind === "unknown" ? null : kind === "lhproj" ? ".lhproj" : kind.toUpperCase();
  return { kind, format, data, diagnostics: check(kind, data, file.name, locale) };
}

export function refusal({ reason, from }: { reason: "too-large" | "unreadable"; from: PictureFormat }, data: Uint8Array, locale: Locale): ImportDiagnostic {
  return {
    kind: "error",
    message:
      reason === "unreadable"
        ? t("import.unreadable", { format: from })
        : t("import.tooLarge", { size: formatBytes(data.length, locale), max: formatBytes(MAX_ASSET_BYTES, locale) }),
  };
}
