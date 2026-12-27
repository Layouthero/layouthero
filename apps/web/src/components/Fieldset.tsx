import type * as React from "react";

/**
 * A group of fields with a caption. Safari counts the caption's height twice when the group stands directly in a
 * column of `display: flex`: the group is too high until something else lays the screen out again, and then
 * everything below it jumps. Here it stands in a grid of its own, which looks the same everywhere.
 */
export function Fieldset(props: React.ComponentProps<"fieldset">) {
  return (
    <div className="lh-fieldset">
      <fieldset {...props} />
    </div>
  );
}
