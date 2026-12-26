// V5-F09: the icons of the built-in sets, searched and put on the canvas, or in place of the selected icons.
import * as React from "react";
import { iconDrawingOf, searchIcons, ICON_SET_TITLES, type Document, type IconDrawing, type IconSet } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { loadIcons, type LoadedIcons } from "../icons/iconData.ts";
import { POLISH_ICON_WORDS } from "../icons/polishWords.ts";
import { IconGrid, type IconItem } from "./IconGrid.tsx";
import { curvesPath, firstIcons, projectIcons, ICON_WEIGHT_NAMES } from "./iconCommands.ts";

export interface IconPanelProps {
  document: Document;
  /** How many layers the next choice replaces the drawing of; 0 inserts a new one. */
  swapping: number;
  onCancelSwap: () => void;
  /** Answers what was wrong, or null. */
  onChoose: (drawing: IconDrawing) => string | null;
  onStatus?: (message: string) => void;
}

const setItem = (set: IconSet, name: string, weight: string | undefined): IconItem => {
  const used = set.weights ? weight : undefined;
  return {
    key: `${set.id}:${name}${used && used !== "regular" ? `:${used}` : ""}`,
    name,
    setTitle: set.title,
    grid: set.grid,
    d: set.path(name, used) ?? "",
    ...(set.line !== undefined ? { line: set.line } : {}),
    drawing: () => iconDrawingOf(set, name, used),
  };
};

const usedItem = (drawing: IconDrawing): IconItem => ({
  key: `${drawing.icon.set}:${drawing.icon.name}:${drawing.icon.weight ?? ""}`,
  name: drawing.icon.name,
  setTitle: ICON_SET_TITLES[drawing.icon.set] ?? drawing.icon.set,
  grid: drawing.drawing_box.width,
  d: curvesPath(drawing.curves),
  ...(drawing.drawing_box.line_width !== undefined ? { line: drawing.drawing_box.line_width } : {}),
  drawing: () => drawing,
});

export const IconPanel: React.FC<IconPanelProps> = ({ document, swapping, onCancelSwap, onChoose, onStatus }) => {
  const { t, locale } = useI18n();
  const id = React.useId();
  const [query, setQuery] = React.useState("");
  const [setFilter, setSetFilter] = React.useState("");
  const [weight, setWeight] = React.useState("regular");
  const [loaded, setLoaded] = React.useState<LoadedIcons | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);

  const load = React.useCallback(async (wanted: string) => setLoaded(await loadIcons([wanted])), []);
  React.useEffect(() => {
    void load(weight);
  }, [load, weight]);
  // With the network back, the sets that were missing are read.
  React.useEffect(() => {
    const again = () => void load(weight);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [load, weight]);

  const sets = loaded?.sets ?? [];
  const phosphor = sets.find((set) => set.id === "phosphor");
  // Without the drawings of the chosen weight the set shows its regular ones.
  const weightRead = !phosphor || phosphor.path(phosphor.names[0]!, weight) !== undefined;
  const drawn = weightRead ? weight : "regular";

  const words = locale === "pl" ? POLISH_ICON_WORDS : undefined;
  const items = React.useMemo(
    () =>
      firstIcons(searchIcons(sets, query, { ...(words ? { words } : {}), ...(setFilter ? { set: setFilter } : {}) }), query).map((hit) =>
        setItem(sets.find((set) => set.id === hit.set)!, hit.name, drawn),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loaded, query, setFilter, drawn, words],
  );

  const offline = (loaded?.missing.length ?? 0) > 0;
  const used = React.useMemo(() => {
    if (!offline) return [];
    const missing = new Set(loaded!.missing);
    const wanted = query.trim().toLowerCase();
    return projectIcons(document)
      .filter((drawing) => (missing.has(drawing.icon.set) || sets.length === 0) && drawing.icon.name.includes(wanted))
      .map(usedItem);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document, loaded, query]);

  const choose = (item: IconItem) => {
    const drawing = item.drawing();
    const fault = typeof drawing === "string" ? drawing : onChoose(drawing);
    setMessage(fault);
    if (fault) onStatus?.(fault);
  };

  return (
    <div className="lh-icons" data-testid="icon-panel">
      {swapping > 0 ? (
        <div className="lh-icons-swap" role="status">
          <span>{swapping === 1 ? t("icons.swapOne") : t("icons.swapMany", { count: swapping })}</span>
          <button type="button" className="lh-inspector-button" onClick={onCancelSwap}>
            {t("icons.cancel")}
          </button>
        </div>
      ) : null}
      <label className="lh-sr-only" htmlFor={`${id}-query`}>{t("icons.search")}</label>
      <input
        id={`${id}-query`}
        type="search"
        className="lh-inspector-input lh-icons-search"
        placeholder={t("icons.search")}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
      />
      <div className="lh-icons-filters">
        <label className="lh-sr-only" htmlFor={`${id}-set`}>{t("icons.set")}</label>
        <select id={`${id}-set`} className="lh-inspector-input" value={setFilter} onChange={(event) => setSetFilter(event.currentTarget.value)}>
          <option value="">{t("icons.allSets")}</option>
          {sets.map((set) => (
            <option key={set.id} value={set.id}>{set.title}</option>
          ))}
        </select>
        {phosphor && setFilter !== "lucide" ? (
          <>
            <label className="lh-sr-only" htmlFor={`${id}-weight`}>{t("icons.weightOf")}</label>
            <select id={`${id}-weight`} className="lh-inspector-input" title={t("icons.weightOf")} value={weight} onChange={(event) => setWeight(event.currentTarget.value)}>
              {(phosphor.weights ?? []).map((entry) => (
                <option key={entry} value={entry}>{ICON_WEIGHT_NAMES[entry] ? t(ICON_WEIGHT_NAMES[entry]!) : entry}</option>
              ))}
            </select>
          </>
        ) : null}
      </div>
      {!loaded ? <p className="lh-inspector-hint" role="status">{t("icons.loading")}</p> : null}
      {offline ? <p className="lh-inspector-hint" role="status" data-testid="icons-offline">{t("icons.offline")}</p> : null}
      {!weightRead ? <p className="lh-inspector-hint" role="status">{t("icons.weightMissing")}</p> : null}
      {message ? <p className="lh-inspector-hint" role="alert">{message}</p> : null}
      {loaded && sets.length > 0 ? (
        <>
          <p className="lh-inspector-hint" aria-live="polite" data-testid="icon-count">
            {items.length === 0 ? t("icons.none") : t("icons.count", { count: items.length })}
          </p>
          <IconGrid label={t("icons.grid")} items={items} onChoose={choose} />
        </>
      ) : null}
      {offline && used.length > 0 ? (
        <>
          <h3 className="lh-inspector-group-label">{t("icons.used")}</h3>
          <IconGrid label={t("icons.used")} items={used} onChoose={choose} />
        </>
      ) : null}
      <p className="lh-inspector-hint lh-icons-license">{t("icons.licenses")}</p>
    </div>
  );
};

export default IconPanel;
