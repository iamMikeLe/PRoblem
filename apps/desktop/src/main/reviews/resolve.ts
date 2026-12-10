import type { Review, ReviewSource } from "@problem/shared";
import { AppFailure } from "../errors.ts";
import type { GhClient } from "../git/gh.ts";
import { githubRepoOf, parsePullRequestUrl } from "../git/github.ts";
import {
  assertBranchName,
  defaultBaseBranch,
  fetchRefspec,
  listRemotes,
  primaryRemote,
  resolveBranchHead,
  resolveCommit,
} from "../git/refs.ts";
import type { GitRepo } from "../git/repo.ts";

/** What to check out, resolved from the user's input. */
export interface ResolvedHead {
  source: ReviewSource;
  title: string;
  headBranch: string;
  headSha: string;
  defaultBase: string;
  /** Remote to fetch the base from (`undefined` for a repository without remotes). */
  remote: string | undefined;
}

export type Unattended = { unattended?: boolean };

export async function resolvePullRequest(
  gh: GhClient,
  root: GitRepo,
  url: string,
  options: Unattended = {},
): Promise<ResolvedHead> {
  const ref = parsePullRequestUrl(url);
  if (!ref) {
    throw new AppFailure(
      "invalid_source",
      "Only GitHub pull request links are supported (https://github.com/<owner>/<repo>/pull/<n>)",
    );
  }
  const repo = `${ref.owner}/${ref.repo}`.toLowerCase();
  const remote = (await listRemotes(root)).find((r) => githubRepoOf(r.url) === repo);
  if (!remote) {
    throw new AppFailure(
      "pr_repo_mismatch",
      `This project has no remote for ${repo}; the pull request belongs to another repository`,
    );
  }
  const info = await gh.viewPullRequest(repo, ref.number);
  // Fetch into the app's own namespace, so parallel starts never race on FETCH_HEAD.
  const target = `refs/problem/pull/${ref.number}`;
  await fetchRefspec(root, remote.name, `+refs/pull/${ref.number}/head:${target}`, options);
  const headSha = await resolveCommit(root, target);
  if (!headSha) throw new AppFailure("fetch_failed", `Could not fetch pull request #${ref.number}`);
  return {
    source: { kind: "pull-request", url: info.url, number: info.number, repo },
    title: info.title,
    headBranch: info.headRefName,
    headSha,
    defaultBase: info.baseRefName,
    remote: remote.name,
  };
}

export async function resolveBranch(
  root: GitRepo,
  branch: string,
  options: Unattended = {},
): Promise<ResolvedHead> {
  await assertBranchName(root, branch);
  const remote = primaryRemote(await listRemotes(root))?.name;
  const headSha = await resolveBranchHead(root, remote, branch, options);
  return {
    source: { kind: "branch", branch },
    title: branch,
    headBranch: branch,
    headSha,
    defaultBase: await defaultBaseBranch(root, remote),
    remote,
  };
}

/** The review's branch or pull request as it is now on the remote. */
export function resolveLatest(
  gh: GhClient,
  review: Review,
  root: GitRepo,
  options: Unattended = {},
): Promise<ResolvedHead> {
  return review.source.kind === "pull-request"
    ? resolvePullRequest(gh, root, review.source.url, options)
    : resolveBranch(root, review.source.branch, options);
}
