// What is wrong with a link of a layer or of a word, said beside it and always inside the frame: the
// picture of the frame clips what reaches past its edges.
import * as React from "react";

export const BrokenLinkBadge: React.FC<{
  /** The link, inside the frame, in frame px. */
  box: { x: number; y: number; width: number; height: number };
  frameWidth: number;
  frameHeight: number;
  zIndex?: number;
  children: React.ReactNode;
}> = ({ box, frameWidth, frameHeight, zIndex, children }) => {
  const side = box.y + box.height + 32 <= frameHeight ? "below" : box.y >= 32 ? "above" : "in";
  const end = box.x + box.width / 2 > frameWidth / 2;
  // The free room before the sentence, from the edge it is lined up with. It gives way when the sentence
  // is longer than what is left beside the link.
  const across = end ? frameWidth - box.x - box.width : box.x;
  const down = side === "above" ? frameHeight - box.y : side === "below" ? box.y + box.height : box.y;
  const style = { "--across": `${(across / frameWidth) * 100}%`, "--down": `${(down / frameHeight) * 100}%`, zIndex } as React.CSSProperties;
  return (
    <span className="lh-play-note" data-side={side} data-end={end || undefined} style={style} aria-hidden="true">
      <span className="lh-play-note-row">
        <span className="lh-play-note-text">{children}</span>
      </span>
    </span>
  );
};
