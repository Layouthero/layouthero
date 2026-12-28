// V5-F05 (0.3.1): the value of any token as one short line of the list.

import { parseDimensionValue, resolveToken, styleFamilyName, type ArtworkTheme, type Document, type Token, type TokenResolver } from "@layouthero/core";
import { formatLocaleNumber } from "../i18n/format.ts";
import type { Locale, MessageKey } from "../i18n/index.ts";
import { hexCode } from "./TokenRow.tsx";

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

export function tokenValueText(document: Document, token: Token, theme: ArtworkTheme, locale: Locale, t: Translate, resolver?: TokenResolver): string {
  const resolved = resolver ? resolver.resolve(token.id, theme) : resolveToken(document.tokens, token.id, theme);
  if (!resolved.ok) return t("library.noValue");
  const typed = resolved.value.typed;
  const n = (value: number) => formatLocaleNumber(value, locale);
  switch (typed.kind) {
    case "color":
      return `${hexCode(typed.value)}${token.alias ? t("library.aliasSuffix") : ""}`;
    case "number":
      return n(typed.value);
    case "boolean":
      return t(typed.value ? "tokens.value.on" : "tokens.value.off");
    case "text":
      return `“${typed.value}”`;
    case "font_family":
      return typed.value;
    case "font_weight":
      return String(typed.value);
    case "text_case":
      return t(`textStyle.case.${typed.value}` as MessageKey);
    case "shadow": {
      const [first] = typed.value;
      if (typed.value.length !== 1 || !first) return t("tokens.value.shadows", { count: typed.value.length });
      return `${first.kind === "inner" ? `${t("surface.shadow.inner")} ` : ""}${n(first.offset_x)} ${n(first.offset_y)} ${n(first.blur)} ${n(first.spread)}`;
    }
    case "typography":
      return `${n(typed.value.font_size)}/${n(typed.value.line_height)} ${styleFamilyName(typed.value.font_family)} ${typed.value.font_weight}`;
    case "spacing":
    case "radius": {
      const authored = token.alias ? null : parseDimensionValue(token.value);
      return authored?.ok && authored.value.unit === "rem" ? `${n(authored.value.value)} rem = ${n(typed.value)} px` : `${n(typed.value)} px`;
    }
  }
}
