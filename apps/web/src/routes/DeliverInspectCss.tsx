// M4-02.03: the computed CSS of the layer chosen in the code view of Deliver. The text is the rule the HTML
// exporter wrote for that layer (same call, same options as the stylesheet in the bundle), so a
// copy cannot drift from the download. Each declaration shows where it came from (layer or token).
import type { NodeCssExport } from "@layouthero/export";
import { useI18n } from "../i18n/index.ts";
import { LayerCssView } from "../export/LayerCssView.tsx";

export function DeliverInspectCss({ entry, label, tokenNames }: { entry: NodeCssExport | undefined; label: string; tokenNames?: ReadonlyMap<string, string> }) {
  const { t } = useI18n();
  if (!entry) return null;
  return (
    <section className="lh-inspect-css" data-testid="inspect-css" aria-labelledby="inspect-css-heading">
      <h3 id="inspect-css-heading" className="lh-inspect-css-heading">
        {t("deliver.inspect.css.title")}
      </h3>
      <LayerCssView entry={entry} label={label} tokenNames={tokenNames} />
    </section>
  );
}
