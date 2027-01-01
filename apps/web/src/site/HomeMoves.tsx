// What a change of the home page does to a site: the files that move, old name and new.
import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import type { FileMove } from "./siteFields.ts";

export const HomeMoves: React.FC<{ moves: readonly FileMove[] }> = ({ moves }) => {
  const { t } = useI18n();
  const id = React.useId();
  if (moves.length === 0) return null;
  return (
    <div className="lh-site-moves">
      <p id={id}>{t("homeMoves.body")}</p>
      <ul aria-labelledby={id}>
        {moves.map((move) => <li key={move.to} dir="ltr">{`${move.from} → ${move.to}`}</li>)}
      </ul>
    </div>
  );
};
