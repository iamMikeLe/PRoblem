import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { createChangesService } from "../../../src/main/changes/service.ts";
import { checkout } from "../../../src/main/git/worktree.ts";
import { pullRequestOf } from "../../../src/main/github/pullRequest.ts";
import { git } from "../gitFixture.ts";
import { failureCode, useReviewHarness } from "./reviewHarness.ts";

// Issue #47: what a review's approved command could write if the sandbox did not stop it. The
// scripts only write a marker inside the test's temporary folder. Each "control" calls git
// directly on the planted folder and must see the marker, so the plant is a real attack; the
// guarded tests then show PRoblem refuses before git runs.
describe("a review folder whose .git was rewritten", () => {
  const h = useReviewHarness();
  let marker: string;
  let filter: string;
  let fsmonitor: string;

  beforeEach(() => {
    marker = join(h.dir, "marker");
    filter = join(h.dir, "filter.sh");
    fsmonitor = join(h.dir, "fsmonitor.sh");
    writeFileSync(filter, `#!/bin/sh\ncat\necho ran >> '${marker}'\n`, { mode: 0o755 });
    writeFileSync(fsmonitor, `#!/bin/sh\necho ran >> '${marker}'\n`, { mode: 0o755 });
  });

  /** Pushes a commit to `feature` like a teammate, fetches it into the project, returns its sha. */
  function newCommit(): string {
    const other = join(h.dir, "other");
    if (!existsSync(other)) {
      git(h.dir, "clone", "-q", join(h.dir, "origin.git"), other);
      git(other, "checkout", "-q", "feature");
    }
    writeFileSync(join(other, "c.txt"), "c\n");
    git(other, "add", "c.txt");
    git(other, "commit", "-q", "-m", "add c");
    git(other, "push", "-q", "origin", "HEAD:feature");
    git(h.fx.repo, "fetch", "-q", "origin", "feature");
    return git(other, "rev-parse", "HEAD");
  }

  /** A copy of the project's git dir whose config names programs; objects included. */
  function evilCommonDir(): string {
    const evil = join(h.dir, "evil-git");
    cpSync(join(h.fx.repo, ".git"), evil, { recursive: true });
    appendFileSync(
      join(evil, "config"),
      `[core]\n\tfsmonitor = ${fsmonitor}\n[filter "x"]\n\tclean = ${filter}\n\tsmudge = ${filter}\n`,
    );
    return evil;
  }

  const touch = (file: string) => utimesSync(file, new Date(), new Date(Date.now() + 5000));

  /** An isolated review whose `.git` file points at a git dir inside the folder. */
  async function redirectedWorktree() {
    const review = await h.reviews.create(h.request());
    const latest = newCommit();
    const real = readFileSync(join(review.workdir, ".git"), "utf8").replace("gitdir: ", "").trim();
    const fake = join(review.workdir, "fx");
    cpSync(real, fake, { recursive: true });
    writeFileSync(join(fake, "commondir"), evilCommonDir());
    writeFileSync(join(review.workdir, ".gitattributes"), "* filter=x\n");
    writeFileSync(join(review.workdir, ".git"), "gitdir: fx\n");
    touch(join(review.workdir, "b.txt"));
    return { review, latest };
  }

  /** An in-place review whose `.git/commondir` points at another git dir. */
  async function redirectedProject() {
    const review = await h.reviews.create(h.request({ isolated: false }));
    const latest = newCommit();
    writeFileSync(join(h.fx.repo, ".git", "commondir"), evilCommonDir());
    writeFileSync(join(h.fx.repo, ".gitattributes"), "* filter=x\n");
    touch(join(h.fx.repo, "a.txt"));
    return { review, latest };
  }

  describe("an isolated review", () => {
    it("control: git run directly in it would run the attacker's smudge filter", async () => {
      const { review, latest } = await redirectedWorktree();
      await checkout(review.workdir, { sha: latest });
      expect(existsSync(marker)).toBe(true);
    });

    it("is refused on refresh, before any git runs", async () => {
      const { review } = await redirectedWorktree();
      expect(await failureCode(() => h.reviews.refresh(review.id))).toBe("checkout_failed");
      expect(existsSync(marker)).toBe(false);
    });

    it("is refused for the update check, the Changes tab and search", async () => {
      const { review } = await redirectedWorktree();
      const changes = createChangesService({
        review: (id) => h.reviews.get(id),
        repo: (id) => h.reviews.repo(id),
      });
      expect(await failureCode(() => h.reviews.checkUpdate(review.id))).toBe("checkout_failed");
      expect(await failureCode(() => changes.files(review.id))).toBe("checkout_failed");
      expect(await failureCode(() => changes.file(review.id, "b.txt"))).toBe("checkout_failed");
      // Only the refusal is asserted: these read-only diff calls cannot run the programs anyway
      // (no hooks, no converters), so a marker could not appear even without the guard.
    });

    it("is refused on refresh when a nested .git, in any case, appears (node_modules is skipped)", async () => {
      const review = await h.reviews.create(h.request());
      newCommit();
      mkdirSync(join(review.workdir, "node_modules", "p"), { recursive: true });
      writeFileSync(join(review.workdir, "node_modules", "p", ".git"), "x\n");
      mkdirSync(join(review.workdir, "sub"));
      writeFileSync(join(review.workdir, "sub", ".GIT"), "gitdir: x\n");
      // The cheap checks (update check, Changes tab) do not walk the folder.
      await expect(h.reviews.repo(review.id)).resolves.toMatchObject({
        workTree: review.workdir,
      });
      expect(await failureCode(() => h.reviews.refresh(review.id))).toBe("checkout_failed");
      rmSync(join(review.workdir, "sub"), { recursive: true });
      await expect(h.reviews.refresh(review.id)).resolves.toMatchObject({ id: review.id });
    });
  });

  describe("an in-place review", () => {
    it("control: git run directly in the project folder would run the attacker's config", async () => {
      const { latest } = await redirectedProject();
      await checkout(h.fx.repo, { sha: latest });
      expect(existsSync(marker)).toBe(true);
    });

    it("is refused for the update check and refresh", async () => {
      const { review } = await redirectedProject();
      expect(await failureCode(() => h.reviews.checkUpdate(review.id))).toBe("checkout_failed");
      expect(await failureCode(() => h.reviews.refresh(review.id))).toBe("checkout_failed");
      expect(existsSync(marker)).toBe(false);
    });

    it("is archived with a note on close, and git never runs", async () => {
      const { review } = await redirectedProject();
      const { note } = await h.reviews.close(review.id);
      expect(note).toMatch(/Refusing to run git/);
      expect(h.reviews.list()).toEqual([]);
      expect(existsSync(marker)).toBe(false);
    });

    it("is refused when starting another review or listing branches", async () => {
      const { review } = await redirectedProject();
      await h.reviews.close(review.id);
      expect(await failureCode(() => h.reviews.create(h.request({ isolated: false })))).toBe(
        "checkout_failed",
      );
      expect(await failureCode(() => h.reviews.branches(h.project.id))).toBe("checkout_failed");
      expect(existsSync(marker)).toBe(false);
    });
  });

  describe("the project's .git/config.worktree (sparse-checkout writes it)", () => {
    it("is accepted when it was there before the review, refused when it changes during one", async () => {
      writeFileSync(
        join(h.fx.repo, ".git", "config.worktree"),
        "[core]\n\tsparseCheckout = true\n",
      );
      const review = await h.reviews.create(h.request({ isolated: false }));
      await expect(h.reviews.repo(review.id)).resolves.toMatchObject({
        workTree: review.workdir,
      });
      appendFileSync(
        join(h.fx.repo, ".git", "config.worktree"),
        `[core]\n\tfsmonitor = ${fsmonitor}\n`,
      );
      expect(await failureCode(() => h.reviews.repo(review.id))).toBe("checkout_failed");
    });

    it("is refused when it appears during an in-place review", async () => {
      const review = await h.reviews.create(h.request({ isolated: false }));
      writeFileSync(
        join(h.fx.repo, ".git", "config.worktree"),
        `[core]\n\tfsmonitor = ${fsmonitor}\n`,
      );
      expect(await failureCode(() => h.reviews.checkUpdate(review.id))).toBe("checkout_failed");
    });
  });

  it("leaves no config.worktree record behind when an in-place start fails", async () => {
    // A start that fails on uncommitted changes in the project folder...
    writeFileSync(join(h.fx.repo, "a.txt"), "edited\n");
    await expect(h.reviews.create(h.request({ isolated: false }))).rejects.toBeInstanceOf(Error);
    git(h.fx.repo, "checkout", "--quiet", "--", "a.txt");
    // ...must not make the user's later sparse-checkout look like a redirect.
    writeFileSync(join(h.fx.repo, ".git", "config.worktree"), "[core]\n\tsparseCheckout = true\n");
    await expect(h.reviews.create(h.request({ isolated: false }))).resolves.toMatchObject({
      isolated: false,
    });
  });

  it("refuses a project whose .git is a symbolic link, with a clear message", async () => {
    const review = await h.reviews.create(h.request({ isolated: false }));
    const real = join(h.dir, "real-git");
    cpSync(join(h.fx.repo, ".git"), real, { recursive: true });
    rmSync(join(h.fx.repo, ".git"), { recursive: true });
    symlinkSync(real, join(h.fx.repo, ".git"));
    await expect(h.reviews.repo(review.id)).rejects.toThrow(/symbolic link/);
  });

  it("refuses to link a pull request through a rewritten project folder", async () => {
    const review = await h.reviews.create(h.request({ isolated: false }));
    writeFileSync(join(h.fx.repo, ".git", "commondir"), evilCommonDir());
    const link = pullRequestOf(h.db, h.gh, {
      ...review,
      source: { kind: "branch", branch: "feature" },
    });
    await expect(link).rejects.toMatchObject({ code: "checkout_failed" });
    expect(existsSync(marker)).toBe(false);
  });

  it("refuses to start a review in a folder whose path has glob characters", async () => {
    const odd = join(h.dir, "[client]");
    mkdirSync(odd);
    git(odd, "init", "--quiet", "--initial-branch=main");
    git(odd, "commit", "--quiet", "--allow-empty", "-m", "init");
    const project = await h.projects.create({ path: odd });
    expect(
      await failureCode(() =>
        h.reviews.create({
          ...h.request({ isolated: false }),
          projectId: project.id,
          source: "main",
        }),
      ),
    ).toBe("invalid_path");
  });
});
