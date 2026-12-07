import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/main/db/database.ts";
import { verdictNote } from "../../../src/main/findings/report.ts";
import { untoldVerdicts } from "../../../src/main/findings/repository.ts";
import { createFindingsService, type FindingsService } from "../../../src/main/findings/service.ts";
import { markReviewClosed } from "../../../src/main/reviews/repository.ts";
import { addReview } from "./fixture.ts";

const finding = (title: string, extra: Record<string, unknown> = {}) => ({
  severity: "major",
  title,
  problem: `${title}: problem`,
  suggestion: `${title}: fix`,
  ...extra,
});

describe("finding verdicts and counts", () => {
  let db: DatabaseSync;
  let dir: string;
  let findings: FindingsService;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "problem-findings-"));
    db = openDatabase(":memory:");
    findings = createFindingsService({
      db,
      broadcast: () => {},
      now: () => new Date("2026-11-18T10:00:00.000Z"),
    });
    addReview(db, "r1", dir);
    addReview(db, "r2", dir);
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const report = (input: unknown, reviewId = "r1") => findings.report(reviewId, dir, input);

  it("counts open findings and open blockers of open reviews only", () => {
    report({
      add: [
        finding("A", { severity: "blocker" }),
        finding("B", { severity: "blocker" }),
        finding("C"),
        finding("D"),
      ],
    });
    findings.setVerdict({ id: "r1", number: 2, verdict: "accepted" });
    report({ withdraw: [{ number: 4, reason: "gone" }] });
    report({ add: [finding("X")] }, "r2");
    expect(findings.counts()).toEqual({
      r1: { open: 2, blockers: 1 },
      r2: { open: 1, blockers: 0 },
    });

    markReviewClosed(db, "r2");
    expect(findings.counts()).toEqual({ r1: { open: 2, blockers: 1 } });
  });

  it("refuses verdicts on unknown findings and closed reviews", () => {
    expect(() => findings.setVerdict({ id: "r1", number: 1, verdict: "accepted" })).toThrow(
      expect.objectContaining({ code: "finding_not_found" }),
    );
    markReviewClosed(db, "r2");
    expect(() => findings.list("r2")).toThrow(
      expect.objectContaining({ code: "review_not_found" }),
    );
  });

  it("lists changed verdicts for the note to Claude, including a reopen", () => {
    report({ add: [finding("A"), finding("B"), finding("C")] });
    findings.setVerdict({ id: "r1", number: 1, verdict: "dismissed" });
    findings.setVerdict({ id: "r1", number: 2, verdict: "accepted" });
    // Accepted and reopened again before the next message: Claude needs no note about it.
    findings.setVerdict({ id: "r1", number: 3, verdict: "accepted" });
    findings.setVerdict({ id: "r1", number: 3, verdict: "open" });
    expect(verdictNote(untoldVerdicts(db, "r1"))).toBe(
      '[PRoblem] Since my last message I have:\n- dismissed #1 "A"\n- accepted #2 "B"',
    );
    expect(verdictNote([])).toBeUndefined();
    expect(verdictNote([{ number: 5, title: "E", verdict: "open" }])).toContain('reopened #5 "E"');
  });
});
