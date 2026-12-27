import * as React from "react";

export interface LiftFont {
  fontFamily?: string | undefined;
  fontWeight?: number | string | undefined;
  fontSize: string;
}

/**
 * Px a browser lifts a line for being asked for the true widths of its letters (`text-rendering: geometricPrecision`):
 * 1 in Chrome on Linux at every second size, 0 elsewhere. An exported page asks inside its lines (`lh__letters`), so it
 * is not lifted; a text area has no inside, so the field of the canvas is moved down by this much.
 */
export function textLift(document: Document, font: LiftFont): number {
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  Object.assign(probe.style, { position: "absolute", visibility: "hidden", left: "0", top: "0", width: "1000px", lineHeight: "2", fontFamily: font.fontFamily ?? "", fontWeight: String(font.fontWeight ?? ""), fontSize: font.fontSize });
  const [usual, exact] = (["auto", "geometricPrecision"] as const).map((rendering) => {
    const line = document.createElement("div");
    line.style.textRendering = rendering;
    // An empty inline block stands on the baseline of its line.
    const foot = document.createElement("span");
    Object.assign(foot.style, { display: "inline-block", width: "1px", height: "0" });
    line.append("x", foot);
    probe.append(line);
    return () => foot.getBoundingClientRect().bottom - line.getBoundingClientRect().top;
  });
  document.body.append(probe);
  const lift = usual!() - exact!();
  probe.remove();
  return Number.isFinite(lift) ? Math.round(lift * 100) / 100 : 0;
}

/** `textLift` of a font, measured again when a face has come. */
export function useTextLift({ fontFamily, fontWeight, fontSize }: LiftFont): number {
  const [lift, setLift] = React.useState(0);
  React.useLayoutEffect(() => {
    const measure = () => setLift(textLift(document, { fontFamily, fontWeight, fontSize }));
    measure();
    const fonts = document.fonts as FontFaceSet | undefined;
    fonts?.addEventListener?.("loadingdone", measure);
    return () => fonts?.removeEventListener?.("loadingdone", measure);
  }, [fontFamily, fontWeight, fontSize]);
  return lift;
}
