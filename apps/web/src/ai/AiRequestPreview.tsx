// AI02: the request as it will leave the device, built by the same functions the run uses, plus a
// local picture of exactly the layers whose data is in it.
import * as React from "react";
import { colorValueToHex, type ColorValue, type Document } from "@layouthero/core";
import type { ContextTokenFacts } from "@layouthero/task-composer";
import { useI18n } from "../i18n/index.ts";
import { PreviewImage, PreviewLeftOut } from "../routes/ExploreMerge.tsx";
import { privateLayerIds, type PreparedAiRequest } from "./aiContext.ts";
import { AiContextNotice, usePreparedAiRequest } from "./AiRequestContext.tsx";
import { AiContextSources } from "./AiContextSources.tsx";
import type { SavedAiProfile } from "./aiProfiles.ts";
import { previewPageId, useDirectionPreviews, type PreviewRendererLoader } from "./explorePreview.ts";

export interface AiRequestPreviewProps {
  profile: SavedAiProfile;
  brief: string;
  document: Document;
  selectionIds: readonly string[];
  loadRenderer?: PreviewRendererLoader;
  assetUrls?: Readonly<Record<string, string>>;
}

/** One token as the consent previews list it: `brand.accent · color · #10B981`. */
export function tokenFactsText({ name, type, value }: ContextTokenFacts): string {
  const shown = type === "color" ? colorValueToHex(value as ColorValue).toUpperCase() : typeof value === "number" ? `${value}px` : JSON.stringify(value);
  return `${name} · ${type} · ${shown}`;
}

/** The document reduced to the layers whose data is sent. */
function includedOnly(document: Document, frameIds: readonly string[]): Document {
  const hidden = new Set(privateLayerIds(document));
  const pages = document.manifest.pages.map((page) => {
    const included = new Set(frameIds);
    // Parents precede children only by convention, so grow until nothing new is found.
    for (let size = -1; size !== included.size; ) {
      size = included.size;
      for (const node of page.nodes) if (node.parent_id && included.has(node.parent_id.value)) included.add(node.id.value);
    }
    const nodes = page.nodes
      .filter((node) => included.has(node.id.value) && !hidden.has(node.id.value))
      .map((node) => ({
        ...node,
        parent_id: node.parent_id && included.has(node.parent_id.value) ? node.parent_id : null,
        children: node.children.filter((child) => included.has(child.value) && !hidden.has(child.value)),
      }));
    return { ...page, nodes, ordered_root_ids: nodes.filter((node) => !node.parent_id).map((node) => node.id) };
  });
  return { ...document, manifest: { ...document.manifest, pages } };
}

function Body({ request, document, selectionIds, loadRenderer, assetUrls }: Omit<AiRequestPreviewProps, "profile" | "brief"> & { request: PreparedAiRequest | null }) {
  const { t } = useI18n();
  const built = request?.summary ?? null;
  const key = JSON.stringify([document.manifest.revision, selectionIds]);
  // The picture depends on the document and the selection only, not on the command being typed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const scoped = React.useMemo(() => (built ? includedOnly(document, built.frameIds) : null), [key, built === null]);
  const items = React.useMemo(
    () => (scoped ? [{ key: `request:${key}:${built!.frameIds.join()}`, document: scoped }] : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scoped],
  );
  const images = useDirectionPreviews(items, scoped ? previewPageId(scoped, built!.frameIds) : null, {
    ...(loadRenderer ? { loadRenderer } : {}),
    ...(assetUrls ? { assetUrls } : {}),
  });

  if (!request || !built) return null;
  if (built.frameIds.length === 0 && selectionIds.some((id) => privateLayerIds(document).includes(id))) return <p className="lh-hint">{t("ai.request.nothing")}</p>;
  if (request.tooLarge) return null;
  return (
    <>
      <AiContextSources summary={built} />
      {request.system ? (
        <>
          <h4>{t("ai.request.system")}</h4>
          <pre className="lh-ai-request-text" tabIndex={0}>{request.system}</pre>
        </>
      ) : null}
      <h4>{t("ai.request.user")}</h4>
      <pre className="lh-ai-request-text" tabIndex={0} data-testid="ai-request-user">{request.prompt}</pre>
      {built.tokens.length > 0 ? (
        <>
          <h4>{t("ai.request.tokens", { count: built.tokens.length })}</h4>
          <ul data-testid="ai-request-tokens">
            {built.tokens.map((token) => (
              <li key={token.id}>{tokenFactsText(token)}</li>
            ))}
          </ul>
        </>
      ) : null}
      {built.tokensOmitted > 0 ? <p className="lh-hint" data-testid="ai-request-tokens-omitted">{t("ai.request.tokensOmitted", { count: built.tokensOmitted })}</p> : null}
      <div className="lh-ai-diff-side" data-testid="ai-request-thumbnail">
        <PreviewImage state={items[0] ? images[items[0].key] : undefined} alt={t("ai.request.thumbnailAlt")} />
        <PreviewLeftOut state={items[0] ? images[items[0].key] : undefined} />
      </div>
      <p className="lh-hint">{t("ai.request.thumbnailNote")}</p>
    </>
  );
}

export function AiRequestPreview({ profile, brief, ...rest }: AiRequestPreviewProps): React.ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const request = usePreparedAiRequest(profile, brief, rest.document, rest.selectionIds);
  return (
    <>
      <AiContextNotice context={request} asked={brief.trim().length > 0} />
      <details data-testid="ai-request-preview" onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>{t("ai.request.summary")}</summary>
        {open ? <Body request={request} {...rest} /> : null}
      </details>
    </>
  );
}
