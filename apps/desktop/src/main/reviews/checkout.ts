import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Review } from "@problem/shared";
import { AppFailure, type Logger } from "../errors.ts";
import { gitDirConfigWorktree } from "../git/pointer.ts";
import { resolveCommit } from "../git/refs.ts";
import { type GitRepo, readGitDirs } from "../git/repo.ts";
import {
  addWorktree,
  checkout,
  currentBranch,
  hasLocalChanges,
  ignoredFilesOverwrittenBy,
  removeWorktree,
} from "../git/worktree.ts";
import { shortSha } from "./context.ts";
import type { GitRecord } from "./gitRecord.ts";
import { findOpenInPlaceReview } from "./repository.ts";

/** Prepares the in-place checkout; returns the branch to restore on close. Call only inside the project's CheckoutQueue. */
export async function checkOutInPlace(
  db: DatabaseSync,
  projectId: string,
  repo: GitRepo,
  sha: string,
): Promise<string | null> {
  const busy = findOpenInPlaceReview(db, projectId);
  if (busy) {
    throw new AppFailure(
      "checkout_busy",
      `"${busy.title}" is already reviewed in the project folder. Close it, or use an isolated worktree.`,
    );
  }
  if (await hasLocalChanges(repo)) {
    throw new AppFailure(
      "local_changes",
      "The project folder has uncommitted changes. Commit or stash them, or use an isolated worktree.",
    );
  }
  const atRisk = await ignoredFilesOverwrittenBy(repo, sha);
  if (atRisk.length > 0) {
    const shown = atRisk.slice(0, 3).join(", ") + (atRisk.length > 3 ? ", …" : "");
    throw new AppFailure(
      "ignored_files_at_risk",
      `Checking out this review would overwrite ignored files in the project folder (${shown}). Use an isolated worktree.`,
    );
  }
  const restore = (await currentBranch(repo)) ?? null;
  await checkout(repo, { sha });
  return restore;
}

/** Undoes a failed start. Call only inside the project's CheckoutQueue. */
export async function undoCheckout(
  log: Logger,
  repo: GitRepo,
  isolated: boolean,
  workdir: string,
  restore: string | null,
) {
  try {
    if (isolated) await removeWorktree(repo, workdir);
    else if (restore) await checkout(repo, { branch: restore });
  } catch (error) {
    log.error("could not undo a failed review start", { workdir, error });
  }
}

/**
 * Puts the project folder back after an in-place review, but only when that is safe: the folder
 * must still be exactly where the review left it (detached at the review's head, no uncommitted
 * changes). Anything else means the user has been working there, so it is left alone.
 * Call only inside the project's CheckoutQueue.
 */
export async function restoreProjectFolder(
  repo: GitRepo,
  review: Review,
  restoreBranch: string | null,
) {
  const head = await resolveCommit(repo, "HEAD");
  const untouched = (await currentBranch(repo)) === undefined && head === review.headSha;
  if (!untouched)
    return "The project folder has moved on since the review started, so it was left as it is.";
  if (!restoreBranch)
    return `The project folder stays at ${shortSha(review.headSha)} (it was not on a branch before).`;
  if (await hasLocalChanges(repo)) {
    return `The project folder has uncommitted changes, so it stays at ${shortSha(review.headSha)}. Switch back to ${restoreBranch} yourself.`;
  }
  await checkout(repo, { branch: restoreBranch });
  return `Switched the project folder back to ${restoreBranch}.`;
}

/**
 * Makes the isolated review's worktree at `workdir` and records what its `.git` points at. git has
 * just written the worktree's `.git`: it must be the worktree git made for this folder, inside the
 * project's own git dir. Anything that goes wrong undoes the start (a killed `worktree add` leaves
 * a half-built folder and git's record of it). Call only inside the project's CheckoutQueue.
 */
export async function addIsolated(
  log: Logger,
  projectRepo: GitRepo,
  workdir: string,
  id: string,
  sha: string,
): Promise<GitRecord> {
  try {
    await addWorktree(projectRepo, workdir, sha);
    const common = (await readGitDirs(projectRepo)).commonDir;
    const dirs = await readGitDirs(workdir);
    if (dirs.commonDir !== common || dirs.gitDir !== join(common, "worktrees", id)) {
      throw new AppFailure(
        "checkout_failed",
        "The new worktree does not use the project's repository",
      );
    }
    return {
      ...dirs,
      worktreeConfig: gitDirConfigWorktree(dirs.gitDir),
      ident: null,
      files: null,
      filesList: null,
    };
  } catch (error) {
    await undoCheckout(log, projectRepo, true, workdir, null);
    throw error;
  }
}
