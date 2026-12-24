import * as React from "react";
import {
  buildCommunityPublication,
  comparePublicationPackages,
  type CommunityPublication,
  type CommunityPublishInput,
} from "@layouthero/quality";
import type { AssetManifest } from "@layouthero/core";
import { snapshotView } from "@layouthero/core";
import { Button } from "../components/Button";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { useI18n } from "../i18n/index.ts";
import type { LocalProject } from "../components/LocalProjectContext";

type PublishState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "blocked"; message: string; detail?: string }
  | { status: "ready"; publication: CommunityPublication; comparisonOk: boolean };

export interface CommunityPublishCardProps {
  project: LocalProject;
}

export function CommunityPublishCard({ project }: CommunityPublishCardProps) {
  const { t } = useI18n();
  const document = snapshotView(project.commands.getSnapshot());
  const [license, setLicense] = React.useState("AGPL-3.0-only");
  const [rightsConfirmed, setRightsConfirmed] = React.useState(false);
  const [publishState, setPublishState] = React.useState<PublishState>({ status: "idle" });

  // The package may finish building after the card unmounts; never set state then.
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const runPrepare = React.useCallback(async () => {
    if (!rightsConfirmed) {
      setPublishState({
        status: "blocked",
        message: t("publish.rightsRequired"),
      });
      return;
    }
    const assetRefs = document.manifest.pages.reduce(
      (n, page) => n + page.nodes.filter((node) => node.asset_ref != null).length,
      0,
    );
    if (assetRefs > 0) {
      // Rights and licences of real assets cannot be verified here; never pretend they were.
      setPublishState({ status: "blocked", message: t("publish.assetsUnverified", { count: assetRefs }) });
      return;
    }
    setPublishState({ status: "running" });
    const manifest: AssetManifest = { assets: {} };
    const input: CommunityPublishInput = {
      publicationId: `local-${document.manifest.project_id.value}`,
      author: { id: "local-check", displayName: document.manifest.title },
      projectLicense: license,
      document,
      manifest,
      assets: {},
      assetRights: {},
    };
    const result = await buildCommunityPublication(input);
    if (!mounted.current) return;
    if (!result.ok) {
      setPublishState({ status: "blocked", message: t("publish.blocked", { code: result.code }), detail: result.reason });
      return;
    }
    const comparison = comparePublicationPackages(input, result.publication);
    setPublishState({
      status: "ready",
      publication: result.publication,
      comparisonOk: comparison.ok,
    });
  }, [document, license, rightsConfirmed, t]);

  return (
    // There is no online service behind publishing or moderation. The line names what works, the check on this device;
    // what is missing is said inside, to the person who asked.
    <details className="lh-export-single lh-community" data-testid="community">
      <summary>{t("publish.localCheck")}</summary>
      <p>
        {t("publish.intro")} <span data-testid="community-unavailable">{t("publish.unavailable")}</span>
      </p>
      <label className="lh-field">
        <span>{t("publish.license")}</span>
        <input
          data-testid="community-license"
          value={license}
          onChange={(e) => setLicense(e.target.value)}
        />
      </label>
      <label className="lh-checkbox">
        <input
          type="checkbox"
          data-testid="community-rights-confirm"
          checked={rightsConfirmed}
          onChange={(e) => setRightsConfirmed(e.target.checked)}
        />
        {t("publish.rights")}
      </label>
      <div className="lh-editor-actions">
        <Button
          variant="primary"
          size="compact"
          data-testid="community-prepare"
          disabled={publishState.status === "running"}
          onClick={() => void runPrepare()}
        >
          {t("publish.prepare")}
        </Button>
      </div>
      {publishState.status === "running" && (
        <p role="status" data-testid="community-running">
          {t("publish.running")}
        </p>
      )}
      {publishState.status === "blocked" && (
        <div role="alert" data-testid="community-blocked" className="lh-inspector-status lh-inspector-status--error">
          {publishState.message}
          {publishState.detail ? <TechnicalDetails text={publishState.detail} /> : null}
        </div>
      )}
      {publishState.status === "ready" && (
        <dl className="lh-capability-list" data-testid="community-ready">
          <div>
            <dt>{t("publish.package")}</dt>
            <dd>{publishState.publication.manifest.fileVersion}</dd>
          </div>
          <div>
            <dt>{t("publish.comparison")}</dt>
            <dd>{publishState.comparisonOk ? t("publish.comparisonOk") : t("publish.comparisonDiff")}</dd>
          </div>
        </dl>
      )}
    </details>
  );
}
