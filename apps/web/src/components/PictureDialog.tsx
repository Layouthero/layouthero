// A small picture has one way to be seen large: a button beside its name, and this window.
import * as React from "react";
import { Maximize2 } from "lucide-react";
import { useI18n } from "../i18n/index.ts";
import { Button } from "./Button.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

/** The button and the window with `children`: the same picture, with the room of the window. */
export function EnlargePicture({ name, children, testId }: { name: string; children: React.ReactNode; testId: string }): React.ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="icon" size="compact" className="lh-enlarge" aria-haspopup="dialog" aria-label={t("explore.view.enlargeOf", { name })} title={t("explore.view.enlarge")} onClick={() => setOpen(true)} data-testid={testId}>
        <Maximize2 size={16} aria-hidden="true" />
      </Button>
      <ConfirmDialog
        open={open}
        size="wide"
        title={name}
        onClose={() => setOpen(false)}
        actions={<Button variant="ghost" size="comfortable" onClick={() => setOpen(false)}>{t("explore.view.close")}</Button>}
      >
        <div className="lh-picture-large" data-testid={`${testId}-large`}>{children}</div>
      </ConfirmDialog>
    </>
  );
}
