// V5-E03: Play and the fonts of the build (color emoji, Japanese and Korean). A file that could not be read is
// said in a sentence, never left as letters that are not there, and a file that arrives draws the frame again.
import * as React from "react";
import type { Document } from "@layouthero/core";
import { Button } from "../components/Button";
import { onFontState } from "../canvas/emojiFont.ts";
import { documentFontAssets, fetchedAsset } from "../canvas/rendererAssets.ts";
import { useI18n } from "../i18n/index.ts";

export interface PlayFonts {
  /** How many of the files the document is drawn with are read: a picture drawn with fewer is stale. */
  read: number;
  /** The files that could not be read, as assets of the renderer. */
  failed: readonly string[];
}

export function usePlayFonts(document: Document | null | undefined): PlayFonts {
  // Walking the texts costs time, so it is done once for a revision: `document` is a fresh object at every render.
  const assets = React.useMemo(
    () => (document ? documentFontAssets(document).filter((asset) => fetchedAsset(asset)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [document?.manifest.revision, document?.manifest.document_id.value],
  );
  const wanted = assets.join(" ");
  React.useEffect(() => {
    for (const asset of wanted ? wanted.split(" ") : []) void fetchedAsset(asset)?.ensure();
  }, [wanted]);
  const state = React.useSyncExternalStore(onFontState, () =>
    assets
      .map((asset) => {
        const file = fetchedAsset(asset)!;
        return file.kept ? "r" : file.failed ? "f" : "w";
      })
      .join(""),
  );
  return { read: [...state].filter((letter) => letter === "r").length, failed: assets.filter((_, index) => state[index] === "f") };
}

/** One sentence for the emoji and one for the letters of the languages, each with the way to ask again. */
export const PlayFontNotice: React.FC<{ failed: readonly string[] }> = ({ failed }) => {
  const { t } = useI18n();
  if (failed.length === 0) return null;
  const languages = failed.flatMap((asset) => fetchedAsset(asset)?.language ?? []);
  const sentences = [
    ...(languages.length > 0
      ? [t("viewport.cjk.notLoaded.whole", { language: [...new Set(languages)].map((tag) => t(`viewport.cjk.${tag}`)).join(", ") })]
      : []),
    ...(failed.length > languages.length ? [t("viewport.emoji.notLoaded.whole")] : []),
  ];
  return (
    <div className="lh-alert lh-alert--warning lh-play-font-note" role="status" data-testid="play-font-missing">
      <p>{sentences.join(" ")}</p>
      <Button variant="ghost" size="compact" onClick={() => failed.forEach((asset) => void fetchedAsset(asset)?.ensure())}>
        {t("viewport.emoji.retry")}
      </Button>
    </div>
  );
};
