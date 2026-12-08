import {
  chmodSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertNoNestedGit,
  assertPlainProjectFolder,
  assertWorktreePointer,
  worktreeConfigFingerprint,
} from "../../../src/main/git/pointer.ts";
import { git, initRepo, makeTempDir } from "../gitFixture.ts";

describe("git pointer checks", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let repo: string;
  let wt: string;

  beforeEach(async () => {
    ({ dir, cleanup } = await makeTempDir());
    repo = join(dir, "repo");
    mkdirSync(repo);
    initRepo(repo);
    wt = join(dir, "wt");
    git(repo, "worktree", "add", "--detach", "--quiet", wt, "HEAD");
  });
  afterEach(async () => cleanup());

  it("accepts a normal repository and a worktree git made", async () => {
    assertPlainProjectFolder(repo);
    await expect(assertWorktreePointer(repo, wt)).resolves.toBeUndefined();
    // A project folder that is itself a linked worktree is fine too.
    assertPlainProjectFolder(wt);
  });

  it("refuses a commondir or config.worktree in the project's .git", () => {
    writeFileSync(join(repo, ".git", "commondir"), "../elsewhere");
    expect(() => assertPlainProjectFolder(repo)).toThrow(/commondir/);
  });

  it("refuses a worktree whose .git file points inside its own folder or is not a pointer", async () => {
    mkdirSync(join(wt, "fx"));
    writeFileSync(join(wt, ".git"), "gitdir: fx\n");
    await expect(assertWorktreePointer(repo, wt)).rejects.toMatchObject({
      code: "checkout_failed",
    });
    expect(() => assertPlainProjectFolder(wt)).toThrow(/inside/);
    writeFileSync(join(wt, ".git"), "garbage\n");
    await expect(assertWorktreePointer(repo, wt)).rejects.toMatchObject({
      code: "checkout_failed",
    });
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

  it("refuses a folder without .git, where git would search the parent folders", async () => {
    rmSync(join(wt, ".git"));
    await expect(assertWorktreePointer(repo, wt)).rejects.toMatchObject({
      code: "checkout_failed",
    });
    const bare = join(dir, "plain");
    mkdirSync(bare);
    expect(() => assertPlainProjectFolder(bare)).toThrow(/no \.git/);
  });

  it("accepts only this worktree's own git dir, not another one under worktrees/", async () => {
    const other = join(dir, "wt2");
    git(repo, "worktree", "add", "--detach", "--quiet", other, "HEAD");
    writeFileSync(join(wt, ".git"), readFileSync(join(other, ".git")));
    await expect(assertWorktreePointer(repo, wt)).rejects.toMatchObject({
      code: "checkout_failed",
    });
  });

  it("refuses a .git file with another hard link", async () => {
    linkSync(join(wt, ".git"), join(dir, "alias"));
    await expect(assertWorktreePointer(repo, wt)).rejects.toMatchObject({
      code: "checkout_failed",
    });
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
});
