// V5-F10 (C014): the pictures of the components of one published version of the library, as that version has them.
import * as React from "react";
import { Component as ComponentIcon } from "lucide-react";
import { effectiveArtworkTheme, type Document, type LibraryRelease } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import type { MatrixRenderLoader } from "./useMatrixRenders.ts";
import { useComponentPictures } from "./useComponentPictures.ts";
import { useInView } from "./useInView.ts";

export interface ReleasePicturesProps {
  document: Document;
  release: LibraryRelease;
  loadRenderer?: MatrixRenderLoader | undefined;
  assetUrls?: Readonly<Record<string, string>> | undefined;
}

export const ReleasePictures: React.FC<ReleasePicturesProps> = (props) => {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  return (
    <details className="lh-release-components" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t("versions.releases.show")}</summary>
      {/* Drawn only when asked for. */}
      {open ? <Pictures {...props} /> : null}
    </details>
  );
};

const Pictures: React.FC<ReleasePicturesProps> = ({ document, release, loadRenderer, assetUrls }) => {
  // The version keeps its components and sets; tokens and fonts are those of the project, as on the canvas under a pin.
  const published = React.useMemo(() => {
    const { component_sets: _sets, ...rest } = document;
    return { ...rest, components: release.components, ...(release.component_sets ? { component_sets: release.component_sets } : {}) };
  }, [document, release]);
  const { seen, watch } = useInView();
  const pictures = useComponentPictures({ document: published, loadRenderer, assetUrls, wanted: seen });
  return (
    <ul className="lh-component-cards">
      {release.components.map((component) => {
        const id = component.id.value;
        const picture = pictures[id];
        return (
          <li key={id} ref={watch(id)} className="lh-component-card">
            <span className="lh-component-picture" data-ground={effectiveArtworkTheme(document)}>
              {picture ? <img src={picture.src} width={picture.width} height={picture.height} alt="" draggable={false} /> : <ComponentIcon size={20} aria-hidden="true" />}
            </span>
            <span className="lh-component-name">{component.name}</span>
          </li>
        );
      })}
    </ul>
  );
};
