// V5-F10 (0.3.7, C208): select all instances of a component from its details or from an instance.
import * as React from "react";
import type { Document } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { selectAllInstances } from "./selectAllInstances.ts";

export interface SelectAllInstancesProps {
  document: Document;
  componentId: string;
  pageId: string;
  disabled?: boolean;
  /** Selects the ids; for another page the caller opens that page too. */
  onSelect: (pageId: string, ids: string[]) => void;
}

export const SelectAllInstances: React.FC<SelectAllInstancesProps> = ({ document, componentId, pageId, disabled = false, onSelect }) => {
  const { tCount } = useI18n();
  const found = selectAllInstances(document, componentId, pageId);
  return (
    <div className="lh-select-all" data-testid="select-all-instances">
      {found.here.length > 0 ? (
        <button
          type="button"
          className="lh-inspector-button"
          data-testid="select-all-here"
          disabled={disabled}
          onClick={() => onSelect(pageId, found.here)}
        >
          {tCount("selectAll.here", found.here.length)}
        </button>
      ) : null}
      {found.other.map((page) => (
        <button
          key={page.pageId}
          type="button"
          className="lh-inspector-button"
          data-testid={`select-all-page-${page.pageId}`}
          disabled={disabled}
          onClick={() => onSelect(page.pageId, page.ids)}
        >
          {tCount("selectAll.other", page.ids.length, { page: page.pageName })}
        </button>
      ))}
      {found.blocked > 0 ? <p className="lh-inspector-hint">{tCount("selectAll.blocked", found.blocked)}</p> : null}
      {found.inside > 0 ? <p className="lh-inspector-hint">{tCount("selectAll.inside", found.inside)}</p> : null}
    </div>
  );
};
