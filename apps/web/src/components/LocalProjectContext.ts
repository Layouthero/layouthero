import { createContext } from "react";
import type { DocumentStore } from "@layouthero/core";
import type { AiDockSession } from "../ai/aiDockSession.ts";
import type { LoadedProject, ProjectStorageSession } from "../storage/index";

export interface LocalProject {
  opened: LoadedProject;
  commands: DocumentStore;
  session: ProjectStorageSession;
  /** The assistant of Design. It goes on while another stage of the project is open. */
  assistant?: AiDockSession;
  /** Shows another store of the same project, after `session` was given its document (a combined team version). */
  replaceCommands?(commands: DocumentStore): void;
}

export const LocalProjectContext = createContext<LocalProject | null>(null);
