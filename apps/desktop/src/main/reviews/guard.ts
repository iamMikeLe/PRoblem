import type { Review } from "@problem/shared";
import {
  assertNoNestedGit,
  assertPlainProjectFolder,
  assertWorktreePointer,
} from "../git/pointer.ts";

/**
 * Run right before PRoblem's own git touches a review's folder or the project folder (issue #47):
 * a review's approved commands may have rewritten `.git` there. Throws `checkout_failed`.
 * In-place reviews work in the user's own folder, which may hold nested repositories on purpose,
 * so only isolated worktrees are searched for a nested `.git`.
 */
export async function assertReviewFolderSafe(root: string, review: Review): Promise<void> {
  assertPlainProjectFolder(root);
  if (!review.isolated) return;
  await assertWorktreePointer(root, review.workdir);
  assertNoNestedGit(review.workdir);
}
