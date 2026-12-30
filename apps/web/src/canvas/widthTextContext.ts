import * as React from "react";
import type { Node } from "@layouthero/core";

/** The width range the text fields of the inspector write to (`layout.width-text.1`); null: the base values. */
export const WidthTextContext = React.createContext<{ name: string; base: (id: string) => Node | undefined } | null>(null);
