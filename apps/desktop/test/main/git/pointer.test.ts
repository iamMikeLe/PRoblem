import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertPlainProjectFolder, assertWorktreePointer } from "../../../src/main/git/pointer.ts";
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
});
