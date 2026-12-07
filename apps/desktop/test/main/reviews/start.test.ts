import { existsSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { git, initRepo } from "../gitFixture.ts";
import { failureCode, PR_URL, useReviewHarness } from "./reviewHarness.ts";

describe("starting a review", () => {
  const harness = useReviewHarness();

  it("reviews a branch in an isolated worktree without touching the project checkout", async () => {
    const { fx, reviews, project, dir, request } = harness;
    const review = await reviews.create(request());

    expect(review).toMatchObject({
      title: "feature",
      source: { kind: "branch", branch: "feature" },
      headBranch: "feature",
      headSha: fx.featureSha,
      baseBranch: "main",
      baseSha: fx.mainSha,
      mergeBaseSha: fx.mainSha,
      isolated: true,
      status: "idle",
    });
    expect(review.workdir.startsWith(join(dir, "worktrees", project.id))).toBe(true);
    expect(git(review.workdir, "rev-parse", "HEAD")).toBe(fx.featureSha);
    expect(git(fx.repo, "symbolic-ref", "--short", "HEAD")).toBe("main");
    expect(reviews.list()).toEqual([review]);

    expect(await reviews.close(review.id)).toEqual({ note: null });
    expect(existsSync(review.workdir)).toBe(false);
    expect(reviews.list()).toEqual([]);
    expect(await failureCode(() => reviews.close(review.id))).toBe("review_not_found");
  });

  it("reviews a GitHub pull request, using its title, head and base", async () => {
    const review = await harness.reviews.create(harness.request({ source: `${PR_URL}/files` }));

    expect(harness.gh.viewPullRequest).toHaveBeenCalledWith("acme/payments", 7);
    expect(review).toMatchObject({
      title: "Retry idempotent webhooks",
      source: { kind: "pull-request", url: PR_URL, number: 7, repo: "acme/payments" },
      headBranch: "feature",
      headSha: harness.fx.featureSha,
      baseBranch: "main",
    });
    expect(git(harness.fx.repo, "rev-parse", "refs/problem/pull/7")).toBe(harness.fx.featureSha);
  });

  it("rejects pull requests of other repositories and links that are not GitHub PRs", async () => {
    const { reviews, request } = harness;
    expect(
      await failureCode(() =>
        reviews.create(request({ source: "https://github.com/other/repo/pull/1" })),
      ),
    ).toBe("pr_repo_mismatch");
    expect(
      await failureCode(() =>
        reviews.create(request({ source: "https://gitlab.com/acme/payments/-/merge_requests/1" })),
      ),
    ).toBe("invalid_source");
    expect(harness.gh.viewPullRequest).not.toHaveBeenCalled();
  });

  it("rejects branch names git would read as options or refuse, and unknown branches", async () => {
    const { reviews, request } = harness;
    for (const source of ["--upload-pack=touch /tmp/pwned", "a..b", "bad name"]) {
      expect(await failureCode(() => reviews.create(request({ source }))), source).toBe(
        "invalid_source",
      );
    }
    expect(await failureCode(() => reviews.create(request({ source: "nope" })))).toBe(
      "branch_not_found",
    );
    expect(await failureCode(() => reviews.create(request({ base: "missing-base" })))).toBe(
      "base_not_found",
    );
  });

  it("never runs repository hooks while checking out code under review", async () => {
    // A PR can ship its own hooks when the repo uses an in-tree hooks folder (husky and friends).
    const hooks = join(harness.fx.repo, ".husky");
    await mkdir(hooks);
    const marker = join(harness.dir, "hook-ran");
    await writeFile(join(hooks, "post-checkout"), `#!/bin/sh\ntouch "${marker}"\n`);
    await chmod(join(hooks, "post-checkout"), 0o755);
    git(harness.fx.repo, "config", "core.hooksPath", ".husky");

    await harness.reviews.create(harness.request());
    await harness.reviews.create(harness.request({ source: PR_URL, isolated: false }));
    expect(existsSync(marker)).toBe(false);
  });

  it("reports a failed fetch instead of reviewing a stale local branch", async () => {
    const { fx, dir } = harness;
    git(fx.repo, "branch", "--quiet", "feature", "main"); // stale local copy
    git(
      fx.repo,
      "config",
      `url.${join(dir, "offline.git")}.insteadOf`,
      "https://github.com/acme/payments.git",
    );
    git(fx.repo, "config", "--unset-all", `url.${join(dir, "origin.git")}.insteadOf`);
    expect(await failureCode(() => harness.reviews.create(harness.request()))).toBe("fetch_failed");
  });

  it("falls back to a local branch the remote does not have", async () => {
    git(harness.fx.repo, "branch", "--quiet", "local-only", "main");
    const review = await harness.reviews.create(harness.request({ source: "local-only" }));
    expect(review.headSha).toBe(harness.fx.mainSha);
  });

  it("works for a repository without remotes, using local branches", async () => {
    const local = join(harness.dir, "local");
    await mkdir(local);
    initRepo(local);
    git(local, "checkout", "--quiet", "-b", "topic");
    git(local, "commit", "--quiet", "--allow-empty", "-m", "topic");
    git(local, "checkout", "--quiet", "main");
    const localProject = await harness.projects.create({ path: local });

    const review = await harness.reviews.create(
      harness.request({ projectId: localProject.id, source: "topic" }),
    );
    expect(review).toMatchObject({ headBranch: "topic", baseBranch: "main" });
  });

  it("lists branch names for autocomplete without remote prefixes", async () => {
    expect(await harness.reviews.branches(harness.project.id)).toEqual(["feature", "main"]);
  });

  it("keeps a project with open reviews from being removed", async () => {
    const review = await harness.reviews.create(harness.request());
    expect(await failureCode(() => harness.projects.remove(harness.project.id))).toBe(
      "project_has_reviews",
    );
    await harness.reviews.close(review.id);
    harness.projects.remove(harness.project.id);
    expect(harness.projects.list()).toEqual([]);
  });
});
