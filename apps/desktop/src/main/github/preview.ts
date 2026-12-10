import type { DatabaseSync } from "node:sqlite";
import type { PostItem, PostPreview, Review } from "@problem/shared";
import type { ChangesService } from "../changes/service.ts";
import { listFindings } from "../findings/repository.ts";
import type { GhClient } from "../git/gh.ts";
import { formatFinding } from "./format.ts";
import { pullRequestOf } from "./pullRequest.ts";

export interface PreviewDeps {
  db: DatabaseSync;
  gh: Pick<GhClient, "pullRequestsForBranch" | "viewPullRequest">;
  changes: Pick<ChangesService, "file">;
}

/** What posting would do for each finding: the exact text, inline or in the summary, and why. */
export async function buildPreview(deps: PreviewDeps, review: Review): Promise<PostPreview> {
  const { db, gh } = deps;
  const reviewId = review.id;
  const pr = await pullRequestOf(db, gh, review);
  if (typeof pr === "string") return { status: "none", reason: pr };
  const info = await gh.viewPullRequest(pr.repo, pr.number);
  // Lines are checked against our diff; it is GitHub's diff only when both compare with the
  // same base branch. Otherwise an unknown line would make GitHub reject the whole review.
  const sameBase = info.baseRefName === review.baseBranch;
  const findings = listFindings(db, reviewId).filter(
    (f) => f.withdrawnReason === null && f.verdict !== "dismissed",
  );
  const linesOf = new Map<string, Set<number> | undefined>();
  const diffLines = async (file: string) => {
    if (!linesOf.has(file)) {
      try {
        const diff = await deps.changes.file(reviewId, file);
        const lines = new Set<number>();
        for (const hunk of diff.hunks) {
          for (const line of hunk.lines) if (line.newLine !== null) lines.add(line.newLine);
        }
        linesOf.set(file, lines);
      } catch {
        linesOf.set(file, undefined);
      }
    }
    return linesOf.get(file);
  };
  const items: PostItem[] = [];
  for (const finding of findings) {
    let reason: string | null = null;
    if (!sameBase) {
      reason = `the pull request targets ${info.baseRefName}, this review compares with ${review.baseBranch}`;
    } else if (finding.file === null || finding.line === null) {
      reason = finding.file === null ? "it is about the change as a whole" : "it has no line";
    } else {
      const lines = await diffLines(finding.file);
      if (!lines) reason = `${finding.file} is not changed in the pull request`;
      else if (!lines.has(finding.line)) reason = `line ${finding.line} is not part of the diff`;
    }
    items.push({
      number: finding.number,
      placement: reason === null ? "inline" : "summary",
      reason,
      text: formatFinding(finding, reason !== null),
      // A security finding (a leaked secret, a vulnerability) is public once posted: the user
      // picks it in the preview, accepting it is not enough.
      selected:
        finding.verdict === "accepted" &&
        finding.postedUrl === null &&
        finding.securityCategory === null,
      postedUrl: finding.postedUrl,
    });
  }
  return { status: "ok", pullRequest: pr, upToDate: info.headRefOid === review.headSha, items };
}
