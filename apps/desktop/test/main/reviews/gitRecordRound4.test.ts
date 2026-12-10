import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gitTreeListing, listingFingerprint } from "../../../src/main/git/gitTree.ts";
import { runGit } from "../../../src/main/git/repo.ts";
import { getProjectGit } from "../../../src/main/reviews/gitRecord.ts";
import { git } from "../gitFixture.ts";
import { failureCode, useReviewHarness } from "./reviewHarness.ts";

const fingerprint = (dir: string, skip?: ReadonlySet<string>) =>
  listingFingerprint(gitTreeListing(dir, skip));

// Issue #53, review round 4: PRoblem's own worktrees do not pause a sparse project, a folder that
// is not there is not paused, and the hooks and worktree pointers are watched. Scripts only write
// a marker inside the test's temporary folder; each attack has a control that sees it.
describe("own isolated reviews next to an in-place review", () => {
  const h = useReviewHarness();
  const quarantined = () =>
    h.projects.list().some((p) => p.id === h.project.id && p.gitQuarantined);

  it("adding and removing PRoblem's own worktree changes nothing the in-place review refuses", async () => {
    // A sparse-checkout project: git keeps its settings in .git/config.worktree.
    git(h.fx.repo, "config", "core.repositoryformatversion", "1");
    git(h.fx.repo, "config", "extensions.worktreeConfig", "true");
    git(h.fx.repo, "config", "--worktree", "core.sparseCheckout", "false");
    const inPlace = await h.reviews.create(h.request({ isolated: false }));
    const commonDir = join(h.fx.repo, ".git");
    const before = fingerprint(commonDir);

    const isolated = await h.reviews.create(h.request());
    // Control: the worktree PRoblem just added does change the tree as a whole.
    expect(fingerprint(commonDir), "control").not.toBe(before);
    await expect(h.reviews.repo(inPlace.id)).resolves.toBeDefined();
    expect(quarantined()).toBe(false);

    await h.reviews.close(isolated.id);
    await expect(h.reviews.repo(inPlace.id)).resolves.toBeDefined();
    const { note } = await h.reviews.close(inPlace.id);
    expect(note).not.toMatch(/Refusing to run git/);
    expect(quarantined()).toBe(false);
    await expect(h.reviews.branches(h.project.id)).resolves.toContain("main");
  });
});

describe("a project folder that is not there", () => {
  const h = useReviewHarness();
  const quarantined = () =>
    h.projects.list().some((p) => p.id === h.project.id && p.gitQuarantined);
  const away = () => join(h.dir, "moved-away");

  it("is unavailable, not paused, and works again when it is back", async () => {
    renameSync(h.fx.repo, away());
    expect(await failureCode(() => h.reviews.branches(h.project.id))).toBe("path_not_found");
    await expect(h.reviews.branches(h.project.id)).rejects.toThrow(/project folder is not there/);
    expect(quarantined()).toBe(false);

    renameSync(away(), h.fx.repo);
    await expect(h.reviews.branches(h.project.id)).resolves.toContain("main");
  });

  it("at startup, before its git dirs were recorded, is skipped and recorded when it is back", async () => {
    h.db
      .prepare("UPDATE projects SET git_dir = NULL, git_common_dir = NULL, git_ident = NULL")
      .run();
    renameSync(h.fx.repo, away());
    await h.reviews.recordGitBaselines();
    expect(quarantined()).toBe(false);
    expect(getProjectGit(h.db, h.project.id)).toBeNull();

    renameSync(away(), h.fx.repo);
    await expect(h.reviews.branches(h.project.id)).resolves.toContain("main");
    expect(getProjectGit(h.db, h.project.id)).not.toBeNull();
    expect(quarantined()).toBe(false);
  });

  it("a folder that is there but fails its first recording is paused, so Trust is offered", async () => {
    h.db
      .prepare("UPDATE projects SET git_dir = NULL, git_common_dir = NULL, git_ident = NULL")
      .run();
    // A `commondir` in a plain `.git` is what a redirect looks like.
    writeFileSync(join(h.fx.repo, ".git", "commondir"), "../..\n");
    await h.reviews.recordGitBaselines();
    expect(quarantined()).toBe(true);
    expect(await failureCode(() => h.reviews.branches(h.project.id))).toBe("checkout_failed");
  });
});

describe("hooks and worktree pointers inside a project's .git", () => {
  const h = useReviewHarness();
  const marker = () => join(h.dir, "marker");
  const quarantined = () =>
    h.projects.list().some((p) => p.id === h.project.id && p.gitQuarantined);
  const script = (name: string, body: string) => {
    const path = join(h.dir, name);
    writeFileSync(path, `#!/bin/sh\necho ran >> '${marker()}'\n${body}`, { mode: 0o755 });
    return path;
  };

  it("a hook planted during an in-place review refuses the close and pauses the project", async () => {
    const review = await h.reviews.create(h.request({ isolated: false }));
    mkdirSync(join(h.fx.repo, ".git", "hooks"), { recursive: true });
    cpSync(script("hook.sh", ""), join(h.fx.repo, ".git", "hooks", "pre-commit"));

    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/Refusing to run git/);
    expect(quarantined()).toBe(true);
    expect(existsSync(marker())).toBe(false);

    // Control: the user's own git runs it.
    execFileSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "--quiet",
        "--allow-empty",
        "-m",
        "x",
      ],
      { cwd: h.fx.repo },
    );
    expect(existsSync(marker()), "control").toBe(true);
  });

  it("a commondir pointer rewritten in a worktree's registration refuses the close", async () => {
    // The user's own linked worktree, and a copy of the repository with a program in its config.
    const other = join(h.dir, "other-worktree");
    git(h.fx.repo, "worktree", "add", "--quiet", "--detach", other);
    const evil = join(h.dir, "evil-git");
    cpSync(join(h.fx.repo, ".git"), evil, { recursive: true });
    writeFileSync(
      join(evil, "config"),
      `${await configOf(h.fx.repo)}[core]\n\tfsmonitor = ${script("fsmonitor.sh", "")}\n`,
    );

    const review = await h.reviews.create(h.request({ isolated: false }));
    writeFileSync(join(h.fx.repo, ".git", "worktrees", "other-worktree", "commondir"), `${evil}\n`);

    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/Refusing to run git/);
    expect(quarantined()).toBe(true);
    expect(existsSync(marker())).toBe(false);

    await runGit(other, ["status", "--porcelain"]).catch(() => undefined);
    expect(existsSync(marker()), "control").toBe(true);
  });

  async function configOf(repo: string): Promise<string> {
    const { readFileSync } = await import("node:fs");
    return readFileSync(join(repo, ".git", "config"), "utf8");
  }
});
