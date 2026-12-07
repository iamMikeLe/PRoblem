import type { DatabaseSync } from "node:sqlite";
import {
  type SecurityCheck,
  SecurityCheckSchema,
  type SecurityScan,
  SecurityScanSchema,
} from "@problem/shared";
import { z } from "zod";
import type { Logger } from "../errors.ts";

// Callers don't pass a logger yet, so an unreadable scan is reported on the console by default.
const consoleLog: Logger = {
  info: (message, details) => console.info(`[main] ${message}`, details ?? ""),
  error: (message, details) => console.error(`[main] ${message}`, details ?? ""),
};

const ScanRowSchema = z.object({
  review_id: z.string(),
  summary: z.string(),
  checks: z.string(),
  updated_at: z.string(),
});

/** The review's security scan, or null when none is stored or it no longer parses (scan again). */
export function getSecurityScan(
  db: DatabaseSync,
  reviewId: string,
  log: Logger = consoleLog,
): SecurityScan | null {
  const raw = db
    .prepare(
      "SELECT review_id, summary, checks, updated_at FROM security_scans WHERE review_id = ?",
    )
    .get(reviewId);
  if (raw === undefined) return null;
  const row = ScanRowSchema.parse(raw);
  try {
    const parsed = SecurityScanSchema.safeParse({
      reviewId: row.review_id,
      summary: row.summary,
      checks: z.array(SecurityCheckSchema).parse(JSON.parse(row.checks)),
      updatedAt: row.updated_at,
    });
    if (parsed.success) return parsed.data;
  } catch {
    // The stored checks are not readable: treat the scan as missing.
  }
  log.error("ignored an unreadable security scan", { reviewId });
  return null;
}

/** Replaces the review's security scan. */
export function saveSecurityScan(
  db: DatabaseSync,
  reviewId: string,
  scan: { summary: string; checks: readonly SecurityCheck[] },
  now: Date,
): void {
  db.prepare(
    `INSERT INTO security_scans (review_id, summary, checks, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (review_id) DO UPDATE SET summary = excluded.summary, checks = excluded.checks,
       updated_at = excluded.updated_at`,
  ).run(reviewId, scan.summary, JSON.stringify(scan.checks), now.toISOString());
}
