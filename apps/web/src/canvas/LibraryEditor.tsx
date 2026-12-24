import * as React from "react";

/**
 * A form of the library behind its title, so the list stays in view. It opens by itself while `open` is true (an item
 * is being edited). Only the user closes it.
 */
export const LibraryEditor: React.FC<{ title: string; open?: boolean; children: React.ReactNode; "data-testid"?: string }> = ({ title, open = false, children, ...rest }) => {
  const [shown, setShown] = React.useState(open);
  // "New" ends the editing of an item and leaves an empty form: that must not close it.
  React.useEffect(() => {
    if (open) setShown(true);
  }, [open]);
  return (
    <details {...rest} className="lh-library-editor" open={shown} onToggle={(event) => event.target === event.currentTarget && setShown(event.currentTarget.open)}>
      <summary>{title}</summary>
      {children}
    </details>
  );
};
