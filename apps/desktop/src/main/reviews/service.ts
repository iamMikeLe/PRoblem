import { randomUUID } from "node:crypto";
import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { CloseReviewResult, CreateReviewRequest, Review, UpdateCheck } from "@problem/shared";
import type { ActivityService } from "../activity/service.ts";
import { assertSandboxablePath } from "../claude/reviewOptions.ts";
import { AppFailure, type Logger } from "../errors.ts";
import type { GhClient } from "../git/gh.ts";
import { listBranches, mergeBase, resolveBaseCommit } from "../git/refs.ts";
import { addWorktree, removeWorktree } from "../git/worktree.ts";
import { isUniqueViolation } from "../projects/repository.ts";
import { checkOutInPlace, restoreProjectFolder, undoCheckout } from "./checkout.ts";
import { openRecord, projectOrFail, type ReviewContext, shortSha } from "./context.ts";
import {
  assertProjectFolder,
  assertReviewFolderSafe,
  forgetProjectFolder,
  rememberProjectFolder,
} from "./guard.ts";
import { createCheckoutQueue } from "./queue.ts";
import { refreshReview } from "./refresh.ts";
import { insertReview, listOpenReviews, markReviewClosed } from "./repository.ts";
import { resolveBranch, resolvePullRequest } from "./resolve.ts";
import { checkUpdate, createBackgroundChecker } from "./updates.ts";

export interface ReviewServiceDeps {
  db: DatabaseSync;
  /** Parent folder of all review worktrees (`~/.problem/worktrees`). */
  worktreesDir: string;
  gh: GhClient;
  log: Logger;
  /** The Activity feed: new commits found by a check (ADR 0015). */
  activity?: Pick<ActivityService, "record" | "last" | "resolve">;
  now?: () => Date;
}

export interface ReviewService {
  list(): Review[];
  /** An open review, or `review_not_found`. */
  get(id: string): Review;
  create(input: CreateReviewRequest): Promise<Review>;
  close(id: string): Promise<CloseReviewResult>;
  branches(projectId: string): Promise<string[]>;
  /** Refuses (`checkout_failed`) when the review's folder has a rewritten `.git` (issue #47). */
  assertFolderSafe(id: string): Promise<void>;
  /** Fetches the review's branch or pull request and compares its head (ADR 0013). */
  checkUpdate(id: string): Promise<UpdateCheck>;
  /**
   * The same check without anyone waiting (after a turn): in the project's queue, at most one at
   * a time per review and once per 5 minutes, never prompting for credentials. Lists new commits
   * in Activity; failures are only logged.
   */
  checkInBackground(id: string): void;
  /** Moves the review's folder to the latest head; the caller makes sure Claude is not working. */
  refresh(id: string): Promise<Review>;
}

export function createReviewService(deps: ReviewServiceDeps): ReviewService {
  const { db, gh, log } = deps;
  const now = deps.now ?? (() => new Date());
  const ctx: ReviewContext = { db, gh, log, activity: deps.activity, now };

  // In-place reviews of one project share its checkout: starts, closes, refreshes and background
  // checks of a project run one at a time.
  const serialized = createCheckoutQueue();
  const checkInBackground = createBackgroundChecker(ctx, serialized);

  async function create(input: CreateReviewRequest): Promise<Review> {
    const project = projectOrFail(db, input.projectId);
    const root = project.path;
    // An earlier in-place review may have left a redirected `.git` behind.
    assertProjectFolder(root);
    const looksLikeUrl = input.source.includes("://");
    const head = looksLikeUrl
      ? await resolvePullRequest(gh, root, input.source)
      : await resolveBranch(root, input.source);

    const baseBranch = input.base ?? head.defaultBase;
    const baseSha = await resolveBaseCommit(root, head.remote, baseBranch);
    const mergeBaseSha = (await mergeBase(root, head.headSha, baseSha)) ?? null;

    const id = randomUUID();
    const at = now().toISOString();
    const start = async (): Promise<Review> => {
      let workdir = root;
      let restore: string | null = null;
      let noted = false;
      // The fetches above took time: check the folder again before anything is checked out.
      assertProjectFolder(root);
      if (input.isolated) {
        const parent = join(deps.worktreesDir, project.id);
        await mkdir(parent, { recursive: true, mode: 0o700 });
        workdir = join(await realpath(parent), id);
        assertSandboxablePath(workdir);
        try {
          await addWorktree(root, workdir, head.headSha);
        } catch (error) {
          // A killed `worktree add` leaves a half-built folder and git's record of it.
          await undoCheckout(log, root, true, workdir, null);
          throw error;
        }
      } else {
        assertSandboxablePath(workdir);
        // Claude may now write in the project folder: note what `config.worktree` is today.
        noted = rememberProjectFolder(root);
        try {
          restore = await checkOutInPlace(db, project.id, root, head.headSha);
        } catch (error) {
          if (noted) forgetProjectFolder(root);
          throw error;
        }
      }

      const review: Review = {
        id,
        projectId: project.id,
        title: head.title,
        source: head.source,
        headBranch: head.headBranch,
        headSha: head.headSha,
        baseBranch,
        baseSha,
        mergeBaseSha,
        workdir,
        isolated: input.isolated,
        prompt: input.prompt,
        status: "idle",
        sessionId: null,
        fixMode: false,
        model: null,
        createdAt: at,
        updatedAt: at,
      };
      try {
        insertReview(db, review, restore);
      } catch (error) {
        if (noted) forgetProjectFolder(root);
        await undoCheckout(log, root, input.isolated, workdir, restore);
        if (isUniqueViolation(error)) {
          throw new AppFailure("checkout_busy", "Another review already uses the project folder", {
            cause: error,
          });
        }
        throw error;
      }
      log.info("review started", {
        id,
        project: project.id,
        isolated: input.isolated,
        head: shortSha(head.headSha),
      });
      return review;
    };
    return serialized(project.id, start);
  }

  /**
   * Closes a review. The record is always archived: if cleaning up the folder fails (project moved,
   * branch deleted), the note says what was left behind instead of keeping the review stuck open.
   */
  async function close(id: string): Promise<CloseReviewResult> {
    const first = openRecord(db, id);

    return serialized(first.review.projectId, async () => {
      // Re-read inside the queue: a second close of the same review must not clean up twice.
      const { review, restoreBranch } = openRecord(db, id);
      const root = projectOrFail(db, review.projectId).path;

      let note: string | null = null;
      try {
        if (review.isolated) {
          // Defense in depth: only ever delete `<worktreesDir>/<projectId>/<reviewId>`.
          const parent = await realpath(deps.worktreesDir).catch(() => deps.worktreesDir);
          if (review.workdir !== join(parent, review.projectId, review.id)) {
            note = `Did not delete ${review.workdir}: it is not a PRoblem worktree.`;
          } else {
            await removeWorktree(root, review.workdir);
          }
        } else {
          assertProjectFolder(root);
          note = await restoreProjectFolder(root, review, restoreBranch);
        }
      } catch (error) {
        log.error("review cleanup failed", { id, error });
        const detail = error instanceof Error ? error.message : String(error);
        note = review.isolated
          ? `The worktree could not be removed (${detail}). Delete ${review.workdir} yourself.`
          : `The project folder could not be switched back (${detail}).`;
      }
      if (!review.isolated) forgetProjectFolder(root);
      markReviewClosed(db, id, now());
      log.info("review closed", { id });
      return { note };
    });
  }

  return {
    checkUpdate: (id) => checkUpdate(ctx, id),
    checkInBackground,
    refresh: (id) => refreshReview(ctx, serialized, id),
    list: () => listOpenReviews(db),
    get: (id) => openRecord(db, id).review,
    create,
    close,
    branches: async (projectId) => {
      const root = projectOrFail(db, projectId).path;
      assertProjectFolder(root);
      return listBranches(root);
    },
    assertFolderSafe: async (id) => {
      const { review } = openRecord(db, id);
      await assertReviewFolderSafe(projectOrFail(db, review.projectId).path, review);
    },
  };
}
