import type { DatabaseSync } from "node:sqlite";
import type { AppEvent, Review } from "@problem/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionService } from "../../../src/main/claude/sessions.ts";
import { AppFailure, silentLogger } from "../../../src/main/errors.ts";
import { createFindingsService } from "../../../src/main/findings/service.ts";
import { getReviewRecord } from "../../../src/main/reviews/repository.ts";
import { fakeClaude, SHA, sdk, sessionFixture } from "./sessionHarness.ts";

const fx = sessionFixture();
const { addReview, service, entries, status, settle } = fx;

describe("session service", () => {
  let db: DatabaseSync;
  let events: AppEvent[];
  let review: Review;

  beforeEach(() => {
    ({ db, events, review } = fx);
  });

  it("runs the first turn with the review prompt and stores the conversation in order", async () => {
    const claude = fakeClaude(() => ({
      messages: [
        sdk.init(),
        sdk.delta("Looking"),
        sdk.toolUse("t1", "Bash", { command: "git diff main feature" }),
        sdk.toolResult("t1", "+ retry()"),
        sdk.text("One **major** issue."),
        sdk.success(),
      ],
    }));
    const sessions = service(claude.runQuery);

    sessions.start(review);
    await settle();

    expect(claude.turns[0]?.prompt).toContain("Review it.");
    expect(claude.turns[0]?.prompt).toContain(`git diff ${SHA("c")} ${SHA("a")}`);
    expect(entries(sessions).map((e) => e.kind)).toEqual([
      "user",
      "tool-call",
      "tool-result",
      "assistant",
      "turn-end",
    ]);
    expect(entries(sessions)).toContainEqual({
      kind: "turn-end",
      outcome: "success",
      costUsd: 0.25,
      tokens: null,
      durationMs: 4200,
      message: null,
    });
    expect(sessions.entries(review.id).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(status()).toBe("idle");
    expect(getReviewRecord(db, review.id)?.review.sessionId).toBe("session-1");

    // Status goes queued → running → idle; live text is broadcast but never stored.
    const statuses = events.flatMap((e) => (e.type === "review.status" ? [e.status] : []));
    expect(statuses).toEqual(["queued", "running", "idle"]);
    expect(events).toContainEqual({ type: "review.delta", reviewId: review.id, text: "Looking" });
    expect(events.filter((e) => e.type === "review.entry")).toHaveLength(5);
  });

  it("resumes the stored session on the next message and keeps the chosen model", async () => {
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()] }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await settle();

    sessions.send({ id: review.id, text: "Check the tests too", model: "opus" });
    await settle();

    expect(claude.turns[0]?.options.resume).toBeUndefined();
    expect(claude.turns[1]?.options).toMatchObject({ resume: "session-1", model: "opus" });
    expect(claude.turns[1]?.prompt).toBe("Check the tests too");
    expect(getReviewRecord(db, review.id)?.review.model).toBe("opus");
  });

  it("refuses a message while a turn is running", async () => {
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()], hold: true }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await vi.waitFor(() => expect(status()).toBe("running"));

    expect(() => sessions.send({ id: review.id, text: "again", model: null })).toThrow(AppFailure);

    claude.turns[0]?.release();
    await settle();
  });

  it("stops a running turn: the turn ends as interrupted and the review is usable again", async () => {
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()], hold: true }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await vi.waitFor(() => expect(status()).toBe("running"));

    await sessions.stop(review.id);
    await settle();

    expect(entries(sessions).at(-1)).toMatchObject({ kind: "turn-end", outcome: "interrupted" });
    expect(status()).toBe("idle");
    sessions.send({ id: review.id, text: "continue", model: null });
    await vi.waitFor(() => expect(claude.turns).toHaveLength(2));
    claude.turns[1]?.release();
    await settle();
    expect(entries(sessions).at(-1)).toMatchObject({ kind: "turn-end", outcome: "success" });
  });

  it("queues turns beyond the concurrency limit and stops a queued one without running it", async () => {
    const second = addReview("r2");
    const third = addReview("r3");
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()], hold: true }));
    const sessions = service(claude.runQuery, { maxConcurrent: 1 });

    sessions.start(review);
    sessions.start(second);
    sessions.start(third);
    await vi.waitFor(() => expect(claude.turns).toHaveLength(1));
    expect(status(second.id)).toBe("queued");

    await sessions.stop(third.id);
    expect(status(third.id)).toBe("idle");
    expect(entries(sessions, third.id).at(-1)).toMatchObject({ outcome: "interrupted" });

    claude.turns[0]?.release();
    await vi.waitFor(() => expect(claude.turns).toHaveLength(2));
    claude.turns[1]?.release();
    await vi.waitFor(() => expect(status(second.id)).toBe("idle"));
    expect(claude.turns).toHaveLength(2);
  });

  it("fails the turn with a clear message when Claude Code is not installed", async () => {
    const claude = fakeClaude(() => ({ messages: [] }));
    const sessions = createSessionService({
      db,
      runQuery: claude.runQuery,
      broadcast: () => {},
      findings: createFindingsService({ db, broadcast: () => {} }),
      claudePath: () => undefined,
      log: silentLogger,
    });
    sessions.start(review);
    await settle();

    expect(status()).toBe("failed");
    expect(entries(sessions).at(-1)).toMatchObject({
      kind: "turn-end",
      outcome: "error",
      message: expect.stringContaining("Claude Code was not found"),
    });
    expect(claude.turns).toHaveLength(0);
  });

  it("records an error turn when Claude Code reports a failure", async () => {
    const claude = fakeClaude(() => ({
      messages: [
        sdk.init(),
        { type: "result", subtype: "error_max_turns", is_error: true, errors: ["Too many turns"] },
      ],
    }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await settle();

    expect(status()).toBe("failed");
    expect(entries(sessions).at(-1)).toMatchObject({ outcome: "error", message: "Too many turns" });
  });

  it("marks turns cut off by a quit as interrupted at the next start", () => {
    db.prepare("UPDATE reviews SET status = 'running' WHERE id = ?").run(review.id);
    const sessions = service(fakeClaude(() => ({ messages: [] })).runQuery);

    sessions.recover();

    expect(status()).toBe("idle");
    expect(entries(sessions)).toEqual([
      expect.objectContaining({ kind: "turn-end", outcome: "interrupted" }),
    ]);
  });

  it("loads models and slash commands from the first session", async () => {
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()] }));
    const sessions = service(claude.runQuery);
    expect(sessions.catalog().commands).toEqual([]);

    sessions.start(review);
    await settle();

    await vi.waitFor(() =>
      expect(sessions.catalog()).toEqual({
        models: [{ value: "opus", displayName: "Opus", description: "Most capable" }],
        commands: [{ name: "security-review", description: "Security review", argumentHint: "" }],
      }),
    );
  });

  it("keeps the result of a turn that finished while Stop was on its way", async () => {
    const claude = fakeClaude(() => ({
      messages: [sdk.init(), sdk.success()],
      hold: true,
      finishAnyway: true,
    }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await vi.waitFor(() => expect(status()).toBe("running"));

    await sessions.stop(review.id);
    await settle();

    expect(entries(sessions).at(-1)).toMatchObject({
      kind: "turn-end",
      outcome: "success",
      costUsd: 0.25,
    });
  });

  it("keeps a stored result when Claude Code fails afterwards", async () => {
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()], throwAfter: true }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await settle();

    expect(status()).toBe("idle");
    expect(entries(sessions).filter((e) => e.kind === "turn-end")).toEqual([
      expect.objectContaining({ outcome: "success" }),
    ]);
  });

  it("closing waits until the killed turn has ended", async () => {
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()], hold: true }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await vi.waitFor(() => expect(status()).toBe("running"));

    await sessions.cancel(review.id);

    expect(entries(sessions).at(-1)).toMatchObject({ kind: "turn-end", outcome: "interrupted" });
    expect(status()).toBe("idle");
    sessions.send({ id: review.id, text: "still usable", model: null });
  });

  it("writes nothing after shutdown (the database is closing); recover() cleans up next start", async () => {
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()], hold: true }));
    const sessions = service(claude.runQuery);
    sessions.start(review);
    await vi.waitFor(() =>
      expect(getReviewRecord(db, review.id)?.review.sessionId).toBe("session-1"),
    );
    const stored = entries(sessions).length;
    events.length = 0;

    sessions.shutdown();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(entries(sessions)).toHaveLength(stored);
    expect(events).toEqual([]);
    expect(status()).toBe("running");
  });
});
