import type { UpdateCheck } from "@problem/shared";
import { commitsBetween, isAncestor } from "../git/refs.ts";
import { openRecord, projectOrFail, type ReviewContext } from "./context.ts";
import { projectGit, reviewGit } from "./guard.ts";
import type { CheckoutQueue } from "./queue.ts";
import { getReviewRecord } from "./repository.ts";
import { resolveLatest, type Unattended } from "./resolve.ts";

/** Background checks for new commits of one review run at most this often. */
const BACKGROUND_CHECK_MS = 5 * 60_000;

export async function checkUpdate(
  ctx: ReviewContext,
  id: string,
  options: Unattended = {},
): Promise<UpdateCheck> {
  const { db, gh, activity } = ctx;
  const record = openRecord(db, id);
  const { review } = record;
  const project = projectOrFail(db, review.projectId);
  // The review's own folder is not used here, but it must not have been rewritten either.
  await reviewGit(db, project, record);
  const root = await projectGit(db, project);
  const latest = await resolveLatest(gh, review, root, options);
  if (latest.headSha === review.headSha) {
    return {
      headSha: review.headSha,
      latestSha: latest.headSha,
      newCommits: 0,
      commits: [],
      rewritten: false,
    };
  }
  const rewritten = !(await isAncestor(root, review.headSha, latest.headSha));
  const { count, commits } = await commitsBetween(root, review.headSha, latest.headSha, 20);
  // Once per new head, however often it is checked; and not when the review was refreshed or
  // closed while the fetch ran (the row would be about a head it already has).
  const current = getReviewRecord(db, id);
  const unchanged = current?.closedAt === null && current.review.headSha === review.headSha;
  if (activity && unchanged && activity.last(id, "commits")?.detail.latestSha !== latest.headSha) {
    activity.record(id, {
      kind: "commits",
      newCommits: count,
      latestSha: latest.headSha,
      rewritten,
    });
  }
  return {
    headSha: review.headSha,
    latestSha: latest.headSha,
    newCommits: count,
    commits,
    rewritten,
  };
}

/**
 * The same check without anyone waiting (after a turn): in the project's queue, at most one at a
 * time per review and once per 5 minutes, never prompting for credentials.
 */
export function createBackgroundChecker(ctx: ReviewContext, serialized: CheckoutQueue) {
  const checking = new Set<string>();
  const lastChecked = new Map<string, number>();

  return function checkInBackground(id: string): void {
    const started = ctx.now().getTime();
    if (
      checking.has(id) ||
      started - (lastChecked.get(id) ?? Number.NEGATIVE_INFINITY) < BACKGROUND_CHECK_MS
    ) {
      return;
    }
    let projectId: string;
    try {
      projectId = openRecord(ctx.db, id).review.projectId;
    } catch {
      return;
    }
    checking.add(id);
    lastChecked.set(id, started);
    // In the project's queue, so it never fetches the same refs as a Refresh, start or close.
    serialized(projectId, () => checkUpdate(ctx, id, { unattended: true }))
      .catch((error: unknown) => ctx.log.info("background check failed", { review: id, error }))
      .finally(() => checking.delete(id));
  };
}
