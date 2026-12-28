import * as React from "react";
import type { LookPicture } from "./framePreview.ts";
import type { PlayVariants } from "./playNavigation.ts";

export type DrawLook = (
  frameId: string,
  looks: Readonly<Record<string, string>>,
  variants: PlayVariants,
  shownWidth: number,
  /** True once nobody waits for this part: it need not be drawn any more. */
  stale: () => boolean,
) => Promise<LookPicture | null>;

/**
 * The part of a frame that the current looks change, at the device pixels the frame takes on the screen.
 * The picture under it never carries looks: this is the only place a look is drawn. While a new set of
 * looks is being drawn the part that stands stays; one drawn for another frame, width, variant or
 * document is never shown, and a result for an older request is dropped.
 */
export function useLookRegion(input: {
  drawRegion: DrawLook | null;
  frameId: string | null;
  looks: Readonly<Record<string, string>>;
  variants: PlayVariants;
  /** Device px across the whole frame, as shown; null before the frame stands. */
  shownWidth: number | null;
  /** Changes with the document and with the fonts it can be drawn with. */
  documentKey: number | string;
}): LookPicture | null {
  const { drawRegion, frameId, looks, variants, shownWidth, documentKey } = input;
  const [drawn, setDrawn] = React.useState<{ of: string; picture: LookPicture } | null>(null);
  const of = JSON.stringify([frameId, variants, shownWidth, documentKey]);
  const looksKey = JSON.stringify(looks);
  const wanted = drawRegion !== null && frameId !== null && shownWidth !== null && Object.keys(looks).length > 0;
  React.useEffect(() => {
    if (!wanted) {
      setDrawn(null);
      return;
    }
    let cancelled = false;
    void drawRegion(frameId, looks, variants, shownWidth, () => cancelled)
      .then(async (picture) => {
        // Decoded before it is shown: the picture under it may be cut away for it in the same moment.
        if (picture && typeof Image !== "undefined" && "decode" in Image.prototype) {
          const image = new Image();
          image.src = picture.src;
          await image.decode().catch(() => undefined);
        }
        if (!cancelled) setDrawn(picture ? { of, picture } : null);
      })
      .catch(() => {
        if (!cancelled) setDrawn(null);
      });
    return () => {
      cancelled = true;
    };
    // `of` and `looksKey` describe the inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, of, looksKey, drawRegion]);
  return wanted && drawn?.of === of ? drawn.picture : null;
}
