// The frames of a page as pictures: a press puts a frame on the list of images to export, another press takes it off.
// The button in the corner of a card opens the export window for that frame alone.
import * as React from "react";
import { Check, Frame, ImageDown, Plus } from "lucide-react";
import { Button } from "../components/Button.tsx";
import type { LocalProject } from "../components/LocalProjectContext.ts";
import type { Document } from "@layouthero/core";
import { LeftOutMark, leftOutWords } from "../components/LeftOutNote.tsx";
import { onePiece, useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { pictureShape, useFramePictures } from "../play/useFramePictures.ts";
import { useFrameRenderer } from "../play/useFrameRenderer.ts";
import { useNearViewport } from "../projects/useNearViewport.ts";

export interface ExportFrame {
  id: string;
  name: string;
  rect: { x: number; y: number; width: number; height: number };
  /** The area of this frame, when it is on the list. */
  added?: string;
}

export interface ExportFramesProps {
  project: LocalProject;
  frames: readonly ExportFrame[];
  /** Draw the card from this document instead of the whole project, e.g. with private layers left out. */
  reduce?: (document: Document) => Document;
  onPress: (frame: ExportFrame) => void;
  onPicture: (frame: ExportFrame) => void;
}

export function ExportFrames({ project, frames, reduce, onPress, onPicture }: ExportFramesProps): React.ReactElement {
  const { t } = useI18n();
  const { near, observe } = useNearViewport();
  const { draw: drawFrame } = useFrameRenderer(project);
  const draw = React.useCallback((frameId: string) => drawFrame(frameId, { maxScale: 1, ...(reduce ? { change: reduce } : {}) }), [drawFrame, reduce]);
  const pictures = useFramePictures(near, draw);
  return (
    <ul className="lh-export-frames" aria-label={t("exportAreas.frames")} data-testid="export-area-frames">
      {frames.map((frame) => {
        const picture = pictures[frame.id];
        const shape = picture?.ok ? pictureShape(picture.raster) : null;
        return (
          <li key={frame.id} ref={observe(frame.id)}>
            <button
              type="button"
              className="lh-export-frame"
              data-added={frame.added ? true : undefined}
              aria-label={[t(frame.added ? "exportAreas.frameAdded" : "exportAreas.addFrame", { name: frame.name }), picture?.ok ? leftOutWords(t, picture.raster.leftOut) : ""].filter(Boolean).join(". ")}
              onClick={() => onPress(frame)}
            >
              <span className="lh-plan-screen-picture" data-picture={picture ? (picture.ok ? "ready" : "failed") : "loading"} data-fit={shape?.fit}>
                {picture?.ok ? <img src={picture.raster.src} alt="" style={shape?.style} draggable={false} /> : picture ? <Frame size={18} aria-hidden="true" /> : null}
                {picture?.ok ? <LeftOutMark names={picture.raster.leftOut} /> : null}
              </span>
              {/* The whole card is the button; the word says so where a picture alone did not. */}
              <span className="lh-export-frame-mark" aria-hidden="true">{frame.added ? <Check size={14} /> : <Plus size={14} />}{t(frame.added ? "exportAreas.frameOn" : "exportAreas.frameOff")}</span>
              <span className="lh-export-frame-name">{onePiece(layerLabel(frame.name))}</span>
              <span className="lh-export-meta">
                {onePiece(`${frame.rect.width}\u00a0×\u00a0${frame.rect.height}`)}
              </span>
            </button>
            <Button variant="ghost" size="compact" className="lh-export-frame-picture" aria-haspopup="dialog" aria-label={t("exportAreas.framePictureLabel", { name: frame.name })} onClick={() => onPicture(frame)}>
              {/* On a phone the button is this picture alone, inside the card. */}
              <ImageDown size={18} aria-hidden="true" />
              <span>{t("exportAreas.picture")}</span>
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
