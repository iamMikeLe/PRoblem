import type { DatabaseSync } from "node:sqlite";
import {
  type SecurityCheck,
  SecurityCheckSchema,
  type SecurityScan,
  SecurityScanSchema,
} from "@problem/shared";
import { z } from "zod";

const ScanRowSchema = z.object({
  review_id: z.string(),
  summary: z.string(),
  checks: z.string(),
  updated_at: z.string(),
});

export function getSecurityScan(db: DatabaseSync, reviewId: string): SecurityScan | null {
  const raw = db
    .prepare(
      "SELECT review_id, summary, checks, updated_at FROM security_scans WHERE review_id = ?",
    )
    .get(reviewId);
  if (raw === undefined) return null;
  const row = ScanRowSchema.parse(raw);
  return SecurityScanSchema.parse({
    reviewId: row.review_id,
    summary: row.summary,
    checks: z.array(SecurityCheckSchema).parse(JSON.parse(row.checks)),
    updatedAt: row.updated_at,
  });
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
