import * as React from "react";
import { createCheckpointRepository } from "../storage/index.ts";

/**
 * UX03: records "last opened" for the project list ("Ostatnie") once the project is open.
 * App-local metadata only: a failure is ignored and nothing touches the document or its revision.
 */
export function useMarkProjectOpened(projectId: string | null, ready: boolean): void {
  React.useEffect(() => {
    if (!projectId || !ready) return;
    const repository = createCheckpointRepository();
    void repository
      .markProjectOpened(projectId)
      .catch(() => undefined)
      .finally(() => void repository.close());
  }, [projectId, ready]);
}
