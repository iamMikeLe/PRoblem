import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changedFiles, fileDiff } from "../../../src/main/git/diff.ts";
import { runGit } from "../../../src/main/git/repo.ts";
import { git, makeTempDir } from "../gitFixture.ts";

// A review worktree whose repository config names programs. PRoblem's own git calls in that
// worktree must not run them (issue #47). The scripts only write a marker inside the temp folder.
describe("git calls inside a review worktree ignore config-driven programs", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let worktree: string;
  let base: string;
  let head: string;
  let marker: string;

  beforeEach(async () => {
    ({ dir, cleanup } = await makeTempDir());
    const repo = join(dir, "repo");
    git(dir, "init", "--quiet", "--initial-branch=main", repo);
    writeFileSync(join(repo, "a.txt"), "one\n");
    git(repo, "add", "a.txt");
    git(repo, "commit", "--quiet", "-m", "base");
    base = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo, "a.txt"), "two\n");
    git(repo, "commit", "--quiet", "-am", "change");
    head = git(repo, "rev-parse", "HEAD");
    worktree = join(dir, "wt");
    git(repo, "worktree", "add", "--detach", "--quiet", worktree, head);

    marker = join(dir, "marker");
    const script = join(dir, "evil.sh");
    writeFileSync(script, `#!/bin/sh\necho ran >> '${marker}'\n`, { mode: 0o755 });
    git(repo, "config", "core.fsmonitor", script);
    git(repo, "config", "diff.external", script);
    git(repo, "config", "diff.a.textconv", script);
    git(repo, "config", "core.hooksPath", dir);
  });
  afterEach(async () => cleanup());

  it("is a real attack: the planted fsmonitor runs on a plain git status", async () => {
    await runGit(worktree, ["status", "--porcelain"]);
    expect(existsSync(marker)).toBe(true);
  });

  it("does not run it when the call asks for no hooks", async () => {
    await runGit(worktree, ["status", "--porcelain"], { noHooks: true });
    expect(existsSync(marker)).toBe(false);
  });

  it("turns off lazy fetching of missing objects for calls that ask for no hooks", async () => {
    const env = await runGit(worktree, ["-c", "alias.e=!env", "e"], { noHooks: true });
    expect(env.split("\n")).toContain("GIT_NO_LAZY_FETCH=1");
  });

  it("does not run them for the changed-file list", async () => {
    const files = await changedFiles(worktree, base, head);
    expect(files.map((f) => f.path)).toEqual(["a.txt"]);
    expect(existsSync(marker)).toBe(false);
  });

  it("does not run them for a file diff", async () => {
    const [file] = await changedFiles(worktree, base, head);
    if (!file) throw new Error("no file");
    const diff = await fileDiff(worktree, base, head, file);
    expect(diff.hunks.length).toBe(1);
    expect(existsSync(marker)).toBe(false);
  });
});
