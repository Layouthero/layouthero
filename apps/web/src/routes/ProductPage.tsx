import * as React from "react";
import { ArrowLeft, Component, FileDown, HardDrive, MonitorSmartphone, Play, SearchCheck, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { useI18n } from "../i18n/index.ts";
import { sourceOfferUrl } from "../components/SourceLink";
import { DocContents } from "../components/DocContents.tsx";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { EXAMPLE_KITS } from "../kits/starterKits";
import { useKitPictures } from "../kits/useKitPictures.ts";
import {
  BUILD_INSTRUCTIONS_COMMAND,
  CODE_TERMS_KEYS,
  CURRENT_INSTALLER,
  LOCAL_FACTS_KEYS,
  PRODUCT_BENEFITS,
  PRODUCT_PAGE_LINKS,
  PRODUCT_STATUS,
  ROUTE_MATRIX_SNAPSHOT,
  SERVICES_FACTS_KEYS,
  SUPPORTED_SYSTEMS,
  SYSTEMS_SUMMARY_KEYS,
  availableFeatures,
  featureCounts,
  firstSessionSteps,
  plannedFeatures,
  resolveDownload,
  type DownloadState,
  type PageLink,
} from "../product/productPage/content";

const LEVEL_LABEL_KEY = {
  verified: "product.level.verified",
  untested: "product.level.untested",
  unavailable: "product.level.unavailable",
} as const;
const ROLLOUT_LABEL_KEY = {
  implemented: "product.rollout.implemented",
  experimental: "product.rollout.experimental",
  planned: "product.rollout.planned",
} as const;

const BENEFIT_ICON: Record<(typeof PRODUCT_BENEFITS)[number]["id"], LucideIcon> = {
  canvas: Component,
  widths: MonitorSmartphone,
  play: Play,
  audit: SearchCheck,
  files: FileDown,
  local: HardDrive,
};

function linkById(id: string): PageLink {
  const link = PRODUCT_PAGE_LINKS.find((l) => l.id === id);
  if (!link) throw new Error(`missing product page link ${id}`);
  return link;
}

function ExternalLink({ id, href }: { id: string; href?: string }) {
  const link = linkById(id);
  return (
    <a href={href ?? link.href} target="_blank" rel="noopener noreferrer" data-testid={`product-link-${id}`}>
      {link.label}
    </a>
  );
}

/** The first example of the app. The page shows what the app draws, not a screenshot that grows old. */
const SHOWN = EXAMPLE_KITS.slice(0, 1);

export const ProductPage: React.FC<{ download?: DownloadState }> = ({ download }) => {
  const { t } = useI18n();
  const state = download ?? resolveDownload(CURRENT_INSTALLER);
  const picture = useKitPictures(SHOWN)[SHOWN[0]!.id];
  const counts = featureCounts();
  const available = availableFeatures();
  const planned = plannedFeatures();
  // Where each claim comes from: for a person who checks the project, not for a person who designs.
  const technical = [
    t("product.technical", {
      total: counts.total,
      active: counts.active,
      planned: counts.planned,
      revision: ROUTE_MATRIX_SNAPSHOT.revision,
      routes: ROUTE_MATRIX_SNAPSHOT.routes.total,
      pass: ROUTE_MATRIX_SNAPSHOT.routes.pass,
      partial: ROUTE_MATRIX_SNAPSHOT.routes.partial,
      unverified: ROUTE_MATRIX_SNAPSHOT.routes.unverified,
      unavailable: ROUTE_MATRIX_SNAPSHOT.routes.unavailable,
    }),
    ...SUPPORTED_SYSTEMS.flatMap((system) => (system.evidence ? [`${system.label}: ${system.evidence}`] : [])),
  ].join("\n");
  return (
    <main className="lh-page lh-doc-page lh-product-page" data-testid="product-page">
      <header className="lh-page-header">
        <div className="lh-doc-head">
          <h1>{t("product.promise")}</h1>
          <Link className="lh-button lh-button--ghost lh-button--comfortable" to="/projects"><ArrowLeft size={15} aria-hidden="true" />{t("app.backToProjects")}</Link>
        </div>
        <p className="lh-doc-lead">{t("product.lead")}</p>
        <p className="lh-doc-actions">
          <Link className="lh-button lh-button--primary lh-button--comfortable" to={linkById("first-start").href} data-testid="product-link-first-start">
            {linkById("first-start").label}
          </Link>
        </p>
        <p data-testid="product-status" className="lh-doc-state" data-state="experimental">{PRODUCT_STATUS.label}</p>
      </header>

      <DocContents
        parts={[
          { id: "product-benefits", title: t("product.benefits.title") },
          { id: "product-session", title: t("product.session.title") },
          { id: "product-download", title: t("product.download.title") },
          { id: "product-systems", title: t("product.systems.title") },
          { id: "product-local", title: t("product.local.title") },
          { id: "product-features", title: t("product.features.title") },
          { id: "product-code", title: t("product.code.title") },
          { id: "product-report", title: t("product.report.title") },
        ]}
      />

      {picture ? (
        <figure className="lh-doc-picture" data-testid="product-picture">
          <img src={picture.src} width={picture.width} height={picture.height} alt={SHOWN[0]!.description} />
          <figcaption>{t("product.picture.caption", { name: SHOWN[0]!.name })}</figcaption>
        </figure>
      ) : null}

      <section className="lh-doc-benefits" aria-labelledby="product-benefits" data-testid="product-benefits">
        <h2 id="product-benefits">{t("product.benefits.title")}</h2>
        <ul>
          {PRODUCT_BENEFITS.map(({ id, title, body }) => {
            const Icon = BENEFIT_ICON[id];
            return (
              <li key={id}>
                <Icon size={18} aria-hidden="true" />
                <h3>{t(title)}</h3>
                <p>{t(body)}</p>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="product-session" data-testid="product-session">
        <h2 id="product-session">{t("product.session.title")}</h2>
        <p>{t("product.session.intro")}</p>
        <ol>
          {firstSessionSteps().map((step) => (
            <li key={step.id}>{step.title}</li>
          ))}
        </ol>
        <p>
          <Link to={linkById("starter-materials").href} data-testid="product-link-starter-materials">
            {linkById("starter-materials").label}
          </Link>
        </p>
      </section>

      <section aria-labelledby="product-download" data-testid="product-download">
        <h2 id="product-download">{t("product.download.title")}</h2>
        {state.kind === "installer" ? (
          <div data-testid="product-installer">
            <p>
              {t("product.download.version", { version: state.installer.version })}<code>{state.installer.sha256}</code>
              {t("product.download.sources")}<code>{state.installer.sourceCommit}</code>.
            </p>
            <p>
              <a href={state.installer.url} rel="noopener noreferrer" data-testid="product-installer-link">
                {t("product.download.link")}
              </a>
            </p>
          </div>
        ) : (
          <div data-testid="product-no-installer">
            <p>
              <strong>{t("product.download.none")}</strong> {state.reason}
            </p>
            <p>{t("product.download.fromSource")}</p>
            <pre>
              <code>{BUILD_INSTRUCTIONS_COMMAND}</code>
            </pre>
            <p>
              <ExternalLink id="build-from-source" />
            </p>
          </div>
        )}
      </section>

      <section aria-labelledby="product-systems" data-testid="product-systems">
        <h2 id="product-systems">{t("product.systems.title")}</h2>
        <ul className="lh-doc-rows" data-testid="product-systems-summary">
          {(["verified", "untested", "unavailable"] as const).map((level) => (
            <li key={level}>
              <span>{t(SYSTEMS_SUMMARY_KEYS[level])}</span>{" "}
              <span className="lh-doc-state" data-state={level}>{t(LEVEL_LABEL_KEY[level])}</span>
            </li>
          ))}
        </ul>
        <details className="lh-doc-more">
          <summary>{t("product.systems.more")}</summary>
          <ul className="lh-doc-rows">
            {SUPPORTED_SYSTEMS.map((system) => (
              <li key={system.id} data-testid={`system-${system.id}`} data-level={system.level}>
                <strong>{system.label}</strong> <span className="lh-doc-state" data-state={system.level}>{t(LEVEL_LABEL_KEY[system.level])}</span>
                <p>{system.note}</p>
              </li>
            ))}
          </ul>
        </details>
      </section>

      <section aria-labelledby="product-local" data-testid="product-local">
        <h2 id="product-local">{t("product.local.title")}</h2>
        <h3>{t("product.local.local")}</h3>
        <ul>
          {LOCAL_FACTS_KEYS.map((fact) => (
            <li key={fact}>{t(fact)}</li>
          ))}
        </ul>
        <h3>{t("product.local.services")}</h3>
        <ul>
          {SERVICES_FACTS_KEYS.map((fact) => (
            <li key={fact}>{t(fact)}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="product-features" data-testid="product-features">
        <h2 id="product-features">{t("product.features.title")}</h2>
        <p data-testid="product-feature-counts">
          {t("product.features.counts", { active: counts.active, planned: counts.planned })}
        </p>
        <details className="lh-doc-more">
          <summary>{t("product.features.more")}</summary>
          <ul className="lh-doc-rows" data-testid="product-available-list">
            {available.map((f) => (
              <li key={f.id} data-rollout={f.rollout}>
                <span>{f.label}</span> <span className="lh-doc-state" data-state={f.rollout}>{t(ROLLOUT_LABEL_KEY[f.rollout])}</span>
              </li>
            ))}
          </ul>
          <h3>{t("product.features.planned")}</h3>
          <ul className="lh-doc-rows" data-testid="product-planned-list">
            {planned.map((f) => (
              <li key={f.id} data-rollout={f.rollout}>
                <span>{f.label}</span> <span className="lh-doc-state" data-state={f.rollout}>{t(ROLLOUT_LABEL_KEY[f.rollout])}</span>
              </li>
            ))}
          </ul>
        </details>
      </section>

      <section aria-labelledby="product-code" data-testid="product-code">
        <h2 id="product-code">{t("product.code.title")}</h2>
        <ul>
          {CODE_TERMS_KEYS.map((term) => (
            <li key={term}>{t(term)}</li>
          ))}
        </ul>
        <p>
          <ExternalLink id="source" href={sourceOfferUrl()} /> · <ExternalLink id="license" />
        </p>
      </section>

      <section aria-labelledby="product-report" data-testid="product-report">
        <h2 id="product-report">{t("product.report.title")}</h2>
        <p>{t("product.report.body")}</p>
        <p>
          <ExternalLink id="bug-report" /> · <ExternalLink id="security" />
        </p>
      </section>
      <TechnicalDetails text={technical} />
    </main>
  );
};
