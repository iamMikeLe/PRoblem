import type { Review } from "@problem/shared";
import { AppFailure } from "../errors.ts";
import { mergeBase, resolveBaseCommit } from "../git/refs.ts";
import { checkout, hasLocalChanges, ignoredFilesOverwrittenBy } from "../git/worktree.ts";
import { openRecord, projectOrFail, type ReviewContext, shortSha } from "./context.ts";
import { assertNoNestedGitIn, assertReviewFolderSafe } from "./guard.ts";
import type { CheckoutQueue } from "./queue.ts";
import { updateReviewHead } from "./repository.ts";
import { resolveLatest } from "./resolve.ts";

/** Moves the review's folder to the latest head; the caller makes sure Claude is not working. */
export async function refreshReview(
  ctx: ReviewContext,
  serialized: CheckoutQueue,
  id: string,
): Promise<Review> {
  const { db, gh, log, activity, now } = ctx;
  const first = openRecord(db, id).review;
  return serialized(first.projectId, async () => {
    const { review } = openRecord(db, id);
    const root = projectOrFail(db, review.projectId).path;
    // A review can have rewritten `.git` in its folder; git must not read that (issue #47).
    await assertReviewFolderSafe(root, review);
    const latest = await resolveLatest(gh, review, root);
    if (latest.headSha === review.headSha) return review;
    // Uncommitted edits (fix mode, or the user's own in an in-place review) would be lost or
    // block the checkout: the user decides what to do with them first.
    // Checked again after the fetch, which can take minutes; the folder walk runs once.
    await assertReviewFolderSafe(root, review);
    await assertNoNestedGitIn(review);
    if (await hasLocalChanges(review.workdir)) {
      throw new AppFailure(
        "local_changes",
        "The review's folder has uncommitted changes. Commit, stash or discard them, then refresh.",
      );
    }
    if (!review.isolated) {
      const atRisk = await ignoredFilesOverwrittenBy(root, latest.headSha);
      if (atRisk.length > 0) {
        throw new AppFailure(
          "ignored_files_at_risk",
          `Moving the project folder would overwrite ignored files (${atRisk.slice(0, 3).join(", ")}).`,
        );
      }
    }
    await assertReviewFolderSafe(root, review);
    const baseSha = await resolveBaseCommit(root, latest.remote, review.baseBranch);
    const mergeBaseSha = (await mergeBase(root, latest.headSha, baseSha)) ?? null;
    await assertReviewFolderSafe(root, review);
    await checkout(review.workdir, { sha: latest.headSha });
    updateReviewHead(
      db,
      id,
      { title: latest.title, headSha: latest.headSha, baseSha, mergeBaseSha },
      now(),
    );
    // The "New commits" rows asked for this refresh; they no longer ask for anything.
    activity?.resolve(id, "commits");
    log.info("review refreshed", {
      id,
      from: shortSha(review.headSha),
      to: shortSha(latest.headSha),
    });
    return openRecord(db, id).review;
  });
}
