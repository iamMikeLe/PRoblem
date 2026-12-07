import { AppFailure } from "../errors.ts";
import { verdictNote } from "../findings/report.ts";
import { untoldVerdicts, type VerdictChange } from "../findings/repository.ts";
import { listInterruptedReviews, movedFrom, updateOpenReview } from "../reviews/repository.ts";
import { createApprovalQueue } from "./approvals.ts";
import { createCatalogLoader } from "./catalog.ts";
import { listEntries } from "./entries.ts";
import { optionsFor } from "./gateOptions.ts";
import { createPermissions } from "./permissions.ts";
import { firstTurnPrompt, movedNote } from "./prompt.ts";
import { createSessionContext } from "./sessionContext.ts";
import type { QueuedTurn, SessionService, SessionServiceDeps, Turn } from "./sessionTypes.ts";
import { runTurn, type TurnRunner, turnEnd } from "./turn.ts";

// The service's public interface: these were all declared in this file before the split.
export { approvalText } from "./permissions.ts";
export { REVIEW_SANDBOX, reviewEnv } from "./reviewOptions.ts";
export type {
  ClaudeQuery,
  RunQuery,
  SessionService,
  SessionServiceDeps,
} from "./sessionTypes.ts";

export function createSessionService(deps: SessionServiceDeps): SessionService {
  const ctx = createSessionContext(deps);
  const { db, log } = deps;
  const maxConcurrent = deps.maxConcurrent ?? 3;
  const stopTimeoutMs = deps.stopTimeoutMs ?? 10_000;

  const running = new Map<string, Turn>();
  const queue: QueuedTurn[] = [];
  const approvals = createApprovalQueue(ctx.now);
  const catalog = createCatalogLoader(log);
  const permissions = createPermissions(ctx, approvals, (reviewId) => running.has(reviewId));

  const runner: TurnRunner = {
    ctx,
    running,
    options: (review, turn, executable) => optionsFor(ctx, permissions, review, turn, executable),
    loadCatalog: catalog.load,
    pump,
  };

  function pump(): void {
    while (running.size < maxConcurrent) {
      const next = queue.shift();
      if (!next) return;
      void runTurn(runner, next);
    }
  }

  /** Reviews whose folder is being moved by a Refresh: no turn may start meanwhile. */
  const exclusive = new Set<string>();

  function assertIdle(reviewId: string): void {
    if (exclusive.has(reviewId)) {
      throw new AppFailure(
        "review_busy",
        "The review is being refreshed. Send your message when it is done.",
      );
    }
    if (running.has(reviewId) || queue.some((item) => item.reviewId === reviewId)) {
      throw new AppFailure(
        "review_busy",
        "Claude is still working on this review. Stop it or wait.",
      );
    }
  }

  function enqueue(
    reviewId: string,
    text: string,
    told: readonly VerdictChange[] = [],
    moved: string | null = null,
    commentsUntil: string | null = null,
  ): void {
    assertIdle(reviewId);
    ctx.record(reviewId, { kind: "user", text });
    ctx.setStatus(reviewId, "queued");
    queue.push({ reviewId, prompt: text, told, movedFrom: moved, commentsUntil });
    pump();
  }

  function dequeue(reviewId: string): boolean {
    const index = queue.findIndex((item) => item.reviewId === reviewId);
    if (index < 0) return false;
    queue.splice(index, 1);
    return true;
  }

  return {
    start(review, digest) {
      const prompt = firstTurnPrompt(review);
      enqueue(review.id, digest ? `${prompt}\n\n${digest}` : prompt);
    },

    send({ id, text, model }) {
      const review = ctx.openReview(id);
      assertIdle(id);
      if (model !== review.model) ctx.patch(id, { model });
      // Tell Claude which findings the user accepted or dismissed since the last message.
      // Tell Claude what changed since the last message: a Refresh, and the user's verdicts.
      const moved = movedFrom(db, id);
      const comments = deps.commentsNote?.(id);
      const told = untoldVerdicts(db, id);
      const notes = [
        moved === null ? undefined : movedNote(moved, review.headSha),
        comments?.note,
        verdictNote(told),
      ].filter((note) => note !== undefined);
      enqueue(id, [...notes, text].join("\n\n"), told, moved, comments?.until ?? null);
    },

    async stop(reviewId) {
      if (dequeue(reviewId)) {
        ctx.record(reviewId, turnEnd("interrupted", "Stopped before Claude started."));
        ctx.setStatus(reviewId, "idle");
        return;
      }
      const turn = running.get(reviewId);
      if (!turn || turn.stopping) return;
      turn.stopping = true;
      approvals.expire(reviewId);
      // Ask Claude Code to stop cleanly; kill the turn if it does not end in time.
      turn.stopTimer = setTimeout(() => turn.abort.abort(), stopTimeoutMs);
      turn.stopTimer.unref?.();
      try {
        await turn.query?.interrupt();
      } catch (error) {
        log.error("interrupt failed; aborting the turn", { review: reviewId, error });
        turn.abort.abort();
      }
    },

    async cancel(reviewId, waitMs = 5000) {
      dequeue(reviewId);
      const turn = running.get(reviewId);
      if (!turn) return;
      turn.stopping = true;
      approvals.expire(reviewId);
      turn.abort.abort();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs);
      });
      await Promise.race([turn.done, timeout]);
      clearTimeout(timer);
    },

    entries: (reviewId) => listEntries(db, reviewId, log),

    isBusy: (reviewId) => running.has(reviewId) || queue.some((item) => item.reviewId === reviewId),

    async withoutTurns(reviewId, task) {
      assertIdle(reviewId);
      exclusive.add(reviewId);
      try {
        return await task();
      } finally {
        exclusive.delete(reviewId);
      }
    },

    approvals: () => approvals.list(),

    decide({ reviewId, id, decision, message }) {
      approvals.answer(
        reviewId,
        id,
        decision === "deny" ? { decision, message: message || null } : { decision },
      );
    },

    setFixMode(reviewId, fixMode) {
      ctx.openReview(reviewId);
      const updated = updateOpenReview(db, reviewId, { fixMode }, ctx.now());
      if (!updated) throw new AppFailure("review_not_found", "Review not found");
      return updated;
    },
    catalog: catalog.get,

    recover() {
      for (const review of listInterruptedReviews(db)) {
        ctx.record(
          review.id,
          turnEnd(
            "interrupted",
            "PRoblem closed while Claude was working. Send a message to continue.",
          ),
        );
        ctx.setStatus(review.id, "idle");
        // Its approval cards ended with the app: their Activity rows ask for nothing any more.
        deps.activity?.resolve(review.id, "approval");
      }
    },

    shutdown() {
      ctx.close();
      queue.length = 0;
      for (const turn of running.values()) {
        turn.stopping = true;
        turn.abort.abort();
      }
    },
  };
}
