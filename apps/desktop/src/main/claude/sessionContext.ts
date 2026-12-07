import type { ConversationEntry, Review, ReviewStatus } from "@problem/shared";
import { AppFailure } from "../errors.ts";
import {
  getReviewRecord,
  type ReviewSessionPatch,
  updateOpenReview,
} from "../reviews/repository.ts";
import { appendEntry } from "./entries.ts";
import type { SessionServiceDeps } from "./sessionTypes.ts";

/** What every part of the session service needs: the dependencies and the guarded writes. */
export interface SessionContext {
  readonly deps: SessionServiceDeps;
  now(): Date;
  /** Set by `close()`: the database is about to close, `recover()` handles the rest next start. */
  isClosing(): boolean;
  close(): void;
  record(reviewId: string, entry: ConversationEntry): void;
  patch(reviewId: string, changes: ReviewSessionPatch): void;
  setStatus(reviewId: string, status: ReviewStatus): void;
  openReview(reviewId: string): Review;
}

export function createSessionContext(deps: SessionServiceDeps): SessionContext {
  const { db, broadcast } = deps;
  const now = deps.now ?? (() => new Date());
  let closing = false;

  const ctx: SessionContext = {
    deps,
    now,
    isClosing: () => closing,
    close() {
      closing = true;
    },
    record(reviewId, entry) {
      if (closing) return;
      broadcast({ type: "review.entry", entry: appendEntry(db, reviewId, entry, now()) });
    },
    patch(reviewId, changes) {
      if (closing) return;
      const updated = updateOpenReview(db, reviewId, changes, now());
      if (updated && changes.status !== undefined) {
        broadcast({ type: "review.status", reviewId, status: changes.status });
      }
    },
    setStatus: (reviewId, status) => ctx.patch(reviewId, { status }),
    openReview(reviewId) {
      const record = getReviewRecord(db, reviewId);
      if (!record || record.closedAt !== null) {
        throw new AppFailure("review_not_found", "Review not found");
      }
      return record.review;
    },
  };
  return ctx;
}
