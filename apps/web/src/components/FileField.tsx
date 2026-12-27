import * as React from "react";
import { FileUp } from "lucide-react";
import { useI18n } from "../i18n/index.ts";

/**
 * A file to read, in the words of the app: the field of the browser speaks the language of the browser and cuts its own
 * text in a narrow panel. The field itself stays for the label and for tests, unseen.
 */
export const FileField: React.FC<{ id: string; label: string; accept: string; onFile: (file: File) => void; /** Takes several files at once; one goes to `onFile`. */ onFiles?: (files: File[]) => void }> = ({ id, label, accept, onFile, onFiles }) => {
  const { t } = useI18n();
  const field = React.useRef<HTMLInputElement>(null);
  const [name, setName] = React.useState("");
  return (
    <div className="lh-file-field">
      <button type="button" className="lh-inspector-button" aria-describedby={name ? `${id}-name` : undefined} onClick={() => field.current?.click()}>
        <FileUp size={14} aria-hidden="true" />
        {label}
      </button>
      <input
        ref={field}
        id={id}
        type="file"
        hidden
        accept={accept}
        multiple={onFiles !== undefined}
        aria-label={t("file.of", { label })}
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          // The same file can be read again after it was changed.
          event.currentTarget.value = "";
          const file = files[0];
          if (!file) return;
          setName(files.map((item) => item.name).join(", "));
          if (files.length > 1 && onFiles) onFiles(files);
          else onFile(file);
        }}
      />
      {name ? <p id={`${id}-name`} className="lh-inspector-hint" role="status">{t("file.read", { name })}</p> : null}
    </div>
  );
};
