import type { Review } from "@problem/shared";
import { AppFailure } from "../errors.ts";
import { mergeBase, resolveBaseCommit } from "../git/refs.ts";
import { checkout, hasLocalChanges, ignoredFilesOverwrittenBy } from "../git/worktree.ts";
import { openRecord, projectOrFail, type ReviewContext, shortSha } from "./context.ts";
import { assertNoNestedGitIn, projectGit, reviewGit } from "./guard.ts";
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
    const project = projectOrFail(db, review.projectId);
    // A review can have rewritten `.git` in its folder; git must not read that (issue #47), so
    // git runs on the dirs recorded at the start, and the same checks run again at each step.
    // The record is read each time: a review from before the record was kept gets one on first use.
    const safe = async () => ({
      project: await projectGit(db, project),
      review: await reviewGit(db, project, openRecord(db, id)),
    });
    const git = await safe();
    const latest = await resolveLatest(gh, review, git.project);
    if (latest.headSha === review.headSha) return review;
    // Uncommitted edits (fix mode, or the user's own in an in-place review) would be lost or
    // block the checkout: the user decides what to do with them first.
    // Checked again after the fetch, which can take minutes; the folder walk runs once.
    await safe();
    await assertNoNestedGitIn(review);
    if (await hasLocalChanges(git.review)) {
      throw new AppFailure(
        "local_changes",
        "The review's folder has uncommitted changes. Commit, stash or discard them, then refresh.",
      );
    }
    if (!review.isolated) {
      const atRisk = await ignoredFilesOverwrittenBy(git.project, latest.headSha);
      if (atRisk.length > 0) {
        throw new AppFailure(
          "ignored_files_at_risk",
          `Moving the project folder would overwrite ignored files (${atRisk.slice(0, 3).join(", ")}).`,
        );
      }
    }
    await safe();
    const baseSha = await resolveBaseCommit(git.project, latest.remote, review.baseBranch);
    const mergeBaseSha = (await mergeBase(git.project, latest.headSha, baseSha)) ?? null;
    await safe();
    await checkout(git.review, { sha: latest.headSha });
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
