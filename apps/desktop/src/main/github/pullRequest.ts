import type { DatabaseSync } from "node:sqlite";
import { type PullRequestLink, PullRequestLinkSchema, type Review } from "@problem/shared";
import { z } from "zod";
import type { GhClient } from "../git/gh.ts";
import { githubRepoOf } from "../git/github.ts";
import { listRemotes, primaryRemote } from "../git/refs.ts";
import { getProject } from "../projects/repository.ts";
import { assertProjectFolder } from "../reviews/guard.ts";

/**
 * The review's pull request: its source, or (for a branch) the open PR whose head it is, found
 * once and remembered. A string is the reason there is none.
 */
export async function pullRequestOf(
  db: DatabaseSync,
  gh: Pick<GhClient, "pullRequestsForBranch">,
  review: Review,
): Promise<PullRequestLink | string> {
  if (review.source.kind === "pull-request") {
    const { repo, number, url } = review.source;
    return { repo, number, url };
  }
  const stored = z
    .object({ linked_pr: z.string().nullable() })
    .optional()
    .parse(db.prepare("SELECT linked_pr FROM reviews WHERE id = ?").get(review.id));
  if (stored?.linked_pr) {
    const parsed = PullRequestLinkSchema.safeParse(JSON.parse(stored.linked_pr));
    if (parsed.success) return parsed.data;
  }
  const project = getProject(db, review.projectId);
  if (project) assertProjectFolder(project.path);
  const remote = project ? primaryRemote(await listRemotes(project.path)) : undefined;
  const repo = remote ? githubRepoOf(remote.url) : undefined;
  if (!repo) return "This project has no GitHub remote.";
  const candidates = await gh.pullRequestsForBranch(repo, review.headBranch);
  const open = candidates.find((pr) => pr.headRefOid === review.headSha) ?? candidates[0];
  if (!open) return `No open pull request has ${review.headBranch} as its branch.`;
  const link: PullRequestLink = { repo, number: open.number, url: open.url };
  db.prepare("UPDATE reviews SET linked_pr = ? WHERE id = ?").run(JSON.stringify(link), review.id);
  return link;
}
