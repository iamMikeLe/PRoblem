import type { DatabaseSync } from "node:sqlite";
import type { Review } from "@problem/shared";
import { AppFailure, type Logger } from "../errors.ts";
import { resolveCommit } from "../git/refs.ts";
import {
  checkout,
  currentBranch,
  hasLocalChanges,
  ignoredFilesOverwrittenBy,
  removeWorktree,
} from "../git/worktree.ts";
import { shortSha } from "./context.ts";
import { findOpenInPlaceReview } from "./repository.ts";

/** Prepares the in-place checkout; returns the branch to restore on close. Call only inside the project's CheckoutQueue. */
export async function checkOutInPlace(
  db: DatabaseSync,
  projectId: string,
  root: string,
  sha: string,
): Promise<string | null> {
  const busy = findOpenInPlaceReview(db, projectId);
  if (busy) {
    throw new AppFailure(
      "checkout_busy",
      `"${busy.title}" is already reviewed in the project folder. Close it, or use an isolated worktree.`,
    );
  }
  if (await hasLocalChanges(root)) {
    throw new AppFailure(
      "local_changes",
      "The project folder has uncommitted changes. Commit or stash them, or use an isolated worktree.",
    );
  }
  const atRisk = await ignoredFilesOverwrittenBy(root, sha);
  if (atRisk.length > 0) {
    const shown = atRisk.slice(0, 3).join(", ") + (atRisk.length > 3 ? ", …" : "");
    throw new AppFailure(
      "ignored_files_at_risk",
      `Checking out this review would overwrite ignored files in the project folder (${shown}). Use an isolated worktree.`,
    );
  }
  const restore = (await currentBranch(root)) ?? null;
  await checkout(root, { sha });
  return restore;
}

/** Undoes a failed start. Call only inside the project's CheckoutQueue. */
export async function undoCheckout(
  log: Logger,
  root: string,
  isolated: boolean,
  workdir: string,
  restore: string | null,
) {
  try {
    if (isolated) await removeWorktree(root, workdir);
    else if (restore) await checkout(root, { branch: restore });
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
  root: string,
  review: Review,
  restoreBranch: string | null,
) {
  const head = await resolveCommit(root, "HEAD");
  const untouched = (await currentBranch(root)) === undefined && head === review.headSha;
  if (!untouched)
    return "The project folder has moved on since the review started, so it was left as it is.";
  if (!restoreBranch)
    return `The project folder stays at ${shortSha(review.headSha)} (it was not on a branch before).`;
  if (await hasLocalChanges(root)) {
    return `The project folder has uncommitted changes, so it stays at ${shortSha(review.headSha)}. Switch back to ${restoreBranch} yourself.`;
  }
  await checkout(root, { branch: restoreBranch });
  return `Switched the project folder back to ${restoreBranch}.`;
}
