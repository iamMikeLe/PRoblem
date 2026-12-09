import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  linkSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertDirsMatchFolder,
  assertNoNestedGit,
  assertPlainProjectFolder,
  assertWorktreePointer,
  gitFilesListing,
  worktreeConfigFingerprint,
} from "../../../src/main/git/pointer.ts";
import { readGitDirs } from "../../../src/main/git/repo.ts";
import { git, initRepo, makeTempDir } from "../gitFixture.ts";

describe("git pointer checks", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let repo: string;
  let wt: string;
  /** The git dir git made for `wt`: what PRoblem records when the review starts. */
  let recorded: string;

  beforeEach(async () => {
    ({ dir, cleanup } = await makeTempDir());
    repo = join(dir, "repo");
    mkdirSync(repo);
    initRepo(repo);
    wt = join(dir, "wt");
    git(repo, "worktree", "add", "--detach", "--quiet", wt, "HEAD");
    recorded = realpathSync(join(repo, ".git", "worktrees", "wt"));
  });
  afterEach(async () => cleanup());

  it("accepts a normal repository and a worktree git made", async () => {
    assertPlainProjectFolder(repo);
    expect(() => assertWorktreePointer(wt, recorded)).not.toThrow();
    // A project folder that is itself a linked worktree is fine too.
    assertPlainProjectFolder(wt);
  });

  it("refuses a commondir or config.worktree in the project's .git", () => {
    writeFileSync(join(repo, ".git", "commondir"), "../elsewhere");
    expect(() => assertPlainProjectFolder(repo)).toThrow(/commondir/);
  });

  it("refuses a worktree whose .git file points inside its own folder or is not a pointer", () => {
    mkdirSync(join(wt, "fx"));
    writeFileSync(join(wt, ".git"), "gitdir: fx\n");
    expect(() => assertWorktreePointer(wt, recorded)).toThrow(
      expect.objectContaining({ code: "checkout_failed" }),
    );
    expect(() => assertPlainProjectFolder(wt)).toThrow(/inside/);
    writeFileSync(join(wt, ".git"), "garbage\n");
    expect(() => assertWorktreePointer(wt, recorded)).toThrow(
      expect.objectContaining({ code: "checkout_failed" }),
    );
  });

  it("accepts a config.worktree that was there at the start, refuses one that changed or appeared", () => {
    const start = worktreeConfigFingerprint(repo);
    expect(start).toBe("absent");
    writeFileSync(join(repo, ".git", "config.worktree"), "[core]\n");
    expect(() => assertPlainProjectFolder(repo, start)).toThrow(/config\.worktree changed/);
    const sparse = worktreeConfigFingerprint(repo);
    expect(() => assertPlainProjectFolder(repo, sparse)).not.toThrow();
    writeFileSync(join(repo, ".git", "config.worktree"), "[core]\n\tfsmonitor = x\n");
    expect(() => assertPlainProjectFolder(repo, sparse)).toThrow(/changed/);
    // No record (after a restart): accepted.
    expect(() => assertPlainProjectFolder(repo)).not.toThrow();
  });

  it("refuses a folder without .git, where git would search the parent folders", () => {
    rmSync(join(wt, ".git"));
    expect(() => assertWorktreePointer(wt, recorded)).toThrow(
      expect.objectContaining({ code: "checkout_failed" }),
    );
    const bare = join(dir, "plain");
    mkdirSync(bare);
    expect(() => assertPlainProjectFolder(bare)).toThrow(/no \.git/);
  });

  it("accepts only this worktree's own git dir, not another one under worktrees/", () => {
    const other = join(dir, "wt2");
    git(repo, "worktree", "add", "--detach", "--quiet", other, "HEAD");
    writeFileSync(join(wt, ".git"), readFileSync(join(other, ".git")));
    expect(() => assertWorktreePointer(wt, recorded)).toThrow(
      expect.objectContaining({ code: "checkout_failed" }),
    );
  });

  it("refuses a .git file with another hard link", () => {
    linkSync(join(wt, ".git"), join(dir, "alias"));
    expect(() => assertWorktreePointer(wt, recorded)).toThrow(
      expect.objectContaining({ code: "checkout_failed" }),
    );
  });

  it("accepts a project folder only while its .git leads to the recorded git dir", () => {
    expect(() =>
      assertPlainProjectFolder(repo, undefined, realpathSync(join(repo, ".git"))),
    ).not.toThrow();
    expect(() => assertPlainProjectFolder(repo, undefined, recorded)).toThrow(/trusted with/);
    // A linked worktree used as the project: its .git file must keep pointing at its own dir.
    expect(() => assertPlainProjectFolder(wt, undefined, recorded)).not.toThrow();
    mkdirSync(join(dir, "elsewhere"));
    writeFileSync(join(wt, ".git"), `gitdir: ${join(dir, "elsewhere")}\n`);
    expect(() => assertPlainProjectFolder(wt, undefined, recorded)).toThrow(/trusted with/);
  });

  it.each([
    "sub/.git.",
    "sub/.git ",
    "sub/.Git./x",
    "sub/git~1",
    "a/GIT~2",
    "sub/.git::$INDEX_ALLOCATION",
  ])("finds a nested .git by its Windows name: %s", async (path) => {
    const full = join(wt, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, "x");
    await expect(assertNoNestedGit(wt)).rejects.toThrow(/created/);
  });

  it("finds a nested .git in any case, but not at the top level or in node_modules", async () => {
    await expect(assertNoNestedGit(wt)).resolves.toBeUndefined();
    mkdirSync(join(wt, "node_modules", "p"), { recursive: true });
    writeFileSync(join(wt, "node_modules", "p", ".git"), "x");
    await expect(assertNoNestedGit(wt)).resolves.toBeUndefined();
    mkdirSync(join(wt, "a", "b"), { recursive: true });
    writeFileSync(join(wt, "a", "b", ".Git"), "x");
    await expect(assertNoNestedGit(wt)).rejects.toThrow(/created/);
  });

  it("fails closed: too many entries, or a folder that cannot be read", async () => {
    for (const name of ["one", "two", "three"]) mkdirSync(join(wt, name));
    await expect(assertNoNestedGit(wt, 2)).rejects.toThrow(/too many entries/);
    const locked = join(wt, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o000);
    try {
      await expect(assertNoNestedGit(wt)).rejects.toThrow(/cannot be read/);
    } finally {
      chmodSync(locked, 0o755);
    }
  });

  it("refuses a .git that is a symbolic link, instead of failing with EISDIR", () => {
    const linked = join(dir, "linked");
    mkdirSync(linked);
    symlinkSync(join(repo, ".git"), join(linked, ".git"));
    expect(() => assertPlainProjectFolder(linked)).toThrow(/symbolic link/);
  });

  it("refuses a top-level folder that Windows reads as .git, and a .git below it", async () => {
    for (const name of ["GIT~1", ".git.", ".git "]) {
      const alias = join(dir, `top-${name.length}`);
      mkdirSync(join(alias, name), { recursive: true });
      mkdirSync(join(alias, name, "x"), { recursive: true });
      writeFileSync(join(alias, name, "x", ".git"), "x");
      await expect(assertNoNestedGit(alias)).rejects.toThrow(/created/);
    }
    // Its own .git (any case) at the top level is still expected.
    mkdirSync(join(dir, "own"));
    writeFileSync(join(dir, "own", ".GIT"), "gitdir: x\n");
    await expect(assertNoNestedGit(join(dir, "own"))).resolves.toBeUndefined();
  });

  it("compares a project whose .git file points elsewhere with the recorded git dir", () => {
    const other = join(dir, "wt2");
    git(repo, "worktree", "add", "--detach", "--quiet", other, "HEAD");
    const theirs = realpathSync(join(repo, ".git", "worktrees", "wt2"));
    writeFileSync(join(wt, ".git"), `gitdir: ${theirs}\n`);
    expect(() => assertPlainProjectFolder(wt, undefined, recorded)).toThrow(/trusted with/);
    const copy = join(dir, "copy");
    cpSync(recorded, copy, { recursive: true });
    writeFileSync(join(wt, ".git"), `gitdir: ${copy}\n`);
    expect(() => assertPlainProjectFolder(wt, undefined, recorded)).toThrow(/trusted with/);
  });

  it("accepts a .git file with a relative path, and a submodule's or separate git dir", () => {
    writeFileSync(join(wt, ".git"), `gitdir: ${relative(wt, recorded)}\n`);
    expect(() => assertPlainProjectFolder(wt, undefined, recorded)).not.toThrow();
    expect(() => assertPlainProjectFolder(wt)).not.toThrow();
    // A separate git dir (as `git init --separate-git-dir` and submodules have): no registration.
    const separate = join(dir, "separate-git");
    git(dir, "init", "--quiet", "--separate-git-dir", separate, join(dir, "sep"));
    expect(() =>
      assertPlainProjectFolder(join(dir, "sep"), undefined, realpathSync(separate)),
    ).not.toThrow();
  });

  it("finds a .git file's commondir, which git must report too", async () => {
    const dirs = await readGitDirs(wt);
    expect(() => assertDirsMatchFolder(wt, dirs)).not.toThrow();
    expect(() => assertDirsMatchFolder(wt, { ...dirs, commonDir: recorded })).toThrow(
      /another repository/,
    );
    const plain = await readGitDirs(repo);
    expect(() => assertDirsMatchFolder(repo, plain)).not.toThrow();
  });

  describe("a commondir is read as git reads it", () => {
    const commondir = () => join(recorded, "commondir");

    it("keeps trailing spaces: a folder named `.git ` is not `.git`", async () => {
      const dirs = await readGitDirs(wt);
      // A real folder next to `.git`, whose name differs only by a trailing space.
      cpSync(join(repo, ".git"), join(repo, ".git "), { recursive: true });
      writeFileSync(commondir(), `${join(realpathSync(repo), ".git ")}\n`);
      expect(() => assertDirsMatchFolder(wt, dirs)).toThrow(/another repository/);
    });

    it("strips only the line ending: CRLF is accepted", async () => {
      const dirs = await readGitDirs(wt);
      writeFileSync(commondir(), "../..\r\n");
      expect(() => assertDirsMatchFolder(wt, dirs)).not.toThrow();
    });

    it("follows a link before `..`, as git does", async () => {
      const dirs = await readGitDirs(wt);
      const fake = join(repo, "fake");
      mkdirSync(join(fake, "sub"), { recursive: true });
      cpSync(join(repo, ".git"), join(fake, ".git"), { recursive: true });
      symlinkSync(join(fake, "sub"), join(repo, "lnk"));
      // `<repo>/lnk/../.git` is `<repo>/fake/.git` to git, and `<repo>/.git` if `..` is folded.
      writeFileSync(commondir(), `${realpathSync(repo)}/lnk/../.git\n`);
      expect(() => assertDirsMatchFolder(wt, dirs)).toThrow(/another repository/);
    });
  });

  it("follows a project folder given with a link before `..` to where git goes", () => {
    const fake = join(dir, "fake");
    mkdirSync(join(fake, "sub"), { recursive: true });
    mkdirSync(join(fake, "repo"));
    initRepo(join(fake, "repo"));
    symlinkSync(join(fake, "sub"), join(dir, "lnk"));
    const expected = join(realpathSync(repo), ".git");
    // Read as text this is `<dir>/repo`, the recorded project; git ends up in `fake/repo`.
    expect(() => assertPlainProjectFolder(`${dir}/lnk/../repo`, undefined, expected)).toThrow(
      /not the one it was trusted with/,
    );
    expect(() => assertPlainProjectFolder(repo, undefined, expected)).not.toThrow();
  });

  describe("files a review could replace with a FIFO (reading one would block)", () => {
    const fifo = (path: string) => execFileSync("mkfifo", [path]);

    it("a FIFO as config.worktree, config, info/attributes or the .git file is refused", () => {
      fifo(join(repo, ".git", "config.worktree"));
      expect(() => assertPlainProjectFolder(repo)).toThrow(/not a regular file/);
      rmSync(join(repo, ".git", "config.worktree"));
      mkdirSync(join(repo, ".git", "info"), { recursive: true });
      fifo(join(repo, ".git", "info", "attributes"));
      expect(() => gitFilesListing(join(repo, ".git"))).toThrow(/not a regular file/);
      rmSync(join(repo, ".git", "info", "attributes"));
      rmSync(join(repo, ".git", "config"));
      fifo(join(repo, ".git", "config"));
      expect(() => gitFilesListing(join(repo, ".git"))).toThrow(/not a regular file/);
      rmSync(join(wt, ".git"));
      fifo(join(wt, ".git"));
      expect(() => assertPlainProjectFolder(wt)).toThrow(/not a regular file/);
      expect(() => assertWorktreePointer(wt, recorded)).toThrow(/not a file/);
    });
  });
});
