import * as React from "react";
import { Component as ComponentIcon } from "lucide-react";
import { effectiveArtworkTheme, type Document } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { useComponentPictures } from "./useComponentPictures.ts";
import { LeftOutMark } from "../components/LeftOutNote.tsx";
import { dragSource } from "./libraryDrag.ts";
import type { MatrixRenderLoader } from "./useMatrixRenders.ts";

/** How many components the overview shows before "Show all". */
const SHOWN = 4;

/** The first components of the library as pictures, on top of its overview. */
export const LibraryComponentCards: React.FC<{
  document: Document;
  loadRenderer?: MatrixRenderLoader | undefined;
  assetUrls?: Readonly<Record<string, string>> | undefined;
  /** Opens a component in its section; null opens the section. */
  onOpen: (componentId: string | null) => void;
}> = ({ document, loadRenderer, assetUrls, onOpen }) => {
  const { t } = useI18n();
  const components = document.components.slice(0, SHOWN);
  // Only what is shown is drawn.
  const drawn = React.useMemo(() => ({ ...document, components: document.components.slice(0, SHOWN) }), [document]);
  const pictures = useComponentPictures({ document: drawn, loadRenderer, assetUrls });
  if (components.length === 0) return null;
  return (
    <>
      <ul className="lh-component-cards">
        {components.map((component) => {
          const picture = pictures[component.id.value];
          return (
            <li key={component.id.value} className="lh-component-card" {...dragSource({ componentId: component.id.value })}>
              <button type="button" className="lh-library-row" title={t("complib.dragHint")} onClick={() => onOpen(component.id.value)}>
                <span className="lh-component-picture" data-ground={effectiveArtworkTheme(document)}>
                  {picture ? <img src={picture.src} width={picture.width} height={picture.height} alt="" draggable={false} /> : <ComponentIcon size={20} aria-hidden="true" />}
                  <LeftOutMark names={picture?.leftOut} />
                </span>
                <span className="lh-component-name">{component.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {document.components.length > SHOWN ? (
        <button type="button" className="lh-library-add" onClick={() => onOpen(null)}>
          {t("library.allComponents", { count: document.components.length })}
        </button>
      ) : null}
    </>
  );
};
