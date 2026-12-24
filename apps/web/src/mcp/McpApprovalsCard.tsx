// Settings → Connections: how a person approves changes of agents that edit a document through
// `layouthero mcp serve`. That process runs outside the browser and there is no channel between the two,
// so this card shows no requests and has no approve button; the decision is made in the terminal.
import * as React from "react";
import { useI18n, type MessageKey } from "../i18n/index.ts";

const COMMANDS: ReadonlyArray<{ label: MessageKey; command: string }> = [
  { label: "mcp.approvals.list", command: "layouthero mcp approvals list --file document.json" },
  { label: "mcp.approvals.approve", command: "layouthero mcp approvals approve <id> --file document.json" },
  { label: "mcp.approvals.reject", command: "layouthero mcp approvals reject <id> --file document.json" },
  { label: "mcp.approvals.revoke", command: "layouthero mcp approvals revoke <id> --file document.json" },
  { label: "mcp.approvals.http", command: "layouthero mcp serve --file document.json --http" },
  { label: "mcp.approvals.httpRevoke", command: "layouthero mcp remote revoke --file document.json" },
];

export const McpApprovalsCard: React.FC = () => {
  const { t } = useI18n();
  return (
    <article className="lh-setting-card" aria-labelledby="mcp-approvals-heading" data-testid="mcp-approvals">
      <div className="lh-setting-card-head">
        <h2 id="mcp-approvals-heading">{t("mcp.approvals.title")}</h2>
      </div>
      <p>{t("mcp.approvals.lead")}</p>
      <dl className="lh-connection-commands">
        {COMMANDS.map(({ label, command }) => (
          <React.Fragment key={command}>
            <dt>{t(label)}</dt>
            <dd>
              <code>{command}</code>
            </dd>
          </React.Fragment>
        ))}
      </dl>
      <p className="lh-hint">{t("mcp.approvals.browserNote")}</p>
    </article>
  );
};
