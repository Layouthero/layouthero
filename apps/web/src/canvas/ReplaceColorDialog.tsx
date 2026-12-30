// V5-F11 (C100): one color changed everywhere. The window says how many places of which kinds, what is left and
// why, and changes nothing until asked. The plan is the core's (`colorChange.ts`), the same MCP uses.
import * as React from "react";
import { useStateOf } from "../components/useStateOf.ts";
import {
  documentColors,
  parseColorValue,
  planColorChange,
  similarColors,
  type ApplyResult,
  type CommandResult,
  type Document,
  type Rgba,
  type ColorKind,
  type ColorPlace,
} from "@layouthero/core";
import { ColourField } from "../components/ColourField.tsx";
import { hexOf } from "../components/colour.ts";
import { Fieldset } from "../components/Fieldset.tsx";
import { EditorDialog } from "../editor/EditorDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import { layerWord, pageWord } from "../i18n/shownName.ts";
import { GrowingList } from "./GrowingList.tsx";
import type { CanvasBatch } from "./types.ts";

export interface ReplaceColorDialogProps {
  open: boolean;
  /** The color the window was opened for; null: the most used one. */
  color?: Rgba | null;
  document: Document;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onClose: () => void;
  onStatus?: (message: string) => void;
}

const KINDS: ColorKind[] = ["fill", "stroke", "gradient_stop", "shadow", "text_run", "page_canvas", "variable"];

/** The code of a color, with its opacity when it has one. */
const codeOf = (color: Rgba): string => (color.a === 255 ? hexOf(color) : `${hexOf(color)}${color.a.toString(16).padStart(2, "0").toUpperCase()}`);

const Swatch: React.FC<{ color: Rgba }> = ({ color }) => <span className="lh-library-swatch" style={{ backgroundColor: codeOf(color) }} aria-hidden="true" />;

/** The colors there are to change: those of layers, pages and saved styles, then those only a token holds. */
function offered(document: Document): Array<{ color: Rgba; places: number }> {
  const colors = documentColors(document);
  const known = new Set(colors.map((entry) => codeOf(entry.color)));
  for (const token of document.tokens) {
    if ((token.kind.kind !== "color" && token.kind.kind !== "shadow") || token.alias) continue;
    const held = [token.value, token.modes?.light, token.modes?.dark, ...Object.values(token.mode_values ?? {}).flatMap((entry) => [entry.value, entry.modes?.light, entry.modes?.dark])];
    // A shadow token holds a list of shadows, each with its color.
    for (const value of token.kind.kind === "shadow" ? held.flatMap((list) => (Array.isArray(list) ? (list as Array<{ color: unknown }>).map((item) => item.color) : [])) : held) {
      const parsed = parseColorValue(value);
      if (!parsed.ok || known.has(codeOf(parsed.value))) continue;
      known.add(codeOf(parsed.value));
      colors.push({ color: parsed.value, places: 0 });
    }
  }
  return colors;
}

export const ReplaceColorDialog: React.FC<ReplaceColorDialogProps> = ({ open, color, document, onCommand, onClose, onStatus }) => {
  const { t } = useI18n();
  const baseId = React.useId();
  // What was typed and ticked belongs to one opening of the window, on one color.
  const opening = `${open} ${color ? codeOf(color) : ""}`;
  const [fromCode, setFromCode] = useStateOf(opening, color ? codeOf(color) : "");
  const [to, setTo] = useStateOf<Rgba | null>(opening, null);
  const [error, setError] = useStateOf<string | null>(opening, null);

  const colors = React.useMemo(() => (open ? offered(document) : []), [open, document]);
  const pinned = fromCode ? parseColorValue(fromCode) : null;
  const from = colors.find((entry) => codeOf(entry.color) === fromCode)?.color ?? (pinned?.ok ? pinned.value : null) ?? color ?? colors[0]?.color ?? null;
  const code = from ? codeOf(from) : "";
  // The window stays on the color it showed when it opened, also when the file changes meanwhile and another color
  // becomes the most used one, or this one goes.
  React.useEffect(() => {
    if (open && !fromCode && code) setFromCode(code);
  }, [open, fromCode, code]); // eslint-disable-line react-hooks/exhaustive-deps
  const options = !from || colors.some((entry) => codeOf(entry.color) === code) ? colors : [{ color: from, places: 0 }, ...colors];
  const [variables, setVariables] = useStateOf<ReadonlySet<string>>(`${open} ${code}`, new Set());
  const [similar, setSimilar] = useStateOf<ReadonlySet<string>>(`${open} ${code}`, new Set());

  const near = React.useMemo(() => (from ? similarColors(colors, from) : []), [colors, code]); // eslint-disable-line react-hooks/exhaustive-deps
  const also = near.filter((entry) => similar.has(codeOf(entry.color))).map((entry) => entry.color);
  // The new color is the old one and no similar color is ticked: there is nothing to change.
  const same = to !== null && codeOf(to) === code && also.length === 0;
  // Which places there are does not depend on the new color; before one is chosen any other color finds them, and so
  // do the tokens of this color when the new one is the old one.
  const target = to && !same ? to : from ? { ...from, a: from.a === 255 ? 254 : 255 } : null;
  const plan = React.useMemo(
    () => (open && from && target ? planColorChange(document, { from, also, to: target, variables: [...variables] }) : null),
    [open, document, code, to, variables, similar], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const toggle = (set: ReadonlySet<string>, value: string): Set<string> => {
    const next = new Set(set);
    if (!next.delete(value)) next.add(value);
    return next;
  };

  const ready = plan !== null && to !== null && !same && plan.operations.length > 0;
  const apply = () => {
    if (!ready) return;
    const batch: CanvasBatch = { expected_revision: document.manifest.revision, operations: plan.operations };
    // No preview run first: the window is the preview, and a batch that cannot be applied changes nothing. A run of
    // its own doubled the time the page stands still.
    const result = onCommand(batch);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    onStatus?.(t("replaceColor.done", { count: plan.places.length }));
    onClose();
  };

  const counts = KINDS.map((kind) => [kind, plan?.places.filter((place) => place.kind === kind).length ?? 0] as const).filter(([, count]) => count > 0);
  const components = [...new Set(plan?.places.filter((place) => place.where === "component").map((place) => place.holderName))];
  const styles = [...new Set(plan?.places.filter((place) => place.where === "style").map((place) => place.holderName))];
  const onInstances = plan?.places.filter((place) => place.where === "instance").length ?? 0;
  const named = (place: ColorPlace) => (place.nodeName === undefined ? pageWord(place.holderName) : `${pageWord(place.holderName)} / ${layerWord(place.nodeName)}`);
  const row = (place: ColorPlace, index: number, reason?: string) => (
    <li key={index}>
      <span>{named(place)}</span> <span className="lh-change-head">{t(`replaceColor.kind.${place.kind}`)}</span>
      {reason ? <span className="lh-change-blocked">{reason}</span> : null}
    </li>
  );

  return (
    <EditorDialog open={open} title={t("replaceColor.title")} onClose={onClose} className="lh-editor-dialog--long">
      <div className="lh-command-palette">
        <h2>{t("replaceColor.title")}</h2>
        {from ? (
          <>
            <div className="lh-replace-color-from">
              <Swatch color={from} />
              <label htmlFor={`${baseId}-from`}>
                {t("replaceColor.from")}
                <select id={`${baseId}-from`} data-autofocus value={code} onChange={(event) => setFromCode(event.target.value)}>
                  {options.map((entry) => (
                    <option key={codeOf(entry.color)} value={codeOf(entry.color)}>
                      {t("replaceColor.option", { color: codeOf(entry.color), count: entry.places })}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="lh-replace-color-to">
              <label htmlFor={`${baseId}-to`}>{t("replaceColor.to")}</label>
              <ColourField id={`${baseId}-to`} name={t("replaceColor.to")} value={to} placeholder={t("replaceColor.choose")} alphaInCode onChange={setTo} />
            </div>
            {near.length > 0 ? (
              <Fieldset className="lh-page-choices">
                <legend>{t("replaceColor.similar")}</legend>
                {near.map((entry) => (
                  <label key={codeOf(entry.color)} className="lh-page-choice">
                    <input type="checkbox" checked={similar.has(codeOf(entry.color))} onChange={() => setSimilar((set) => toggle(set, codeOf(entry.color)))} />
                    <Swatch color={entry.color} />
                    <span>{t("replaceColor.option", { color: codeOf(entry.color), count: entry.places })}</span>
                  </label>
                ))}
              </Fieldset>
            ) : null}
            {plan && plan.variables.length > 0 ? (
              <Fieldset className="lh-page-choices">
                <legend>{t("replaceColor.variables")}</legend>
                {plan.variables.map((variable) => (
                  <label key={variable.id} className="lh-page-choice">
                    <input type="checkbox" checked={variables.has(variable.id)} onChange={() => setVariables((set) => toggle(set, variable.id))} />
                    <span>{t("replaceColor.variable", { name: variable.name, count: variable.layers })}</span>
                  </label>
                ))}
              </Fieldset>
            ) : null}
            {same ? (
              <div role="status" className="lh-replace-color-count">
                <p>{t("replaceColor.same")}</p>
              </div>
            ) : plan ? (
              <>
                <div role="status" className="lh-replace-color-count">
                  <p>{plan.places.length === 0 ? t("replaceColor.none") : t("replaceColor.places", { count: plan.places.length })}</p>
                  {counts.length > 0 ? <p>{counts.map(([kind, count]) => `${t(`replaceColor.kind.${kind}`)}: ${count}`).join(" · ")}</p> : null}
                  {components.length > 0 ? <p>{t("replaceColor.components", { names: components.join(", ") })}</p> : null}
                  {styles.length > 0 ? <p>{t("replaceColor.styles", { names: styles.join(", ") })}</p> : null}
                  {onInstances > 0 ? <p>{t("replaceColor.instances", { count: onInstances })}</p> : null}
                </div>
                {plan.places.length > 0 ? (
                  <details>
                    <summary>{t("replaceColor.showPlaces")}</summary>
                    <GrowingList
                      key={`${code} ${[...similar].join()} ${[...variables].join()}`}
                      items={plan.places.map((place, index) => ({ place, index }))}
                      label={t("replaceColor.showPlaces")}
                      more={(count) => t("replaceColor.more", { count })}
                      render={({ place, index }) => row(place, index)}
                    />
                  </details>
                ) : null}
                {plan.left.length > 0 ? (
                  <>
                    <p>{t("replaceColor.left", { count: plan.left.length })}</p>
                    <GrowingList
                      key={`left ${code} ${[...similar].join()}`}
                      items={plan.left.map((place, index) => ({ place, index }))}
                      label={t("replaceColor.leftList")}
                      more={(count) => t("replaceColor.more", { count })}
                      render={({ place, index }) => row(place, index, t(`replaceColor.reason.${place.reason}`, { holder: place.holderName }))}
                    />
                  </>
                ) : null}
              </>
            ) : null}
          </>
        ) : (
          <p role="status">{t("replaceColor.noColors")}</p>
        )}
        {error ? <p role="alert" className="lh-inspector-status lh-inspector-status--error">{error}</p> : null}
        <div className="lh-editor-dialog-actions">
          <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={onClose}>
            {t("replaceColor.cancel")}
          </button>
          <button type="button" className="lh-button lh-button--primary lh-button--compact" disabled={!ready} onClick={apply}>
            {t("replaceColor.apply")}
          </button>
        </div>
      </div>
    </EditorDialog>
  );
};
