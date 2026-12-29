// V5-F11 (0.4.10): "Copy" on one item of Fill, Stroke and Effects, "Copy all" on a list and "Copy corners". The
// inspector asks, the clipboard of the editor answers. Without a provider there are no such buttons.
import * as React from "react";
import type { StylePiece } from "@layouthero/core";

export const CopyLookContext = React.createContext<((nodeId: string, piece: StylePiece) => void) | null>(null);
