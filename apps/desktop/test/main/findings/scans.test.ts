import type { DatabaseSync } from "node:sqlite";
import { SECURITY_CATEGORY_ORDER } from "@problem/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/main/db/database.ts";
import type { Logger } from "../../../src/main/errors.ts";
import { getSecurityScan, saveSecurityScan } from "../../../src/main/findings/scans.ts";
import { addReview } from "./fixture.ts";

const insertRaw = (db: DatabaseSync, checks: string) =>
  db
    .prepare(
      "INSERT INTO security_scans (review_id, summary, checks, updated_at) VALUES (?, ?, ?, ?)",
    )
    .run("r1", "Old.", checks, "2026-11-17T10:00:00.000Z");

describe("getSecurityScan", () => {
  let db: DatabaseSync;
  let errors: (Record<string, unknown> | undefined)[];
  let log: Logger;

  beforeEach(() => {
    db = openDatabase(":memory:");
    addReview(db, "r1", "/tmp/r1");
    errors = [];
    log = { info() {}, error: (_message, details) => errors.push(details) };
  });

  it("loads a valid scan", () => {
    const checks = SECURITY_CATEGORY_ORDER.map((category) => ({
      category,
      status: "pass" as const,
      note: "ok",
    }));
    saveSecurityScan(db, "r1", { summary: "Fine.", checks }, new Date("2026-11-17T10:00:00Z"));
    expect(getSecurityScan(db, "r1", log)?.summary).toBe("Fine.");
    expect(errors).toEqual([]);
  });

  it("treats a scan whose stored checks do not parse as no scan, and logs it", () => {
    insertRaw(db, JSON.stringify([{ category: "nope" }]));
    expect(getSecurityScan(db, "r1", log)).toBeNull();
    expect(errors).toEqual([expect.objectContaining({ reviewId: "r1" })]);
  });

  it("treats checks that are not JSON as no scan", () => {
    insertRaw(db, "{");
    expect(getSecurityScan(db, "r1", log)).toBeNull();
    expect(errors).toEqual([expect.objectContaining({ reviewId: "r1" })]);
  });
});
