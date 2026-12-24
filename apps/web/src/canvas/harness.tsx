import * as React from "react";
import { createRoot } from "react-dom/client";
import { DocumentStore, fromJson } from "@layouthero/core";
import "../index.css";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { Design } from "../routes/Design.tsx";
import { useI18n } from "../i18n/index.ts";

function CanvasHarness({ fixtureText }: { fixtureText: string }) {
  const [session] = React.useState(() => new DocumentStore({ document: fromJson(fixtureText) }));
  const [doc, setDoc] = React.useState(() => session.getDocument());
  const pageId = doc.manifest.pages[0]?.id.value ?? "";

  return (
    <Design
      document={doc}
      pageId={pageId}
      onPreview={(batch) => previewCanvasCommand(session, batch)}
      onCommand={(batch) => {
        const result = applyCanvasCommand(session, batch);
        if (result.ok) setDoc(session.getDocument());
        return result;
      }}
    />
  );
}

function HarnessApp() {
  const { t } = useI18n();
  const [text, setText] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    fetch("/m1-04-rects.json")
      .then((response) => {
        if (!response.ok) throw new Error(`fixture HTTP ${response.status}`);
        return response.text();
      })
      .then(setText)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  if (error) return <p role="alert">{error}</p>;
  if (!text) return <p>{t("harness.loading")}</p>;
  return <CanvasHarness fixtureText={text} />;
}

export function mountCanvasHarness(root: HTMLElement): void {
  createRoot(root).render(
    <React.StrictMode>
      <HarnessApp />
    </React.StrictMode>,
  );
}
