// V5-F10 (0.3.7, C072): try a component before inserting it. The controls are the instance
// panel's own, the picture is the throw-away matrix render, and nothing is stored: the choices
// only become an instance when “Insert” is pressed, one undo step as usual.
import * as React from "react";
import { useStateOf } from "../components/useStateOf.ts";
import { Moon, Sun } from "lucide-react";
import {
  carryValues,
  nearestMember,
  ownsKey,
  propertyKey,
  setComponents,
  setOfComponent,
  type Component,
  type Document,
} from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { OverrideRow } from "./OverrideRow.tsx";
import { PropertyControl } from "./PropertyControl.tsx";
import { planMatrixRender, renderMatrixPlan, type MatrixRenderVariant } from "./matrixRender.ts";
import { loadCanvasRenderer } from "./wasmArtifact.ts";
import type { RustRenderer } from "@layouthero/renderer";
import { pngBytesToDataUrl } from "../projects/useProjectThumbnails.ts";
import { syncDocumentAssets } from "./rendererAssets.ts";
import type { MatrixRenderLoader } from "./useMatrixRenders.ts";
import "./playground.css";

export interface ComponentPlaygroundProps {
  document: Document;
  component: Component;
  onInsert: (component: Component, combination: Record<string, string>, propertyValues: Record<string, unknown>) => string | null;
  /** Only when the component has a source page to go to. */
  onGoToSource?: () => void;
  loadRenderer?: MatrixRenderLoader | undefined;
  assetUrls?: Readonly<Record<string, string>> | undefined;
}

type Picture =
  | { status: "loading" }
  | { status: "ready"; src: string; width: number; height: number }
  | { status: "words"; message: string };

function defaultsFor(component: Component): Record<string, string> {
  const defaults: Record<string, string> = {};
  for (const axis of component.variant_axes ?? []) if (axis.name && axis.default_value) defaults[axis.name] = axis.default_value;
  return defaults;
}

/** What the member shown owns; resting values stay in state for the way back, but are never drawn or inserted. */
function ownedValues(component: Component, values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([key]) => ownsKey(component, key)));
}

export const ComponentPlayground: React.FC<ComponentPlaygroundProps> = ({ document, component, onInsert, onGoToSource, loadRenderer, assetUrls }) => {
  const { t } = useI18n();
  // What is tried belongs to the component: another one starts again.
  const of = component.id.value;
  const [combination, setCombination] = useStateOf<Record<string, string>>(of, defaultsFor(component));
  const [propertyValues, setPropertyValues] = useStateOf<Record<string, unknown>>(of, {});
  const [theme, setTheme] = useStateOf<"light" | "dark">(of, "light");
  const [long, setLong] = useStateOf(of, false);
  const [insertFault, setInsertFault] = useStateOf<string | null>(of, null);
  const [picture, setPicture] = React.useState<Picture>({ status: "loading" });
  const rendererRef = React.useRef<Promise<RustRenderer> | null>(null);

  // A component of a set is tried as one member at a time: the selects show the member shown,
  // and a change of an axis asks the nearest member from the member shown, as the instance panel
  // does. The picture, the hint and the insert all draw that one member.
  const place = setOfComponent(document.component_sets, component.id.value);
  const [setMember, setSetMember] = useStateOf(of, place?.member ?? null);
  const shownMember = place ? (setMember ?? place.member) : null;
  const displayed = React.useMemo(() => {
    if (!place || !shownMember) return component;
    return setComponents(place.set, document.components).find((item) => item.id.value === shownMember.component_id.value) ?? component;
  }, [place, shownMember, document.components, component]);

  const axes = displayed.variant_axes ?? [];
  const properties = displayed.properties ?? [];
  const variant: MatrixRenderVariant = {
    id: theme,
    theme,
    widthScale: 1,
    longLabel: long,
  };

  React.useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const planned = planMatrixRender(document, displayed, combination, variant, ownedValues(displayed, propertyValues));
      if (!planned.ok) {
        if (!cancelled) setPicture({ status: "words", message: planned.reason === "no-long-label" ? t("playground.cannotLong") : t("playground.cannotDraw") });
        return;
      }
      try {
        rendererRef.current ??= (loadRenderer ?? loadCanvasRenderer)();
        const renderer = await rendererRef.current;
        await syncDocumentAssets(renderer, { ...document, manifest: { ...document.manifest, pages: [] } }, assetUrls ?? {}).settled;
        if (cancelled) return;
        const result = renderMatrixPlan(renderer, planned, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
        if (cancelled) return;
        if (result.status === "ready") {
          setPicture({ status: "ready", src: pngBytesToDataUrl(result.png), width: result.width, height: result.height });
        } else if (result.status === "skipped") {
          setPicture({ status: "words", message: result.reason === "no-long-label" ? t("playground.cannotLong") : t("playground.cannotDraw") });
        } else {
          setPicture({ status: "words", message: t("playground.cannotDraw") });
        }
      } catch {
        if (!cancelled) setPicture({ status: "words", message: t("playground.cannotDraw") });
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [document, displayed, combination, theme, long, propertyValues, loadRenderer, assetUrls, t]);

  React.useEffect(() => () => void rendererRef.current?.then((renderer) => renderer.dispose()), []);

  const setProperty = (key: string, value: unknown) => setPropertyValues((before) => ({ ...before, [key]: value }));
  const resetProperty = (key: string) =>
    setPropertyValues((before) => {
      const next = { ...before };
      delete next[key];
      return next;
    });

  return (
    <section className="lh-playground" data-testid="component-playground" aria-label={t("playground.title")}>
      <h4>{t("playground.title")}</h4>
      <div className="lh-playground-picture" data-ground={theme} data-testid="playground-picture">
        {picture.status === "ready" ? (
          <img src={picture.src} width={picture.width} height={picture.height} alt="" />
        ) : picture.status === "words" ? (
          <p role="status">{picture.message}</p>
        ) : (
          <p role="status" aria-label={t("playground.loading")} />
        )}
      </div>
      {place ? (
        <div className="lh-inspector-rows" data-testid="playground-set" role="group" aria-label={t("sets.title", { name: place.set.name })}>
          <p className="lh-inspector-group-label">{place.set.name}</p>
          {place.set.axes.map((axis, at) => {
            const current = shownMember ?? place.member;
            const value = current.values[at]!;
            const off = axis.switch_on === undefined || axis.values.length !== 2 ? undefined : axis.values.find((item) => item !== axis.switch_on);
            const standIn = (asked: string) => {
              const wanted = current.values.map((item, index) => (index === at ? asked : item));
              return place.set.members.some((member) => member.values.every((item, index) => item === wanted[index]))
                ? null
                : nearestMember(place.set, current.values, { [axis.name]: asked })?.values.join(" / ") ?? null;
            };
            const ask = (asked: string) => {
              const next = nearestMember(place.set, current.values, { [axis.name]: asked }) ?? current;
              if (next.component_id.value === current.component_id.value) {
                setSetMember(next);
                return;
              }
              const target = setComponents(place.set, document.components).find((item) => item.id.value === next.component_id.value);
              if (target) {
                // Carry the values as a change of variant on an instance does: what the new
                // member knows goes with it, the rest rests, and the combination starts afresh.
                setPropertyValues(carryValues(document, propertyValues, place.set, displayed, target).overrides);
                setCombination(defaultsFor(target));
              }
              setSetMember(next);
            };
            return (
              <div key={axis.name} className="lh-inspector-row" data-testid={`playground-set-axis-${axis.name}`}>
                <label htmlFor={`playground-set-${axis.name}`}>{axis.name}</label>
                {off ? (
                  <span className="lh-inspector-token-row">
                    <label className="lh-check-target">
                      <input
                        id={`playground-set-${axis.name}`}
                        type="checkbox"
                        checked={value === axis.switch_on}
                        onChange={(event) => ask(event.currentTarget.checked ? axis.switch_on! : off!)}
                      />
                    </label>
                  </span>
                ) : (
                  <select
                    id={`playground-set-${axis.name}`}
                    className="lh-inspector-input"
                    value={value}
                    onChange={(event) => ask(event.currentTarget.value)}
                  >
                    {axis.values.map((item) => (
                      <option key={item} value={item}>
                        {standIn(item) ? t("sets.choiceMissing", { value: item, variant: standIn(item)! }) : item}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            );
          })}
          <p className="lh-inspector-hint">{t("playground.setMember", { name: displayed.name })}</p>
        </div>
      ) : null}
      {axes.length === 0 && properties.length === 0 && !place ? (
        <p className="lh-playground-hint">{t("playground.noControls")}</p>
      ) : (
        <div className="lh-playground-controls">
          {axes.map((axis) => (
            <div key={axis.name} className="lh-inspector-row" data-testid={`playground-axis-${axis.name}`}>
              <label htmlFor={`playground-axis-${axis.name}`}>{axis.name}</label>
              <select
                id={`playground-axis-${axis.name}`}
                className="lh-inspector-input"
                value={combination[axis.name] ?? axis.default_value}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  setCombination((before) => ({ ...before, [axis.name!]: next }));
                }}
              >
                {axis.values.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {properties.map((prop) => {
            const key = propertyKey(prop);
            const overridden = Object.prototype.hasOwnProperty.call(propertyValues, key);
            return (
              <OverrideRow
                key={key}
                htmlFor={`playground-${key}`}
                name={prop.name}
                state={overridden ? t("instProps.overridden") : t("instProps.default")}
                reset={overridden ? { label: t("instProps.reset", { name: prop.name }), disabled: false, onReset: () => resetProperty(key) } : null}
                data-property-name={prop.name}
              >
                <PropertyControl
                  id={`playground-${key}`}
                  name={prop.name}
                  labelled
                  document={document}
                  component={displayed}
                  overrideKey={key}
                  values={propertyValues}
                  property={prop}
                  value={propertyValues[key] ?? prop.default}
                  disabled={false}
                  onSet={(next) => setProperty(key, next)}
                  onReset={() => resetProperty(key)}
                />
              </OverrideRow>
            );
          })}
        </div>
      )}
      <div className="lh-playground-toggles">
        {/* The same switch as the theme of the library. */}
        <div className="lh-library-theme">
          <div className="lh-library-segmented" role="group" aria-label={t("playground.theme")}>
            {(
              [
                ["light", "playground.theme.light", Sun],
                ["dark", "playground.theme.dark", Moon],
              ] as const
            ).map(([mode, label, Icon]) => (
              <button
                key={mode}
                type="button"
                className={`lh-library-seg ${theme === mode ? "lh-library-seg--active" : ""}`}
                aria-pressed={theme === mode}
                title={t(label)}
                data-testid={`playground-theme-${mode}`}
                onClick={() => setTheme(mode)}
              >
                <Icon size={14} aria-hidden="true" />
                <span className="lh-sr-only">{t(label)}</span>
              </button>
            ))}
          </div>
        </div>
        <label className="lh-playground-long">
          <input
            type="checkbox"
            data-testid="playground-long"
            checked={long}
            onChange={(event) => setLong(event.target.checked)}
          />
          {t("playground.long")}
        </label>
      </div>
      {(displayed.slots ?? []).length > 0 ? (
        <div className="lh-playground-slots">
          <h5>{t("playground.slots")}</h5>
          <ul>
            {(displayed.slots ?? []).map((slot) => {
              const preferred = (slot.preferred ?? [])
                .flatMap((wanted) => document.components.find((item) => item.id.value === wanted.value) ?? [])
                .map((item) => item.name);
              return (
                <li key={slot.id ?? slot.name}>
                  <strong>{slot.name}</strong>
                  {slot.description ? ` — ${slot.description}` : ""}
                  {preferred.length > 0 ? <> ({preferred.join(", ")})</> : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <div className="lh-playground-actions">
        <button type="button" className="lh-button lh-button--primary lh-button--compact" data-testid="playground-insert" onClick={() => setInsertFault(onInsert(displayed, combination, ownedValues(displayed, propertyValues)))}>
          {t("playground.insert")}
        </button>
        {insertFault ? (
          <p role="alert" className="lh-playground-insert-fault">{insertFault}</p>
        ) : null}
        {onGoToSource ? (
          <button type="button" className="lh-button lh-button--ghost lh-button--compact" data-testid="components-view-source" onClick={onGoToSource}>
            {t("view.goToSource")}
          </button>
        ) : null}
        <button
          type="button"
          className="lh-button lh-button--ghost lh-button--compact"
          data-testid="playground-reset"
          onClick={() => {
            setCombination(defaultsFor(displayed));
            setPropertyValues({});
            setTheme("light");
            setLong(false);
            if (place) setSetMember(place.member);
          }}
        >
          {t("playground.reset")}
        </button>
      </div>
      {place ? <p className="lh-playground-hint">{t("playground.inSet", { name: place.set.name })}</p> : null}
    </section>
  );
};
