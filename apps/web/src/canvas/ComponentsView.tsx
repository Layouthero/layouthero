// V5-F10 (0.3.7, C013): every component as a card, in place of the canvas. A view, not a page of
// the file: it changes no document. Pictures come from useComponentPictures, only for cards near
// the window, and the search is the insert list's own.
import * as React from "react";
import { ArrowLeft, Component as ComponentIcon, Search } from "lucide-react";
import {
  componentSource,
  componentsInUse,
  documentInUse,
  effectiveArtworkTheme,
  findComponents,
  setOfComponent,
  type Component,
  type Document,
} from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { useComponentPictures } from "./useComponentPictures.ts";
import { ComponentPlayground } from "./ComponentPlayground.tsx";
import { useInView } from "./useInView.ts";
import type { MatrixRenderLoader } from "./useMatrixRenders.ts";
import "./componentsView.css";

export interface ComponentsViewProps {
  document: Document;
  onClose: () => void;
  onInsertWithValues: (component: Component, combination: Record<string, string>, propertyValues: Record<string, unknown>) => string | null;
  onOpenSource: (component: Component) => void;
  loadRenderer?: MatrixRenderLoader | undefined;
  assetUrls?: Readonly<Record<string, string>> | undefined;
}

export const ComponentsView: React.FC<ComponentsViewProps> = ({ document, onClose, onInsertWithValues, onOpenSource, loadRenderer, assetUrls }) => {
  const { t, tCount } = useI18n();
  const [query, setQuery] = React.useState("");
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const shown = documentInUse(document);
  const all = componentsInUse(document);
  const found = query.trim() ? findComponents(all, query).map((entry) => entry.component) : all;
  const theme = effectiveArtworkTheme(document);
  const { seen, watch } = useInView();
  const pictures = useComponentPictures({ document: shown, loadRenderer, assetUrls, wanted: seen });
  const gridRef = React.useRef<HTMLDivElement | null>(null);
  const cardRefs = React.useRef(new Map<string, HTMLButtonElement>());
  const viewRef = React.useRef<HTMLDivElement | null>(null);
  const detailsRef = React.useRef<HTMLElement | null>(null);

  // In a narrow window the details stand below every card, so a choice brings them into view. Only the view
  // scrolls: `scrollIntoView` would move the frames around it too, and nobody could move those back.
  React.useEffect(() => {
    const view = viewRef.current;
    const details = detailsRef.current;
    if (!selectedId || !view || !details || !window.matchMedia?.("(max-width: 720px)").matches) return;
    view.scrollTop += details.getBoundingClientRect().top - view.getBoundingClientRect().top - 12;
  }, [selectedId]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const groups = React.useMemo(() => {
    const ordered: { name: string | null; components: Component[] }[] = [];
    const byName = new Map<string | null, Component[]>();
    for (const component of found) {
      const name = component.group ?? null;
      if (!byName.has(name)) {
        const list: Component[] = [];
        byName.set(name, list);
        ordered.push({ name, components: list });
      }
      byName.get(name)!.push(component);
    }
    return ordered.sort((a, b) => (a.name === null ? 1 : 0) - (b.name === null ? 1 : 0) || (a.name ?? "").localeCompare(b.name ?? ""));
  }, [found]);

  const selected = found.find((component) => component.id.value === selectedId) ?? null;

  const moveFocus = (from: string, delta: number) => {
    const ids = found.map((component) => component.id.value);
    const next = ids[Math.min(ids.length - 1, Math.max(0, ids.indexOf(from) + delta))];
    if (next) cardRefs.current.get(next)?.focus();
  };

  const onGridKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const id = target.closest("[data-component]")?.getAttribute("data-component");
    if (!id) return;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      moveFocus(id, 1);
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      moveFocus(id, -1);
    } else if (event.key === "Enter" && target instanceof HTMLButtonElement) {
      // Enter on a card button presses it; nothing to do here.
    }
  };

  // One pass over the pages for every count; a scan per card would be 500 scans a keystroke.
  const uses = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const page of document.manifest.pages) {
      for (const node of page.nodes) {
        if (node.kind === "instance" && node.component_ref) {
          counts.set(node.component_ref.value, (counts.get(node.component_ref.value) ?? 0) + 1);
        }
      }
    }
    return counts;
  }, [document]);
  const usageOf = (component: Component) => uses.get(component.id.value) ?? 0;

  return (
    <div ref={viewRef} className="lh-components-view" data-testid="components-view">
      <header className="lh-components-view-head">
        <button type="button" className="lh-button lh-button--ghost lh-button--compact" data-testid="components-view-back" onClick={onClose}>
          <ArrowLeft size={16} aria-hidden="true" />
          {t("view.back")}
        </button>
        <h2>{t("view.title")}</h2>
        <div className="lh-components-view-search">
          <Search size={16} aria-hidden="true" />
          <input
            data-testid="view-search"
            data-autofocus
            type="search"
            role="searchbox"
            aria-label={t("view.search")}
            placeholder={t("view.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </header>
      {found.length === 0 ? (
        <p className="lh-components-view-empty" role="status">{t("view.noResults", { query: query.trim() })}</p>
      ) : (
        <div className="lh-components-view-body">
          <div className="lh-components-view-grid" ref={gridRef} onKeyDown={onGridKeyDown}>
            {groups.map((group) => (
              <section key={group.name ?? "__ungrouped"} aria-label={group.name ?? t("view.noGroup")}>
                <h3>{group.name ?? t("view.noGroup")}</h3>
                <div className="lh-components-view-cards">
                  {group.components.map((component) => {
                    const picture = pictures[component.id.value];
                    const inSet = setOfComponent(document.component_sets, component.id.value);
                    return (
                      <button
                        key={component.id.value}
                        type="button"
                        ref={(element) => {
                          if (element) cardRefs.current.set(component.id.value, element);
                          else cardRefs.current.delete(component.id.value);
                        }}
                        data-component={component.id.value}
                        data-testid={`component-card-${component.id.value}`}
                        className={`lh-components-view-card${selectedId === component.id.value ? " lh-components-view-card--selected" : ""}`}
                        aria-pressed={selectedId === component.id.value}
                        aria-label={component.deprecation ? `${component.name} (${t("complib.deprecated")})` : component.name}
                        onClick={() => setSelectedId(component.id.value)}
                      >
                        <span ref={watch(component.id.value)} className="lh-components-view-card-picture" data-ground={theme}>
                          {picture ? (
                            <img src={picture.src} width={picture.width} height={picture.height} alt="" draggable={false} />
                          ) : (
                            <ComponentIcon size={20} aria-hidden="true" />
                          )}
                        </span>
                        <span className="lh-components-view-card-name">{component.name}</span>
                        {component.description ? <span className="lh-components-view-card-description">{component.description}</span> : null}
                        <span className="lh-components-view-card-meta">
                          {inSet ? <em className="lh-component-group-badge">{inSet.set.name}</em> : null}
                          {component.deprecation ? <em className="lh-component-group-badge">{t("complib.deprecated")}</em> : null}
                          <span>{tCount("view.uses", usageOf(component))}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
          {selected ? (
            <aside ref={detailsRef} className="lh-components-view-details" data-testid="components-view-details" aria-label={selected.name}>
              <h3>{selected.name}</h3>
              {selected.description ? <p dir="auto">{selected.description}</p> : null}
              <p>{tCount("view.uses", usageOf(selected))}</p>
              <ComponentPlayground
                document={document}
                component={selected}
                onInsert={onInsertWithValues}
                onGoToSource={componentSource(document, selected) ? () => onOpenSource(selected) : undefined}
                loadRenderer={loadRenderer}
                assetUrls={assetUrls}
              />
            </aside>
          ) : null}
        </div>
      )}
    </div>
  );
};
