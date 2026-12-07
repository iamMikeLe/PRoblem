import type { DatabaseSync } from "node:sqlite";
import { type ConversationEntry, ConversationEntrySchema, type StoredEntry } from "@problem/shared";
import { z } from "zod";
import type { Logger } from "../errors.ts";

// Callers don't pass a logger yet, so unreadable entries are reported on the console by default.
const consoleLog: Logger = {
  info: (message, details) => console.info(`[main] ${message}`, details ?? ""),
  error: (message, details) => console.error(`[main] ${message}`, details ?? ""),
};

const RowSchema = z.object({
  review_id: z.string(),
  seq: z.number(),
  at: z.string(),
  payload: z.string(),
});

function parsePayload(payload: string): ConversationEntry | null {
  try {
    const parsed = ConversationEntrySchema.safeParse(JSON.parse(payload));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Appends an entry to a review's conversation with the next sequence number. */
export function appendEntry(
  db: DatabaseSync,
  reviewId: string,
  entry: ConversationEntry,
  now = new Date(),
): StoredEntry {
  const at = now.toISOString();
  // node:sqlite is synchronous, so reading the max and inserting cannot interleave with another append.
  const row = db
    .prepare(
      `INSERT INTO review_entries (review_id, seq, at, kind, payload)
       SELECT ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ? FROM review_entries WHERE review_id = ?
       RETURNING seq`,
    )
    .get(reviewId, at, entry.kind, JSON.stringify(entry), reviewId);
  const seq = z.object({ seq: z.number() }).parse(row).seq;
  return { reviewId, seq, at, entry };
}

/**
 * The conversation of a review, oldest first. An entry that no longer parses (written by another
 * version) is skipped and logged, so one bad row doesn't hide the rest.
 */
export function listEntries(
  db: DatabaseSync,
  reviewId: string,
  log: Logger = consoleLog,
): StoredEntry[] {
  const rows = db
    .prepare(
      "SELECT review_id, seq, at, payload FROM review_entries WHERE review_id = ? ORDER BY seq",
    )
    .all(reviewId)
    .map((raw) => RowSchema.parse(raw));
  const entries: StoredEntry[] = [];
  for (const row of rows) {
    const entry = parsePayload(row.payload);
    if (entry === null) {
      log.error("skipped an unreadable conversation entry", { reviewId, seq: row.seq });
      continue;
    }
    entries.push({ reviewId: row.review_id, seq: row.seq, at: row.at, entry });
  }
  return entries;
}
