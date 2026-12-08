import type { Review } from "@problem/shared";
import {
  assertNoNestedGit,
  assertPlainProjectFolder,
  assertWorktreePointer,
  worktreeConfigFingerprint,
} from "../git/pointer.ts";

/**
 * `.git/config.worktree` of each project folder when PRoblem last started a review there (in
 * memory: after a restart there is no record and an existing file is accepted).
 */
const worktreeConfigs = new Map<string, string>();

/**
 * Notes the project folder's `config.worktree` when an in-place review starts. An existing note
 * stays. Returns whether this call made one, so a failed start can take it back.
 */
export function rememberProjectFolder(root: string): boolean {
  const fingerprint = worktreeConfigFingerprint(root);
  if (fingerprint === undefined || worktreeConfigs.has(root)) return false;
  worktreeConfigs.set(root, fingerprint);
  return true;
}

/** Drops the note when the in-place review is closed. */
export function forgetProjectFolder(root: string): void {
  worktreeConfigs.delete(root);
}

/** The cheap check of a project folder (files only), against what was noted when a review started. */
export function assertProjectFolder(root: string): void {
  assertPlainProjectFolder(root, worktreeConfigs.get(root));
}

/**
 * Run right before PRoblem's own git touches a review's folder or the project folder (issue #47):
 * a review's approved commands may have rewritten `.git` there. Throws `checkout_failed`.
 * Cheap enough for every click; the folder walk for a nested `.git` is `assertNoNestedGitIn`.
 */
export async function assertReviewFolderSafe(root: string, review: Review): Promise<void> {
  assertProjectFolder(root);
  if (review.isolated) await assertWorktreePointer(root, review.workdir);
}

/**
 * Walks an isolated review's folder for a nested `.git` (slow: once per refresh). In-place reviews
 * work in the user's own folder, which may hold submodules or vendored repositories on purpose.
 */
export async function assertNoNestedGitIn(review: Review): Promise<void> {
  if (review.isolated) await assertNoNestedGit(review.workdir);
}
