import type { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { appendEntry, listEntries } from "../../../src/main/claude/entries.ts";
import { openDatabase } from "../../../src/main/db/database.ts";
import type { Logger } from "../../../src/main/errors.ts";
import { addReview } from "../findings/fixture.ts";

const insertRaw = (db: DatabaseSync, seq: number, payload: string) =>
  db
    .prepare(
      "INSERT INTO review_entries (review_id, seq, at, kind, payload) VALUES (?, ?, ?, ?, ?)",
    )
    .run("r1", seq, "2026-11-17T10:00:00.000Z", "user", payload);

describe("listEntries", () => {
  let db: DatabaseSync;
  let errors: (Record<string, unknown> | undefined)[];
  let log: Logger;

  beforeEach(() => {
    db = openDatabase(":memory:");
    addReview(db, "r1", "/tmp/r1");
    errors = [];
    log = { info() {}, error: (_message, details) => errors.push(details) };
  });

  it("returns the entries in order", () => {
    appendEntry(db, "r1", { kind: "user", text: "one" });
    appendEntry(db, "r1", { kind: "user", text: "two" });
    expect(listEntries(db, "r1", log).map((e) => e.seq)).toEqual([1, 2]);
    expect(errors).toEqual([]);
  });

  it("skips entries that do not parse and logs their review id and sequence number", () => {
    appendEntry(db, "r1", { kind: "user", text: "one" });
    insertRaw(db, 2, JSON.stringify({ kind: "from-the-future" }));
    insertRaw(db, 3, "not json");
    appendEntry(db, "r1", { kind: "user", text: "four" });

    expect(listEntries(db, "r1", log).map((e) => e.seq)).toEqual([1, 4]);
    expect(errors).toEqual([
      expect.objectContaining({ reviewId: "r1", seq: 2 }),
      expect.objectContaining({ reviewId: "r1", seq: 3 }),
    ]);
  });
});
