import * as React from "react";
import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { DocContents } from "../components/DocContents.tsx";
import { PlainMarkdown } from "../components/PlainMarkdown.tsx";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { useI18n } from "../i18n/index.ts";
import { STARTER_MATERIALS_VERSION, STARTER_MATERIAL_DOCS, deferredLabels } from "../product/starterMaterials/catalog";

export const StarterMaterials: React.FC = () => {
  const { t } = useI18n();
  return (
    <main className="lh-page lh-doc-page lh-starter-materials" data-testid="starter-materials-page">
      <header className="lh-page-header">
        <div className="lh-doc-head">
          <h1>{t("materials.title")}</h1>
          <Link className="lh-button lh-button--ghost lh-button--comfortable" to="/projects"><ArrowLeft size={15} aria-hidden="true" />{t("materials.back")}</Link>
        </div>
        <p>{t("materials.intro")}</p>
      </header>

      <DocContents parts={STARTER_MATERIAL_DOCS.map((doc) => ({ id: `material-${doc.id}`, title: doc.title }))} />

      {STARTER_MATERIAL_DOCS.map((doc) => {
        // The names of features begin with a capital letter in a list; here they stand inside a sentence.
        const notYet = deferredLabels(doc).map((label) => label.charAt(0).toLocaleLowerCase() + label.slice(1));
        return (
          <article
            key={doc.id}
            id={`material-${doc.id}`}
            className="lh-starter-material-article"
            data-testid={`starter-material-${doc.id}`}
          >
            <h2>{doc.title}</h2>
            <PlainMarkdown text={doc.bodyMarkdown} headingLevel={2} />
            {notYet.length > 0 ? (
              <p className="lh-hint" data-testid={`deferred-${doc.id}`}>{t("materials.deferred", { list: notYet.join(", ") })}</p>
            ) : null}
            {doc.links.map((link, index) => (
              <p key={link.href}>
                <Link to={link.href} data-testid={`starter-link-${doc.id}-${index}-${link.href.replace(/\//g, "-")}`}>
                  {link.label}
                </Link>
              </p>
            ))}
          </article>
        );
      })}
      <TechnicalDetails text={t("materials.release", { version: STARTER_MATERIALS_VERSION })} />
    </main>
  );
};
