import type { Finding, Severity, Verdict } from "@problem/shared";
import type { PanelLimits } from "../../lib/panel.ts";

/** Which findings the list shows. "Withdrawn" are those Claude took back; the others exclude them. */
export type FindingFilter = Verdict | "withdrawn" | "all";
export const FILTERS: { value: FindingFilter; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "accepted", label: "Accepted" },
  { value: "dismissed", label: "Dismissed" },
  { value: "withdrawn", label: "Withdrawn" },
  { value: "all", label: "All" },
];
export const isFilter = (value: unknown): value is FindingFilter =>
  FILTERS.some((filter) => filter.value === value);

export function matchesFilter(finding: Finding, filter: FindingFilter): boolean {
  if (filter === "all") return true;
  if (filter === "withdrawn") return finding.withdrawnReason !== null;
  return finding.withdrawnReason === null && finding.verdict === filter;
}

export const SEVERITY: Record<
  Severity,
  { label: string; color: "danger" | "severe" | "warning" | "informative" }
> = {
  blocker: { label: "Blocker", color: "danger" },
  major: { label: "Major", color: "severe" },
  minor: { label: "Minor", color: "warning" },
  nit: { label: "Nit", color: "informative" },
};
export const SEVERITY_ORDER: Record<Severity, number> = { blocker: 0, major: 1, minor: 2, nit: 3 };

const VERDICT_LABEL: Record<Verdict, string> = {
  open: "Open",
  accepted: "Accepted",
  dismissed: "Dismissed",
};

export const VERDICT_COLOR: Record<
  Verdict | "withdrawn",
  "brand" | "success" | "subtle" | "informative"
> = {
  open: "brand",
  accepted: "success",
  dismissed: "subtle",
  withdrawn: "informative",
};

/** The detail panel's height; it shrinks below this when the tab is short, the list keeps room. */
export const DETAIL_LIMITS: PanelLimits = { initial: 380, min: 160, max: 1200 };

/** What "Ask Claude for steps" puts in the composer. */
export function stepsRequest(finding: Finding): string {
  return (
    `Please add numbered steps to reproduce #${finding.number} (${finding.title}), ` +
    `with the expected and the actual result. Save them by updating finding #${finding.number} ` +
    "with report_findings."
  );
}

export function verdictText(finding: Finding): string {
  return finding.withdrawnReason !== null ? "Withdrawn" : VERDICT_LABEL[finding.verdict];
}

export const location = (finding: Finding): string | null =>
  finding.file === null
    ? null
    : finding.line === null
      ? finding.file
      : `${finding.file}:${finding.line}`;
