import { randomUUID } from "node:crypto";
import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { CloseReviewResult, CreateReviewRequest, Review, UpdateCheck } from "@problem/shared";
import type { ActivityService } from "../activity/service.ts";
import { assertSandboxablePath } from "../claude/reviewOptions.ts";
import { AppFailure, type Logger } from "../errors.ts";
import type { GhClient } from "../git/gh.ts";
import { gitDirConfigWorktree } from "../git/pointer.ts";
import { listBranches, mergeBase, resolveBaseCommit } from "../git/refs.ts";
import { type GitRepo, readGitDirs } from "../git/repo.ts";
import { addWorktree, removeWorktree, stillThere } from "../git/worktree.ts";
import { isUniqueViolation, listProjects } from "../projects/repository.ts";
import { checkOutInPlace, restoreProjectFolder, undoCheckout } from "./checkout.ts";
import { openRecord, projectOrFail, type ReviewContext, shortSha } from "./context.ts";
import {
  type GitRecord,
  getProjectGit,
  quarantineProject,
  quarantineProjectsUnder,
} from "./gitRecord.ts";
import { pinProjectFolder, projectGit, reviewGit } from "./guard.ts";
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
  /**
   * The target PRoblem's git runs on in the review's folder. Refuses (`checkout_failed`) when the
   * folder's `.git` was rewritten (issue #47).
   */
  repo(id: string): Promise<GitRepo>;
  /**
   * Records the git dirs and baselines that projects and open reviews from before migration 12
   * lack. Run once at startup, before anything else uses git; failures are logged and refuse later.
   * A project folder that is not there is skipped without pausing the project (it is recorded
   * when it is back); one that is there but fails its checks is paused.
   */
  recordGitBaselines(): Promise<void>;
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
    const first = await projectGit(db, project);
    const looksLikeUrl = input.source.includes("://");
    const head = looksLikeUrl
      ? await resolvePullRequest(gh, first, input.source)
      : await resolveBranch(first, input.source);

    const baseBranch = input.base ?? head.defaultBase;
    const baseSha = await resolveBaseCommit(first, head.remote, baseBranch);
    const mergeBaseSha = (await mergeBase(first, head.headSha, baseSha)) ?? null;

    const id = randomUUID();
    const at = now().toISOString();
    const start = async (): Promise<Review> => {
      let workdir = root;
      let restore: string | null = null;
      let record: GitRecord;
      // Where PRoblem's git runs in the review's folder, and for undoing a failed start.
      let target: GitRepo;
      // The fetches above took time: check the folder again before anything is checked out.
      const projectRepo = await projectGit(db, project);
      if (input.isolated) {
        const parent = join(deps.worktreesDir, project.id);
        await mkdir(parent, { recursive: true, mode: 0o700 });
        workdir = join(await realpath(parent), id);
        assertSandboxablePath(workdir);
        try {
          await addWorktree(projectRepo, workdir, head.headSha);
          // git has just written the worktree's `.git`: record what it points at, and make sure
          // it is the worktree git made for this folder, inside the project's own git dir.
          const common = (await readGitDirs(projectRepo)).commonDir;
          const dirs = await readGitDirs(workdir);
          if (dirs.commonDir !== common || dirs.gitDir !== join(common, "worktrees", id)) {
            throw new AppFailure(
              "checkout_failed",
              "The new worktree does not use the project's repository",
            );
          }
          record = {
            ...dirs,
            worktreeConfig: gitDirConfigWorktree(dirs.gitDir),
            ident: null,
            files: null,
          };
        } catch (error) {
          // A killed `worktree add` leaves a half-built folder and git's record of it.
          await undoCheckout(log, projectRepo, true, workdir, null);
          throw error;
        }
        target = projectRepo;
      } else {
        assertSandboxablePath(workdir);
        // Claude may now write in the project folder: fix its git dirs and note `config.worktree`.
        const pinned = await pinProjectFolder(root, db);
        record = pinned.record;
        target = pinned.target;
        restore = await checkOutInPlace(db, project.id, target, head.headSha);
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
        // One statement, so the review and its git record are saved together or not at all.
        insertReview(db, review, restore, record);
      } catch (error) {
        await undoCheckout(log, target, input.isolated, workdir, restore);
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
      const record = openRecord(db, id);
      const { review, restoreBranch } = record;
      const project = projectOrFail(db, review.projectId);

      let note: string | null = null;
      let paused = false;
      try {
        if (review.isolated) {
          // Defense in depth: only ever delete `<worktreesDir>/<projectId>/<reviewId>`.
          const parent = await realpath(deps.worktreesDir).catch(() => deps.worktreesDir);
          if (review.workdir !== join(parent, review.projectId, review.id)) {
            note = `Did not delete ${review.workdir}: it is not a PRoblem worktree.`;
          } else {
            await removeWorktree(await projectGit(db, project), review.workdir);
            // A rewritten registration makes git miss the folder and still report success.
            if (await stillThere(review.workdir)) {
              note = `The worktree was not removed. Delete ${review.workdir} yourself.`;
            }
          }
        } else {
          let target: GitRepo;
          try {
            target = await reviewGit(db, project, record);
          } catch (error) {
            // Whatever went wrong, the folder's `.git` cannot be vouched for (fail closed): no
            // git runs there, nor in a project whose git dir lies under this one, until the user
            // has looked and trusts it again.
            quarantineProject(db, project.id);
            paused = true;
            const dir = record.git?.commonDir ?? getProjectGit(db, project.id)?.commonDir;
            if (dir) quarantineProjectsUnder(db, dir);
            throw error;
          }
          note = await restoreProjectFolder(target, review, restoreBranch);
        }
      } catch (error) {
        log.error("review cleanup failed", { id, error });
        const detail = error instanceof Error ? error.message : String(error);
        const trustAgain =
          "PRoblem paused git in the project: check its .git, then choose \"Trust this project's git again\" in the project's settings.";
        if (review.isolated) {
          note = `The worktree could not be removed (${detail}). Delete ${review.workdir} yourself.`;
        } else if (paused && error instanceof AppFailure && error.code === "path_not_found") {
          note = `The project folder is not there, so it could not be switched back. ${trustAgain}`;
        } else {
          note = `The project folder could not be switched back (${detail}).${paused ? ` ${trustAgain}` : ""}`;
        }
      }
      markReviewClosed(db, id, now());
      log.info("review closed", { id });
      return { note };
    });
  }

  async function repo(id: string): Promise<GitRepo> {
    const record = openRecord(db, id);
    return reviewGit(db, projectOrFail(db, record.review.projectId), record);
  }

  async function recordGitBaselines(): Promise<void> {
    for (const project of listProjects(db)) {
      // Also fills in the baseline of the project's open in-place review.
      await projectGit(db, project).catch((error: unknown) =>
        log.error("could not record a project's git dirs", { project: project.id, error }),
      );
    }
    for (const review of listOpenReviews(db)) {
      if (!review.isolated) continue;
      await repo(review.id).catch((error: unknown) =>
        log.error("could not record a review's git dirs", { review: review.id, error }),
      );
    }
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
      return listBranches(await projectGit(db, projectOrFail(db, projectId)));
    },
    repo,
    recordGitBaselines,
  };
}
