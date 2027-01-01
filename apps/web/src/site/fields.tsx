// The small parts both site dialogs are made of.
import * as React from "react";
import type { SiteAssets, ChosenFile } from "./siteFields.ts";

export function dataUrl(mimeType: string, bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return `data:${mimeType};base64,${btoa(binary)}`;
}

/** The address of a stored picture, or of one chosen and not yet stored; empty while there is none. */
export function usePictureUrl(assets: SiteAssets, ref: string | null, file?: ChosenFile): string {
  const [stored, setStored] = React.useState({ ref: "", url: "" });
  const load = React.useRef(assets.load);
  load.current = assets.load;
  React.useEffect(() => {
    if (!ref) return undefined;
    let current = true;
    void load.current().then((listed) => {
      const asset = listed.ok ? listed.value.assets.find((item) => item.sha256 === ref) : undefined;
      if (current) setStored({ ref, url: asset ? dataUrl(asset.mimeType, asset.bytes) : "" });
    });
    return () => {
      current = false;
    };
  }, [ref]);
  const chosen = React.useMemo(() => (file ? dataUrl(file.mimeType, file.bytes) : ""), [file]);
  if (file) return chosen;
  return ref && stored.ref === ref ? stored.url : "";
}

/** A button that asks for one file. */
export const FileButton: React.FC<{ accept?: string; label: string; onFile: (file: File) => void }> = ({ accept, label, onFile }) => {
  const input = React.useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" onClick={() => input.current?.click()}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        aria-label={label}
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
};
