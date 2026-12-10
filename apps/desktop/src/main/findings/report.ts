import type { DatabaseSync } from "node:sqlite";
import { type Finding, SECURITY_CATEGORY_ORDER, type SecurityScan } from "@problem/shared";
import { z } from "zod";
import type { Logger } from "../errors.ts";
import { normalizeFindingPath } from "./paths.ts";
import { MAX_FINDINGS_PER_REVIEW, ReportSchema } from "./reportSchema.ts";
import {
  countAllFindings,
  type FindingContent,
  getFinding,
  insertFinding,
  listFindings,
  updateFindingContent,
  type VerdictChange,
  withdrawFinding,
} from "./repository.ts";
import { getSecurityScan, saveSecurityScan } from "./scans.ts";

// The report contract lives in reportSchema.ts; re-exported so importers keep this path.
export {
  MAX_FINDINGS_PER_REVIEW,
  REPORT_TOOL_DESCRIPTION,
  type Report,
  ReportSchema,
  ReportShape,
} from "./reportSchema.ts";
export { normalizeFindingPath };

export type ReportOutcome =
  | { ok: true; text: string; findings: Finding[]; scan: SecurityScan | null }
  | { ok: false; text: string };

/**
 * Applies a report: everything is checked first and saved in one transaction, so a report with a
 * mistake saves nothing and Claude can correct it and call again.
 */
export function applyReport(
  db: DatabaseSync,
  reviewId: string,
  workdir: string,
  input: unknown,
  now: Date,
  log: Logger,
): ReportOutcome {
  const parsed = ReportSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, text: `Nothing was saved: ${z.prettifyError(parsed.error)}` };
  }
  const report = parsed.data;
  const problems: string[] = [];

  const location = (
    file: string | null | undefined,
    line: number | null | undefined,
    label: string,
  ): { file: string | null; line: number | null } | undefined => {
    if (file === null || file === undefined) {
      if (line !== null && line !== undefined) problems.push(`${label}: a line needs a file.`);
      return { file: null, line: null };
    }
    const path = normalizeFindingPath(file, workdir);
    if (path === undefined) {
      problems.push(
        `${label}: ${file} is outside the repository; use a path relative to its root.`,
      );
      return undefined;
    }
    return { file: path, line: line ?? null };
  };

  const additions: FindingContent[] = [];
  for (const [index, item] of (report.add ?? []).entries()) {
    const where = location(item.file, item.line, `add[${index}]`);
    if (where) {
      const { security, ...rest } = item;
      additions.push({
        ...rest,
        securityCategory: security ?? null,
        reproduction: item.reproduction ?? "",
        ...where,
      });
    }
  }

  const updates: { number: number; content: FindingContent }[] = [];
  for (const item of report.update ?? []) {
    const label = `#${item.number}`;
    const current = getFinding(db, reviewId, item.number);
    if (!current) {
      problems.push(`${label} does not exist.`);
      continue;
    }
    if (current.withdrawnReason !== null) {
      problems.push(`${label} was withdrawn; add a new finding instead.`);
      continue;
    }
    const file = item.file === undefined ? current.file : item.file;
    const line =
      item.line === undefined ? (item.file === undefined ? current.line : null) : item.line;
    const where = location(file, line, label);
    if (!where) continue;
    updates.push({
      number: item.number,
      content: {
        severity: item.severity ?? current.severity,
        securityCategory: item.security === undefined ? current.securityCategory : item.security,
        title: item.title ?? current.title,
        problem: item.problem ?? current.problem,
        suggestion: item.suggestion ?? current.suggestion,
        reproduction: item.reproduction ?? current.reproduction,
        ...where,
      },
    });
  }

  for (const item of report.withdraw ?? []) {
    const current = getFinding(db, reviewId, item.number);
    if (!current) problems.push(`#${item.number} does not exist.`);
    else if (current.withdrawnReason !== null)
      problems.push(`#${item.number} is already withdrawn.`);
  }
  const scan = report.securityScan;
  if (scan) {
    const reported = scan.checks.map((check) => check.category);
    if (new Set(reported).size !== reported.length) {
      problems.push("securityScan: a category is listed twice.");
    }
    const missing = SECURITY_CATEGORY_ORDER.filter((category) => !reported.includes(category));
    if (missing.length > 0) {
      problems.push(`securityScan: add a check for ${missing.join(", ")}.`);
    }
  }
  const total = countAllFindings(db, reviewId) + additions.length;
  if (additions.length > 0 && total > MAX_FINDINGS_PER_REVIEW) {
    problems.push(
      `A review keeps at most ${MAX_FINDINGS_PER_REVIEW} findings; update or merge existing ones instead.`,
    );
  }

  if (problems.length > 0) {
    return { ok: false, text: `Nothing was saved:\n- ${problems.join("\n- ")}` };
  }
  if (additions.length + updates.length + (report.withdraw?.length ?? 0) === 0 && !scan) {
    return { ok: false, text: "Nothing was saved: the report is empty." };
  }

  const saved: string[] = [];
  db.exec("BEGIN");
  try {
    for (const content of additions) {
      const number = insertFinding(db, reviewId, content, now);
      saved.push(`#${number} added: ${content.title}`);
    }
    for (const { number, content } of updates) {
      updateFindingContent(db, reviewId, number, content, now);
      saved.push(`#${number} updated`);
    }
    for (const { number, reason } of report.withdraw ?? []) {
      withdrawFinding(db, reviewId, number, reason, now);
      saved.push(`#${number} withdrawn`);
    }
    if (scan) {
      const order = SECURITY_CATEGORY_ORDER;
      const checks = [...scan.checks].sort(
        (a, b) => order.indexOf(a.category) - order.indexOf(b.category),
      );
      saveSecurityScan(db, reviewId, { summary: scan.summary, checks }, now);
      saved.push("security scan");
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return {
    ok: true,
    text: `Saved:\n- ${saved.join("\n- ")}`,
    findings: listFindings(db, reviewId),
    scan: scan ? getSecurityScan(db, reviewId, log) : null,
  };
}

const VERDICT_WORDS = { accepted: "accepted", dismissed: "dismissed", open: "reopened" } as const;

/**
 * The note that starts the user's next message when they changed verdicts since the last one, so
 * Claude does not argue for dismissed findings again. `undefined` when there is nothing to tell.
 */
export function verdictNote(changes: readonly VerdictChange[]): string | undefined {
  if (changes.length === 0) return undefined;
  const lines = changes.map(
    // The title is quoted, so it reads as data even though Claude wrote it.
    (change) =>
      `- ${VERDICT_WORDS[change.verdict]} #${change.number} ${JSON.stringify(change.title)}`,
  );
  return `[PRoblem] Since my last message I have:\n${lines.join("\n")}`;
}
