import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertNoNestedGit,
  assertPlainProjectFolder,
  assertWorktreePointer,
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

  it("refuses a config.worktree in the project's .git", () => {
    writeFileSync(join(repo, ".git", "config.worktree"), "[core]\n");
    expect(() => assertPlainProjectFolder(repo)).toThrow(/config\.worktree/);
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

  it("finds a nested .git in any case, but not at the top level or in node_modules", () => {
    expect(() => assertNoNestedGit(wt)).not.toThrow();
    mkdirSync(join(wt, "node_modules", "p"), { recursive: true });
    writeFileSync(join(wt, "node_modules", "p", ".git"), "x");
    expect(() => assertNoNestedGit(wt)).not.toThrow();
    mkdirSync(join(wt, "a", "b"), { recursive: true });
    writeFileSync(join(wt, "a", "b", ".Git"), "x");
    expect(() => assertNoNestedGit(wt)).toThrow(/created/);
  });
});
