import type * as React from "react";
import type { LookPicture } from "./framePreview.ts";
import { controlKey } from "./controls.ts";
import type { PlayControlOverlay } from "./HotspotOverlay.tsx";

const percent = (part: number, whole: number) => `${(part / whole) * 100}%`;

/** The part of a frame a look changes, laid on the picture: its place is told in the picture's own pixels. */
export function LookLayer({ picture }: { picture: LookPicture | null }) {
  if (!picture) return null;
  return (
    <img
      className="lh-play-region"
      src={picture.src}
      alt=""
      aria-hidden="true"
      data-testid="play-region"
      style={{
        left: percent(picture.x, picture.pictureWidth),
        top: percent(picture.y, picture.pictureHeight),
        width: percent(picture.width, picture.pictureWidth),
        height: percent(picture.height, picture.pictureHeight),
        ...(picture.hidden
          ? { clipPath: `inset(${percent(picture.hidden[0], picture.height)} ${percent(picture.hidden[1], picture.width)} ${percent(picture.hidden[2], picture.height)} ${percent(picture.hidden[3], picture.width)})` }
          : {}),
      }}
    />
  );
}

/** The controls at their places in a frame a look made another size, each with the place it has at rest. */
export function grownControls(controls: readonly PlayControlOverlay[], grown: LookPicture["grown"]): readonly PlayControlOverlay[] {
  if (!grown) return controls;
  return controls.map((entry) => ({ ...entry, rect: grown.controlRects[controlKey(entry.control)] ?? entry.rect, restRect: entry.rect }));
}

/**
 * The style of the picture under a look. Where the look leaves pixels less than opaque, laying it over
 * would let the rest look through: the same rectangle is cut out of the picture below. The outer edge
 * lies well outside the picture, so its shadow stays.
 */
export function underLook(picture: LookPicture | null): React.CSSProperties | undefined {
  // A frame that changed its size is drawn whole: nothing of the picture at rest is shown, but it keeps its words.
  if (picture?.grown) return { opacity: 0 };
  if (!picture || picture.opaque) return undefined;
  const [above, after_, below, ahead] = picture.hidden ?? [0, 0, 0, 0];
  const [left, top] = [percent(picture.x + ahead, picture.pictureWidth), percent(picture.y + above, picture.pictureHeight)];
  const [right, bottom] = [percent(picture.x + picture.width - after_, picture.pictureWidth), percent(picture.y + picture.height - below, picture.pictureHeight)];
  const [before, after] = ["-64px", "calc(100% + 64px)"];
  return {
    clipPath: `polygon(evenodd, ${before} ${before}, ${after} ${before}, ${after} ${after}, ${before} ${after}, ${before} ${before}, ${left} ${top}, ${left} ${bottom}, ${right} ${bottom}, ${right} ${top}, ${left} ${top})`,
  };
}
