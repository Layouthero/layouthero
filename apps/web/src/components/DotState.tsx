// One look for the state of a connection: a dot and a word. The word says it all; the dot only helps to find it.
import * as React from "react";

export type DotTone = "chosen" | "good" | "bad" | "plain";

export function DotState({ tone, children, ...rest }: { tone: DotTone; children: React.ReactNode } & React.HTMLAttributes<HTMLSpanElement>): React.ReactElement {
  return <span {...rest} className="lh-dot-state" data-tone={tone}>{children}</span>;
}
