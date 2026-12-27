import * as React from "react";
import { Link } from "react-router-dom";
import { LeftOutMark } from "../components/LeftOutNote.tsx";
import { useI18n } from "../i18n/index.ts";
import { useNearViewport } from "../projects/useNearViewport.ts";
import type { DocumentFrame, FrameRasterResult } from "./framePreview.ts";
import { pictureShape, useFramePictures } from "./useFramePictures.ts";
import { playPath } from "./playNavigation.ts";

type Choice = DocumentFrame & { screenName: string | null };

/** The frames a preview can start from, each with its real picture. It only reads the project. */
export const FrameChooser: React.FC<{
  projectId: string;
  choices: readonly Choice[];
  /** Why there is something to choose, in one line. */
  note?: { code: string; text: string } | null;
  linkState: unknown;
  draw: (frameId: string) => Promise<FrameRasterResult>;
}> = ({ projectId, choices, note, linkState, draw }) => {
  const { t } = useI18n();
  const { near, observe } = useNearViewport();
  const pictures = useFramePictures(near, draw);
  const severalPages = new Set(choices.map((choice) => choice.pageId)).size > 1;
  return (
    <section className="lh-play-chooser" aria-labelledby="play-chooser-heading" data-testid="play-chooser">
      <h2 id="play-chooser-heading">{t("play.chooser.title")}</h2>
      {note ? <p data-testid="play-chooser-note" data-code={note.code}>{note.text}</p> : null}
      <ul className="lh-play-choices" aria-label={t("play.chooser.listAria")}>
        {choices.map((choice) => {
          const picture = pictures[choice.id];
          const shape = picture?.ok ? pictureShape(picture.raster) : null;
          const details = [choice.screenName !== null ? t("play.frameName", { frame: choice.name }) : null, severalPages ? choice.pageName : null].filter(Boolean);
          return (
            <li key={choice.id} ref={observe(choice.id)}>
              <Link className="lh-play-choice" to={playPath(projectId, choice.id)} state={linkState} data-testid={`play-choose-${choice.id}`}>
                <span className="lh-play-choice-picture" data-picture={picture ? (picture.ok ? "ready" : "failed") : "loading"} data-fit={shape?.fit}>
                  {picture?.ok ? (
                    <img src={picture.raster.src} alt="" style={shape?.style} draggable={false} />
                  ) : picture ? (
                    <span>{t("play.chooser.noPicture")}</span>
                  ) : null}
                  {picture?.ok ? <LeftOutMark names={picture.raster.leftOut} /> : null}
                </span>{" "}
                <span className="lh-play-choice-text">
                  <strong>{choice.screenName ?? choice.name}</strong>
                  {details.length > 0 ? <span> {details.join(" · ")}</span> : null}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
