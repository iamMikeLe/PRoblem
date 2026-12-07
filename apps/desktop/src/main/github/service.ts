import type { DatabaseSync } from "node:sqlite";
import type {
  PostPreview,
  PostReviewRequest,
  PostReviewResult,
  PrConversation,
  Review,
} from "@problem/shared";
import { z } from "zod";
import type { ActivityService } from "../activity/service.ts";
import type { ChangesService } from "../changes/service.ts";
import { AppFailure, type Logger } from "../errors.ts";
import type { GhClient } from "../git/gh.ts";
import { markCommentsTold } from "../reviews/repository.ts";
import { parseConversation } from "./conversation.ts";
import { commentsDigest, commentsSince, latestCommentAt } from "./digest.ts";
import { formatFinding } from "./format.ts";
import { postReview } from "./post.ts";
import { buildPreview } from "./preview.ts";
import { pullRequestOf } from "./pullRequest.ts";

/**
 * The review's pull request on GitHub (ADR 0014): reading its discussion, telling Claude about
 * it, and posting findings as a GitHub review after the user's click in the preview dialog.
 */
export interface GitHubService {
  conversation(reviewId: string): Promise<PrConversation>;
  /** The digest for a new review's first message, or `undefined` (no PR, gh failed, no comments). */
  firstDigest(review: Review): Promise<string | undefined>;
  /** Comments newer than what Claude was told (from the latest read), as a note for the next message. */
  commentsNote(reviewId: string): { note: string; until: string } | undefined;
  /** Reads the discussion again without waiting (after a turn), so the next note is current. */
  refreshInBackground(reviewId: string): void;
  preview(reviewId: string): Promise<PostPreview>;
  post(request: PostReviewRequest): Promise<PostReviewResult>;
}

export interface GitHubServiceDeps {
  db: DatabaseSync;
  gh: GhClient;
  review: (id: string) => Review;
  changes: Pick<ChangesService, "file">;
  log: Logger;
  /** The Activity feed: new PR comments, posted reviews (ADR 0015). */
  activity?: Pick<ActivityService, "record" | "last">;
}

export { formatFinding };

const QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      title url headRefOid
      reviewThreads(first: 100) {
        pageInfo { hasNextPage }
        nodes { id path line isResolved isOutdated
          comments(first: 50) { pageInfo { hasNextPage } nodes { id author { login } body createdAt url } } }
      }
      comments(first: 100) { pageInfo { hasNextPage } nodes { id author { login } body createdAt url } }
      reviews(first: 50) { pageInfo { hasNextPage } nodes { id author { login } state body submittedAt url } }
    }
  }
}`;

/** How long creating a review waits for the PR discussion before starting without it. */
const FIRST_DIGEST_TIMEOUT_MS = 10_000;

export function createGitHubService(deps: GitHubServiceDeps): GitHubService {
  const { db, gh } = deps;
  const posting = new Set<string>();

  async function fetchConversation(review: Review): Promise<PrConversation> {
    const pr = await pullRequestOf(db, gh, review);
    if (typeof pr === "string") return { status: "none", reason: pr };
    const [owner = "", name = ""] = pr.repo.split("/");
    const answer = await gh.graphql(QUERY, { owner, name, number: pr.number });
    return parseConversation(pr, answer);
  }

  /** The latest discussion read per review: new comments are told from it at send time. */
  const latest = new Map<string, Extract<PrConversation, { status: "ok" }>>();

  async function read(review: Review): Promise<PrConversation> {
    const conversation = await fetchConversation(review);
    if (conversation.status === "ok") {
      noteNewComments(review.id, conversation);
      latest.set(review.id, conversation);
    }
    return conversation;
  }

  /**
   * Lists comments in the Activity feed that arrived since the newest one already known: listed
   * before, told to Claude, read earlier in this run, or posted by the user from here. A review
   * whose discussion was never seen lists nothing (that is the first digest, not news).
   */
  function noteNewComments(
    reviewId: string,
    conversation: Extract<PrConversation, { status: "ok" }>,
  ): void {
    const activity = deps.activity;
    if (!activity) return;
    const previous = latest.get(reviewId);
    const posted = activity.last(reviewId, "posted");
    const known = [
      activity.last(reviewId, "comments")?.detail.until,
      // GitHub's own time of the user's post when known: the local clock may run behind.
      posted ? (posted.detail.submittedAt ?? posted.at) : undefined,
      toldAt(reviewId),
      previous ? latestCommentAt(previous) : null,
    ].filter((time): time is string => typeof time === "string");
    // Never read (in this run, or told to Claude before): this is the first look, not news.
    // Read before with no comments at all: everything now is new.
    if (known.length === 0 && previous === undefined) return;
    // Our times and GitHub's differ in format (".000Z"), so compare instants, not strings.
    const since =
      known.length === 0 ? Number.NEGATIVE_INFINITY : Math.max(...known.map((t) => Date.parse(t)));
    const { count, until } = commentsSince(conversation, since);
    if (count > 0 && until !== null) activity.record(reviewId, { kind: "comments", count, until });
  }

  function toldAt(reviewId: string): string | null {
    const row = z
      .object({ comments_told_at: z.string().nullable() })
      .optional()
      .parse(db.prepare("SELECT comments_told_at FROM reviews WHERE id = ?").get(reviewId));
    return row?.comments_told_at ?? null;
  }

  return {
    async conversation(reviewId) {
      return read(deps.review(reviewId));
    },

    commentsNote(reviewId) {
      const conversation = latest.get(reviewId);
      if (!conversation) return undefined;
      const note = commentsDigest(conversation, toldAt(reviewId));
      const until = latestCommentAt(conversation);
      return note === undefined || until === null ? undefined : { note, until };
    },

    refreshInBackground(reviewId) {
      let review: Review;
      try {
        review = deps.review(reviewId);
      } catch {
        return;
      }
      read(review).catch((error: unknown) =>
        deps.log.error("could not read the pull request discussion", { review: reviewId, error }),
      );
    },

    async firstDigest(review) {
      try {
        // A new review should not wait long for GitHub: without the digest it still starts.
        const conversation = await Promise.race([
          read(review),
          new Promise<undefined>((resolve) => {
            setTimeout(() => resolve(undefined), FIRST_DIGEST_TIMEOUT_MS).unref?.();
          }),
        ]);
        if (conversation?.status !== "ok") return undefined;
        const until = latestCommentAt(conversation);
        if (until !== null) markCommentsTold(db, review.id, until);
        return commentsDigest(conversation, null);
      } catch (error) {
        deps.log.error("could not read the pull request discussion", { review: review.id, error });
        return undefined;
      }
    },

    preview: (reviewId) => buildPreview(deps, deps.review(reviewId)),

    async post(request) {
      // One post per review at a time: a second click must not post twice.
      if (posting.has(request.id)) {
        throw new AppFailure("review_busy", "This review is being posted already.");
      }
      posting.add(request.id);
      try {
        const review = deps.review(request.id);
        return await postReview(deps, review, await buildPreview(deps, review), request);
      } finally {
        posting.delete(request.id);
      }
    },
  };
}
