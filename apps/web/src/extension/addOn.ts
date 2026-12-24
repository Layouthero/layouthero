// An optional area of the program (accounts and teams) lives in a folder of its own and is not part of the
// open-source editor. The editor never names its parts: it finds the folder at build time and offers these places.
// Without the folder, or when the area is not configured, every place stays empty.
import type * as React from "react";
import type { MessageKey } from "../i18n/pl.ts";

export interface AddOn {
  /** A page of its own inside the settings, with its entry in the side panel. */
  page?: { path: string; label: MessageKey; Page: React.ComponentType };
  /** A page that stands alone, without the program around it. Null for every address that is not its own. */
  standalonePage?: (pathname: string) => React.ReactNode;
  /** Signs in the status bar, for the open project and for the person. */
  StatusSigns?: React.ComponentType;
  /** A list below the projects of this device. */
  ProjectList?: React.ComponentType;
}

export const addOn: AddOn = Object.values(import.meta.glob<{ addOn: AddOn }>("../cloud/addOn.tsx", { eager: true }))[0]?.addOn ?? {};
