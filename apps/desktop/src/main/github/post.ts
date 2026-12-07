import type { DatabaseSync } from "node:sqlite";
import {
  GITHUB_BODY_MAX,
  type PostPreview,
  type PostReviewRequest,
  type PostReviewResult,
  type Review,
} from "@problem/shared";
import { z } from "zod";
import type { ActivityService } from "../activity/service.ts";
import { AppFailure, type Logger } from "../errors.ts";
import { listFindings, markPosted } from "../findings/repository.ts";
import type { GhClient } from "../git/gh.ts";

export interface PostDeps {
  db: DatabaseSync;
  gh: Pick<GhClient, "postReview">;
  log: Logger;
  activity?: Pick<ActivityService, "record">;
}

/**
 * Posts the findings the user chose in the preview dialog as one GitHub review. `plan` is the
 * preview just computed for it: only what it offers can be posted (arch.no-unclicked-posts).
 */
export async function postReview(
  deps: PostDeps,
  review: Review,
  plan: PostPreview,
  request: PostReviewRequest,
): Promise<PostReviewResult> {
  const { db, gh } = deps;
  if (plan.status !== "ok") throw new AppFailure("no_pull_request", plan.reason);
  if (!plan.upToDate) {
    throw new AppFailure(
      "pr_moved",
      "The pull request has new commits. Refresh the review in the Changes tab, then post.",
    );
  }
  // Only findings the preview offers (not dismissed, withdrawn or posted), at the place the
  // preview decides. The text is the user's final text from the dialog, posted as is: unedited,
  // it is the preview's text, mentions neutralized; edited, it is the user's words (ADR 0017).
  const chosen = request.findings.map(({ number, text }) => {
    const item = plan.items.find((i) => i.number === number);
    if (!item) throw new AppFailure("finding_not_found", `Finding #${number} cannot be posted`);
    if (item.postedUrl !== null) {
      throw new AppFailure(
        "already_posted",
        `Finding #${number} was already posted (${item.postedUrl}).`,
      );
    }
    return { ...item, text, edited: text !== item.text };
  });
  const numbers = chosen.map((item) => item.number);
  const findings = new Map(listFindings(db, request.id).map((f) => [f.number, f]));
  const inline = chosen.filter((i) => i.placement === "inline");
  const summary = chosen.filter((i) => i.placement === "summary");
  const body = [request.body.trim(), summary.map((i) => i.text).join("\n\n---\n\n")]
    .filter((part) => part !== "")
    .join("\n\n---\n\n");
  if (body.length > GITHUB_BODY_MAX) {
    throw new AppFailure(
      "invalid_request",
      "The review's summary is too long for GitHub. Shorten it or post fewer findings in the summary.",
    );
  }
  let answer: unknown;
  try {
    answer = await gh.postReview(plan.pullRequest.repo, plan.pullRequest.number, {
      commit_id: review.headSha,
      event: request.event,
      body,
      comments: inline.map((item) => {
        const finding = findings.get(item.number);
        return { path: finding?.file, line: finding?.line, side: "RIGHT", body: item.text };
      }),
    });
  } catch (error) {
    // GitHub may have posted it: never offer these findings again as if they were not.
    if (error instanceof AppFailure && error.code === "post_uncertain") {
      markPosted(db, request.id, numbers, plan.pullRequest.url);
    }
    throw error;
  }
  const parsed = z
    .object({ html_url: z.string(), submitted_at: z.string().nullish() })
    .safeParse(answer);
  const url = parsed.success ? parsed.data.html_url : plan.pullRequest.url;
  markPosted(db, request.id, numbers, url);
  deps.activity?.record(request.id, {
    kind: "posted",
    findings: numbers.length,
    url,
    submittedAt: (parsed.success ? parsed.data.submitted_at : null) ?? null,
  });
  deps.log.info("review posted to GitHub", {
    review: request.id,
    findings: numbers.length,
    edited: chosen.filter((item) => item.edited).length,
  });
  return { url };
}
