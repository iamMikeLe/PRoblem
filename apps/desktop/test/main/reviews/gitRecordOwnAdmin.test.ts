import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gitTreeListing, listingFingerprint } from "../../../src/main/git/gitTree.ts";
import { runGit } from "../../../src/main/git/repo.ts";
import { git } from "../gitFixture.ts";
import { failureCode, useReviewHarness } from "./reviewHarness.ts";

const fingerprint = (dir: string, skip?: ReadonlySet<string>) =>
  listingFingerprint(gitTreeListing(dir, skip));

// Issue #53, round 5: the registration of PRoblem's own isolated review inside the project's
// `.git` is held against what `git worktree add` wrote, instead of being skipped. Scripts only
// write a marker inside the test's temporary folder; each attack has a control that sees it.
describe("the registration of an open isolated review", () => {
  const h = useReviewHarness();
  const marker = () => join(h.dir, "marker");
  const quarantined = () =>
    h.projects.list().some((p) => p.id === h.project.id && p.gitQuarantined);
  const fsmonitor = () => {
    const path = join(h.dir, "fsmonitor.sh");
    writeFileSync(path, `#!/bin/sh\necho ran >> '${marker()}'\n`, { mode: 0o755 });
    return path;
  };
  const admin = (id: string, ...rest: string[]) =>
    join(h.fx.repo, ".git", "worktrees", id, ...rest);
  /** A copy of the repository whose config runs the marker script. */
  const evilCopy = (name: string, into = join(h.dir, name)) => {
    cpSync(join(h.fx.repo, ".git"), into, { recursive: true });
    writeFileSync(join(into, "config"), `[core]\n\tbare = false\n\tfsmonitor = ${fsmonitor()}\n`);
    return into;
  };

  async function refusedOnBothSides(inPlaceId: string, isolatedId: string) {
    const { note } = await h.reviews.close(inPlaceId);
    expect(note).toMatch(/Refusing to run git/);
    expect(quarantined()).toBe(true);
    expect(await failureCode(() => h.reviews.repo(isolatedId))).toBe("checkout_failed");
    expect(existsSync(marker())).toBe(false);
  }

  it("a rewritten commondir refuses the in-place close and the isolated review", async () => {
    const evil = evilCopy("evil-git");
    const isolated = await h.reviews.create(h.request());
    const inPlace = await h.reviews.create(h.request({ isolated: false }));
    writeFileSync(admin(isolated.id, "commondir"), `${evil}\n`);

    await refusedOnBothSides(inPlace.id, isolated.id);
    await runGit(isolated.workdir, ["status", "--porcelain"]).catch(() => undefined);
    expect(existsSync(marker()), "control").toBe(true);
  });

  it("a planted modules/x/config refuses the in-place close and the isolated review", async () => {
    // A branch whose tree has a submodule entry `x`: in a linked worktree its git dir is
    // `<registration>/modules/x`, which the user's own `git status` would enter.
    const evil = evilCopy("evil-sub");
    const sha = git(h.fx.repo, "rev-parse", "main");
    git(h.fx.repo, "checkout", "--quiet", "-b", "subtest", "main");
    git(h.fx.repo, "update-index", "--add", "--cacheinfo", `160000,${sha},x`);
    git(h.fx.repo, "commit", "--quiet", "-m", "add submodule x");
    git(h.fx.repo, "push", "--quiet", "origin", "subtest");
    git(h.fx.repo, "checkout", "--quiet", "main");
    git(h.fx.repo, "branch", "--quiet", "-D", "subtest");

    const isolated = await h.reviews.create(h.request({ source: "subtest" }));
    const inPlace = await h.reviews.create(h.request({ isolated: false }));
    mkdirSync(admin(isolated.id, "modules"), { recursive: true });
    cpSync(evil, admin(isolated.id, "modules", "x"), { recursive: true });
    mkdirSync(join(isolated.workdir, "x"), { recursive: true });
    writeFileSync(
      join(isolated.workdir, "x", ".git"),
      `gitdir: ${admin(isolated.id, "modules", "x")}\n`,
    );

    await refusedOnBothSides(inPlace.id, isolated.id);
    await runGit(isolated.workdir, ["status", "--porcelain"]).catch(() => undefined);
    expect(existsSync(marker()), "control").toBe(true);
  });

  it("a rewritten gitdir refuses the in-place close and the isolated review", async () => {
    const isolated = await h.reviews.create(h.request());
    const inPlace = await h.reviews.create(h.request({ isolated: false }));
    const before = fingerprint(join(h.fx.repo, ".git"), new Set([admin(isolated.id)]));
    writeFileSync(admin(isolated.id, "gitdir"), `${join(h.dir, "elsewhere", ".git")}\n`);
    // Control: the tree hash that skips the registration does not see it.
    expect(fingerprint(join(h.fx.repo, ".git"), new Set([admin(isolated.id)]))).toBe(before);

    await refusedOnBothSides(inPlace.id, isolated.id);
  });

  it("a commondir that goes through a symbolic link and `..` is not read as text (SYM2)", async () => {
    const isolated = await h.reviews.create(h.request());
    const inPlace = await h.reviews.create(h.request({ isolated: false }));
    // `<P>/lnk/../.git` reads as `<P>/.git` when `..` is folded as text; git follows `lnk` first
    // and ends in `<P>/fake/.git`.
    const fake = join(h.fx.repo, "fake");
    mkdirSync(join(fake, "sub"), { recursive: true });
    evilCopy("unused", join(fake, ".git"));
    symlinkSync(join(fake, "sub"), join(h.fx.repo, "lnk"));
    // The raw text: `join()` would fold the `..`.
    writeFileSync(admin(isolated.id, "commondir"), `${h.fx.repo}/lnk/../.git\n`);

    await refusedOnBothSides(inPlace.id, isolated.id);
    await runGit(isolated.workdir, ["status", "--porcelain"]).catch(() => undefined);
    expect(existsSync(marker()), "control").toBe(true);
  });

  it("a hard link inside it refuses the isolated review", async () => {
    const isolated = await h.reviews.create(h.request());
    await expect(h.reviews.repo(isolated.id)).resolves.toBeDefined();
    execFileSync("ln", [admin(isolated.id, "HEAD"), join(h.dir, "head-link")]);
    expect(await failureCode(() => h.reviews.repo(isolated.id))).toBe("checkout_failed");
  });

  it("closing it after a rewritten gitdir still removes the folder", async () => {
    const isolated = await h.reviews.create(h.request());
    writeFileSync(admin(isolated.id, "gitdir"), `${join(h.dir, "elsewhere", ".git")}\n`);
    const { note } = await h.reviews.close(isolated.id);
    // git misses the folder and still reports success; PRoblem then deletes its own folder.
    expect(note).toBeNull();
    expect(existsSync(isolated.workdir)).toBe(false);
  });
});

describe("closing an in-place review whose folder is not there", () => {
  const h = useReviewHarness();

  it("says the project is paused and how to trust it again", async () => {
    const review = await h.reviews.create(h.request({ isolated: false }));
    renameSync(h.fx.repo, join(h.dir, "moved-away"));
    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/not there/);
    expect(note).toMatch(/paused git in the project/);
    expect(note).toMatch(/Trust this project's git again/);
    expect(note).not.toMatch(/work again when it is back/);
    expect(h.projects.list().find((p) => p.id === h.project.id)?.gitQuarantined).toBe(true);
  });
});

describe("pointers and own worktrees in other shapes", () => {
  const h = useReviewHarness();
  const marker = () => join(h.dir, "marker");
  const home = process.env.HOME;
  afterEach(() => {
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
  });

  it("a linked-worktree project's .git file through a link and `..` pauses the project (SYM2)", async () => {
    const other = join(realpathSync(h.dir), "other");
    git(h.fx.repo, "worktree", "add", "--quiet", "--detach", other);
    const project = await h.projects.create({ path: other });
    // The registration git would use, in a copy of the repository whose config runs the marker.
    const fsmonitor = join(h.dir, "fsmonitor.sh");
    writeFileSync(fsmonitor, `#!/bin/sh\necho ran >> '${marker()}'\n`, { mode: 0o755 });
    cpSync(join(h.fx.repo, ".git"), join(other, "repo", ".git"), { recursive: true });
    writeFileSync(
      join(other, "repo", ".git", "config"),
      `[core]\n\tbare = false\n\tfsmonitor = ${fsmonitor}\n`,
    );
    mkdirSync(join(other, "fake", "sub"), { recursive: true });
    symlinkSync(join(other, "fake", "sub"), join(other, "lnk"));
    // As text: `<other>/lnk/../../repo/.git/worktrees/other` is the recorded `<repo>/.git/worktrees/other`.
    writeFileSync(join(other, ".git"), `gitdir: ${other}/lnk/../../repo/.git/worktrees/other\n`);

    expect(await failureCode(() => h.reviews.branches(project.id))).toBe("checkout_failed");
    expect(h.projects.list().find((p) => p.id === project.id)?.gitQuarantined).toBe(true);
    expect(existsSync(marker())).toBe(false);
    await runGit(other, ["status", "--porcelain"]).catch(() => undefined);
    expect(existsSync(marker()), "control").toBe(true);
  });

  it("worktree.useRelativePaths in the user's config does not stop isolated reviews", async () => {
    const fakeHome = join(h.dir, "home");
    mkdirSync(fakeHome);
    writeFileSync(join(fakeHome, ".gitconfig"), "[worktree]\n\tuseRelativePaths = true\n");
    process.env.HOME = fakeHome;
    const isolated = await h.reviews.create(h.request());
    await expect(h.reviews.repo(isolated.id)).resolves.toBeDefined();

    // A relative gitdir that leads to the review's `.git` is accepted; one that leads elsewhere is not.
    const adminDir = join(realpathSync(h.fx.repo), ".git", "worktrees", isolated.id);
    const rel = relative(adminDir, join(isolated.workdir, ".git"));
    writeFileSync(join(adminDir, "gitdir"), `${rel}\n`);
    await expect(h.reviews.repo(isolated.id)).resolves.toBeDefined();
    writeFileSync(
      join(adminDir, "gitdir"),
      `${relative(adminDir, join(h.dir, "elsewhere", ".git"))}\n`,
    );
    expect(await failureCode(() => h.reviews.repo(isolated.id))).toBe("checkout_failed");
  });

  it("an isolated review from before records were kept never ends up in an in-place baseline", async () => {
    const isolated = await h.reviews.create(h.request());
    h.db
      .prepare(
        "UPDATE reviews SET git_dir = NULL, git_common_dir = NULL, worktree_config = NULL WHERE id = ?",
      )
      .run(isolated.id);
    const inPlace = await h.reviews.create(h.request({ isolated: false }));
    await expect(h.reviews.repo(inPlace.id)).resolves.toBeDefined();
    const { note } = await h.reviews.close(inPlace.id);
    expect(note).not.toMatch(/Refusing to run git/);
    expect(h.projects.list().some((p) => p.gitQuarantined)).toBe(false);
  });

  it("a worktree the user locked is still removed, and nothing is paused", async () => {
    const isolated = await h.reviews.create(h.request());
    const inPlace = await h.reviews.create(h.request({ isolated: false }));
    git(h.fx.repo, "worktree", "lock", isolated.workdir);

    const closed = await h.reviews.close(isolated.id);
    expect(closed.note).toBeNull();
    expect(existsSync(isolated.workdir)).toBe(false);
    expect(existsSync(join(h.fx.repo, ".git", "worktrees", isolated.id))).toBe(false);
    const { note } = await h.reviews.close(inPlace.id);
    expect(note).not.toMatch(/Refusing to run git/);
    expect(h.projects.list().some((p) => p.gitQuarantined)).toBe(false);
  });
});
