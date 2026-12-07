import type { DatabaseSync } from "node:sqlite";
import type { AppEvent, Review } from "@problem/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionService } from "../../../src/main/claude/sessions.ts";
import { AppFailure, silentLogger } from "../../../src/main/errors.ts";
import { insertFinding, setVerdict } from "../../../src/main/findings/repository.ts";
import { createFindingsService } from "../../../src/main/findings/service.ts";
import { updateReviewHead } from "../../../src/main/reviews/repository.ts";
import { fakeClaude, SHA, sdk, sessionFixture } from "./sessionHarness.ts";

const fx = sessionFixture();
const { addReview, service, status, settle } = fx;

describe("session service notes for Claude", () => {
  let db: DatabaseSync;
  let events: AppEvent[];
  let review: Review;

  beforeEach(() => {
    ({ db, events, review } = fx);
  });

  it("tells Claude about verdicts changed since the last message, once", async () => {
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()] }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await settle();
    const at = new Date("2026-11-18T10:00:00.000Z");
    const content = {
      severity: "major",
      file: null,
      line: null,
      problem: "p",
      suggestion: "s",
      reproduction: "",
    } as const;
    insertFinding(db, review.id, { ...content, title: "Retries never stop" }, at);
    insertFinding(db, review.id, { ...content, title: "Missing test" }, at);
    insertFinding(db, review.id, { ...content, title: "Unchanged" }, at);
    setVerdict(db, review.id, 1, "dismissed", at);
    setVerdict(db, review.id, 2, "accepted", at);

    sessions.send({ id: review.id, text: "Anything else?", model: null });
    await settle();
    sessions.send({ id: review.id, text: "Thanks", model: null });
    await settle();

    expect(claude.turns[1]?.prompt).toBe(
      '[PRoblem] Since my last message I have:\n- dismissed #1 "Retries never stop"\n- accepted #2 "Missing test"\n\nAnything else?',
    );
    expect(claude.turns[2]?.prompt).toBe("Thanks");
  });

  it("tells Claude once that a refresh moved the head, before the verdicts", async () => {
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()] }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await settle();
    expect(sessions.isBusy(review.id)).toBe(false);
    const at = new Date("2026-11-18T10:00:00.000Z");
    updateReviewHead(
      db,
      review.id,
      { title: "t", headSha: SHA("d"), baseSha: SHA("b"), mergeBaseSha: SHA("c") },
      at,
    );
    insertFinding(
      db,
      review.id,
      {
        severity: "nit",
        title: "Typo",
        file: null,
        line: null,
        problem: "p",
        suggestion: "s",
        reproduction: "",
      },
      at,
    );
    setVerdict(db, review.id, 1, "dismissed", at);

    sessions.send({ id: review.id, text: "Look again", model: null });
    expect(sessions.isBusy(review.id)).toBe(true);
    await settle();
    sessions.send({ id: review.id, text: "Thanks", model: null });
    await settle();

    const prompt = claude.turns[1]?.prompt ?? "";
    expect(prompt).toMatch(
      new RegExp(
        `^\\[PRoblem\\] The review was refreshed: the head moved from ${SHA("a")} to ${SHA("d")}\\.`,
      ),
    );
    expect(prompt).toContain(`git log --oneline ${SHA("a")}..${SHA("d")}`);
    expect(prompt.indexOf("refreshed")).toBeLessThan(prompt.indexOf('dismissed #1 "Typo"'));
    expect(prompt.endsWith("Look again")).toBe(true);
    expect(claude.turns[2]?.prompt).toBe("Thanks");
  });

  it("refuses messages while a refresh moves the folder, and refreshes only when idle", async () => {
    const claude = fakeClaude((turn) => ({
      messages: [sdk.init(), sdk.success()],
      hold: turn === 0,
    }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await vi.waitFor(() => expect(claude.turns).toHaveLength(1));
    await expect(sessions.withoutTurns(review.id, async () => "moved")).rejects.toMatchObject({
      code: "review_busy",
    });
    claude.turns[0]?.release();
    await settle();

    let finish!: () => void;
    const refreshing = sessions.withoutTurns(
      review.id,
      () =>
        new Promise<string>((resolve) => {
          finish = () => resolve("moved");
        }),
    );
    expect(() => sessions.send({ id: review.id, text: "Hi", model: null })).toThrow(
      expect.objectContaining({ code: "review_busy" }),
    );
    finish();
    expect(await refreshing).toBe("moved");
    sessions.send({ id: review.id, text: "Hi", model: null });
    await settle();
    expect(claude.turns).toHaveLength(2);
  });

  it("starts with the PR discussion and tells Claude about new comments once", async () => {
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()] }));
    let note: { note: string; until: string } | undefined;
    const afterTurn = vi.fn();
    const sessions = createSessionService({
      db,
      runQuery: claude.runQuery,
      broadcast: (event) => events.push(event),
      findings: createFindingsService({ db, broadcast: () => {} }),
      claudePath: () => "/usr/local/bin/claude",
      log: silentLogger,
      commentsNote: () => note,
      afterTurn,
    });
    sessions.start(review, "[PRoblem] Existing discussion on pull request #7 (...)");
    await settle();
    expect(
      claude.turns[0]?.prompt.endsWith("[PRoblem] Existing discussion on pull request #7 (...)"),
    ).toBe(true);
    expect(afterTurn).toHaveBeenCalledWith(review.id);

    note = {
      note: "[PRoblem] New comments on pull request #7 (...)",
      until: "2026-11-18T11:00:00Z",
    };
    sessions.send({ id: review.id, text: "Go on", model: null });
    await settle();
    expect(claude.turns[1]?.prompt).toBe(
      "[PRoblem] New comments on pull request #7 (...)\n\nGo on",
    );
    const row = db.prepare("SELECT comments_told_at FROM reviews WHERE id = ?").get(review.id);
    expect(row).toEqual(expect.objectContaining({ comments_told_at: "2026-11-18T11:00:00Z" }));
  });

  it("keeps an untold verdict when the message is refused as busy", async () => {
    const claude = fakeClaude((turn) => ({
      messages: [sdk.init(), sdk.success()],
      hold: turn === 0,
    }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await vi.waitFor(() => expect(claude.turns).toHaveLength(1));
    const at = new Date("2026-11-18T10:00:00.000Z");
    insertFinding(
      db,
      review.id,
      {
        severity: "nit",
        title: "Typo",
        file: null,
        line: null,
        problem: "p",
        suggestion: "s",
        reproduction: "",
      },
      at,
    );
    setVerdict(db, review.id, 1, "dismissed", at);

    expect(() => sessions.send({ id: review.id, text: "Hi", model: null })).toThrow(AppFailure);
    claude.turns[0]?.release();
    await settle();
    sessions.send({ id: review.id, text: "Hi", model: null });
    await settle();
    expect(claude.turns[1]?.prompt).toContain('dismissed #1 "Typo"');
  });

  it("tells Claude again when the message with the note was stopped before Claude started", async () => {
    const claude = fakeClaude((turn) => ({
      messages: [sdk.init(), sdk.success()],
      hold: turn === 0,
    }));
    const sessions = service(claude.runQuery, { maxConcurrent: 1 });
    const other = addReview("r2");
    sessions.start(other); // occupies the only slot, so r1's next turn waits in the queue
    await vi.waitFor(() => expect(claude.turns).toHaveLength(1));
    const at = new Date("2026-11-18T10:00:00.000Z");
    insertFinding(
      db,
      review.id,
      {
        severity: "nit",
        title: "Typo",
        file: null,
        line: null,
        problem: "p",
        suggestion: "s",
        reproduction: "",
      },
      at,
    );
    setVerdict(db, review.id, 1, "dismissed", at);

    sessions.send({ id: review.id, text: "First", model: null });
    await sessions.stop(review.id);
    claude.turns[0]?.release();
    await vi.waitFor(() => expect(status(other.id)).toBe("idle"));

    sessions.send({ id: review.id, text: "Second", model: null });
    await settle();
    expect(claude.turns[1]?.prompt).toContain('dismissed #1 "Typo"');
    expect(claude.turns[1]?.prompt).toContain("Second");
  });
});
