// AI04: the bill of one AI task over all its attempts, from the prices the person entered. A price or a
// usage nobody reported makes the amount unknown; it is never shown as zero.
import * as React from "react";
import { computeTaskCost, type PriceTable, type TaskCostReport, type TaskUsageResponse } from "@layouthero/provider";
import { useI18n } from "../i18n/index.ts";
import { useAiMemory } from "./aiMemory.ts";
import { NO_CURRENCY, priceTableFor, useAiModelSettings } from "./aiModelSettings.ts";

export function formatCost(locale: string, amount: number, currency: string): string {
  // Without prices there is no currency, and the only amount that is known is nothing.
  return `${amount.toLocaleString(locale, { maximumFractionDigits: 6 })}${currency === NO_CURRENCY ? "" : ` ${currency}`}`;
}

/** What is known of a bill that has an unknown part. */
function knownCost(report: TaskCostReport): number {
  return report.responses.flatMap((response) => response.lines).reduce((sum, line) => sum + (line.amount ?? 0), 0);
}

type Translate = ReturnType<typeof useI18n>["t"];

/** The total as a person reads it; the known part of a bill with an unknown one is named as such. */
export function totalCostText(t: Translate, locale: string, report: TaskCostReport): string {
  const { currency } = report.price_table;
  if (report.totals.total !== null) return formatCost(locale, report.totals.total, currency);
  const known = knownCost(report);
  return known > 0 ? t("ai.cost.unknownPartly", { amount: formatCost(locale, known, currency) }) : t("ai.cost.unknown");
}

const ROWS = [
  ["input", "input"],
  ["cached_input", "cached_input"],
  ["output", "output"],
  ["tools", "tool"],
] as const;

export function AiCostTable({ attempts, prices }: { attempts: TaskUsageResponse[]; prices: PriceTable }): React.ReactElement {
  const { t, locale } = useI18n();
  const report = React.useMemo(() => computeTaskCost(attempts, prices), [attempts, prices]);
  const { currency, effective_date: date } = report.price_table;
  const amount = (value: number | null) => (value === null ? t("ai.cost.unknown") : formatCost(locale, value, currency));
  const priced = prices.models.length > 0;
  const lines = report.responses.flatMap((response) => response.lines);
  const units = (kind: (typeof ROWS)[number][1]) => {
    const own = lines.filter((line) => line.kind === kind);
    const known = own.reduce((sum, line) => sum + (line.units ?? 0), 0).toLocaleString(locale);
    return own.some((line) => line.units === null) ? t("ai.cost.unitsUnknown", { units: known }) : known;
  };
  const total = totalCostText(t, locale, report);
  const cacheSilent = attempts.some(({ usage }) => (usage?.input_tokens ?? 0) > 0 && usage!.cached_input_tokens === undefined);
  return (
    <details className="lh-technical-details" data-testid="ai-task-cost">
      <summary>{t("ai.cost.total", { amount: total })}</summary>
      <table className="lh-explore-table">
        <thead>
          <tr>
            <th scope="col">{t("ai.cost.part")}</th>
            <th scope="col">{t("ai.cost.units")}</th>
            <th scope="col">{t("ai.cost.amount")}</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map(([row, kind]) => (
            <tr key={row} data-cost={row}>
              <th scope="row">{t(`ai.cost.${row}`)}</th>
              <td>{units(kind)}</td>
              <td>{amount(report.totals[row])}</td>
            </tr>
          ))}
          <tr data-cost="retries">
            <th scope="row">{t("ai.cost.retries", { count: report.retries.failed_attempts, all: report.retries.attempts })}</th>
            <td />
            <td>{amount(report.retries.failed_cost)}</td>
          </tr>
          <tr data-cost="total">
            <th scope="row">{t("ai.cost.totalRow")}</th>
            <td />
            <td>{total}</td>
          </tr>
        </tbody>
      </table>
      {cacheSilent ? <p className="lh-hint">{t("ai.cost.cacheNotReported")}</p> : null}
      <p className="lh-hint">{priced ? t("ai.cost.source", { date }) : t("ai.cost.noPrices")}</p>
    </details>
  );
}

/** The attempts and the prices of a task in the journal; null when nothing was sent or the entry was deleted. */
export function useAiTaskBill(taskId: string | undefined): { attempts: TaskUsageResponse[]; prices: PriceTable } | null {
  const run = useAiMemory().runs.find((entry) => entry.journal.run_id === taskId);
  const id = run?.journal.provider_id ?? "";
  const model = run?.journal.model ?? "";
  // The prices of the first attempt stay, so a new price does not change an old bill.
  const settings = useAiModelSettings({ id, model });
  const stored = run?.journal.price_table;
  const attempts = run?.journal.usage;
  return React.useMemo(
    () => (attempts && attempts.length > 0 ? { attempts, prices: stored && stored.models.length > 0 ? stored : priceTableFor({ id, model }) } : null),
    // `settings` is what priceTableFor reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [attempts, stored, id, model, settings],
  );
}

export function AiTaskCost({ taskId }: { taskId: string }): React.ReactElement | null {
  const bill = useAiTaskBill(taskId);
  return bill ? <AiCostTable {...bill} /> : null;
}
