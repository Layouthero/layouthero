import * as React from "react";
import { Link2, Moon, Sun, TriangleAlert } from "lucide-react";
import { type ColorValue, colorValueToHex, tokenResolver, type TokenResolver, type ProjectFont, type Token } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { styleSampleFont } from "./engineFaces.ts";

/** The code of a colour as the whole interface writes it: with capitals. */
export const hexCode = (value: ColorValue): string => colorValueToHex(value).toUpperCase();

/** Whether a value for the dark theme was set, in the token itself or in the one it takes its value from. */
function hasOwnDark(resolver: TokenResolver, token: Token): boolean {
  const seen = new Set<string>();
  for (let at: Token | undefined = token; at && !seen.has(at.id.value); at = resolver.get(at.alias?.value ?? "")) {
    seen.add(at.id.value);
    if (at.modes?.dark != null) return true;
  }
  return false;
}

/** A colour token as it looks in the light and in the dark theme. */
export const TokenSwatches: React.FC<{ tokens: readonly Token[]; token: Token; resolver?: TokenResolver }> = ({ tokens, token, resolver }) => {
  const { t } = useI18n();
  // A list hands in one resolver for all its rows; alone, the colors make their own.
  const own = resolver ?? tokenResolver(tokens);
  const codeIn = (theme: "light" | "dark") => {
    const result = own.resolve(token.id, theme);
    return result.ok && result.value.typed.kind === "color" ? hexCode(result.value.typed.value) : null;
  };
  const light = codeIn("light");
  const dark = codeIn("dark") ?? light;
  // One colour for both themes is one swatch: two equal ones would look like two values.
  if (light !== null && light === dark && !hasOwnDark(own, token)) {
    return (
      <span className="lh-library-swatches">
        <span className="lh-library-swatch lh-library-swatch--both" style={{ backgroundColor: light }} title={t("library.swatch.both", { value: light })} />
      </span>
    );
  }
  return (
    <span className="lh-library-swatches">
      <span className="lh-library-swatch" style={light ? { backgroundColor: light } : undefined} title={t("library.swatch.light", { value: light ?? t("library.noValueError") })} />
      <span className="lh-library-swatch" style={dark ? { backgroundColor: dark } : undefined} title={t("library.swatch.dark", { value: dark ?? t("library.noValueError") })} />
    </span>
  );
};

/** What the two colours in front of a name are, over their columns. A screen reader hears it with each of them. */
export const SwatchLegend: React.FC = () => {
  const { t } = useI18n();
  return (
    <p className="lh-library-legend" aria-hidden="true">
      <Sun size={12} />
      <Moon size={12} />
      {t("library.swatch.legend")}
    </p>
  );
};

/** A distance or a corner as it looks. Large ones stop at the edge of their place; the number says the rest. */
export const MetricSample: React.FC<{ kind: "spacing" | "radius"; px: number }> = ({ kind, px }) => (
  <span className={`lh-library-sample lh-library-sample--${kind}`} aria-hidden="true">
    <i style={kind === "spacing" ? { width: Math.max(1, Math.min(px, 20)) } : { borderStartStartRadius: Math.min(px, 14) }} />
  </span>
);

/** Two letters in the family and the weight of a text style. */
export const TypeSample: React.FC<{ family: string; weight: number; fonts?: readonly ProjectFont[] }> = ({ family, weight, fonts }) => (
  <span className="lh-library-sample" aria-hidden="true" style={styleSampleFont(family, weight, fonts)}>
    Aa
  </span>
);

/** One token of the library on one line: open it, and give it to the selected layer. */
export const TokenRow: React.FC<{
  name: string;
  /** The group whose heading stands over the row: the eye does not need it again in every name. */
  group?: string;
  value: string;
  /** More about the value, read with the row and shown with its whole name: the family and the weight of a style. */
  detail?: string;
  /** What the person who saved it wrote about it, under its value. */
  about?: string | null | undefined;
  /** How often the token is used. Read with the row and shown when the pointer rests on it. */
  uses: string;
  active: boolean;
  /** Set for a row that opens more under itself. */
  expanded?: boolean;
  onOpen: () => void;
  bind?: { label: string; onBind: () => void } | null;
  /** The whole name, when the row shows only the end of it. */
  title?: string;
  /** Something about the uses needs a look: the row says it and is marked. */
  warn?: boolean;
  /** A box to tick in front of the row, for the changes of many at once. */
  check?: { label: string; checked: boolean; onChange: () => void } | null;
  /** How the token looks, in front of the name. */
  children?: React.ReactNode;
}> = ({ name, group, value, detail, about, uses, active, expanded, onOpen, bind, title, warn, check, children }) => (
  <li className="lh-library-token-item">
    {check ? (
      <label className="lh-token-check">
        <input type="checkbox" checked={check.checked} onChange={check.onChange} />
        <span className="lh-sr-only">{check.label}</span>
      </label>
    ) : null}
    <button type="button" className={`lh-library-row ${active ? "lh-library-row--active" : ""}`} title={[title ?? name, value, detail, about, uses].filter(Boolean).join(" · ")} aria-expanded={expanded} onClick={onOpen}>
      {children}
      {warn ? <TriangleAlert className="lh-token-warn" size={13} aria-hidden="true" /> : null}
      <span className="lh-library-text">
        <span className="lh-library-name" dir="auto">
          {group && /^[./]./u.test(name.slice(group.length)) && name.startsWith(group) ? (
            <>
              <span className="lh-library-name-group">{name.slice(0, group.length + 1)}</span>
              {name.slice(group.length + 1)}
            </>
          ) : (
            name
          )}
        </span>
        {/* While rows are ticked, the name has the room of the value; the title and a screen reader keep it. */}
        <span className={check ? "lh-sr-only" : "lh-library-meta"}>
          {/* A code such as #FBF6EE reads from the left in every language. */}
          <bdi>{value}</bdi>
          <span className="lh-sr-only">{detail ? ` · ${detail}` : ""} · {uses}</span>
        </span>
        {about ? (
          <span className="lh-library-about" dir="auto">
            {about}
          </span>
        ) : null}
      </span>
    </button>
    {bind ? (
      <button type="button" className="lh-inspector-button lh-inspector-button--icon lh-surface-tool" title={bind.label} onClick={bind.onBind}>
        <Link2 size={14} aria-hidden="true" />
        <span className="lh-sr-only">{bind.label}</span>
      </button>
    ) : null}
  </li>
);
