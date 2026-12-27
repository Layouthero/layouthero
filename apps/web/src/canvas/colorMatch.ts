// V5-F05 (0.3.1): the color variables like a picked color: the same ones first, then near ones with the
// difference said. They are offered; nothing is bound by finding them.

import { effectiveArtworkTheme, resolveToken, scopeAllows, type Document, type TokenScope } from "@layouthero/core";
import { colorDistance } from "./colorSpaces.ts";

type Rgb = { r: number; g: number; b: number };

export interface ColorVariableOffer {
  id: string;
  name: string;
  color: Rgb & { a: number };
}

export interface ColorMatch extends ColorVariableOffer {
  /** 0 for the same color; otherwise how far it is, as a whole number from 1. */
  differs: number;
}

/** The furthest a color may be and still be called near: beyond it the eye sees another color. */
export const NEAR_COLOR = 5;
export const MAX_COLOR_MATCHES = 5;

/** The color variables that may be used where `scope` says, each with the color it gives now. */
export function colorOffers(document: Document, scope: TokenScope): ColorVariableOffer[] {
  const theme = effectiveArtworkTheme(document);
  return document.tokens.flatMap((token): ColorVariableOffer[] => {
    if (token.kind.kind !== "color" || !scopeAllows(token, scope)) return [];
    const resolved = resolveToken(document.tokens, token.id, theme);
    const typed = resolved.ok ? resolved.value.typed : null;
    return typed?.kind === "color" ? [{ id: token.id.value, name: token.name, color: { ...typed.value } }] : [];
  });
}

export function colorMatches(picked: Rgb, offers: readonly ColorVariableOffer[]): ColorMatch[] {
  return offers
    .map((offer, order) => {
      const same = offer.color.r === picked.r && offer.color.g === picked.g && offer.color.b === picked.b;
      const distance = same ? 0 : colorDistance(picked, offer.color);
      // A see-through variable is not the color that was seen, however near its own color is.
      return { match: { ...offer, differs: same ? 0 : Math.max(1, Math.round(distance)) }, distance, see: offer.color.a < 255 ? 1 : 0, order };
    })
    .filter((entry) => entry.distance <= NEAR_COLOR)
    .sort((a, b) => a.distance - b.distance || a.see - b.see || a.order - b.order)
    .slice(0, MAX_COLOR_MATCHES)
    .map((entry) => entry.match);
}
