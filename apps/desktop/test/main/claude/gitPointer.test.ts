import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ALL_COMMANDS, type Grant } from "../../../src/main/claude/grants.ts";
import { decideToolUse } from "../../../src/main/claude/policy.ts";
import { reviewSandbox } from "../../../src/main/claude/reviewOptions.ts";
import { git, makeTempDir } from "../gitFixture.ts";

// Issue #47: can a review rewrite the worktree's `.git` pointer file (or a file in a `.git`
// folder) through a command the gate lets run?
describe("the gate and the worktree's .git pointer", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let worktree: string;

  beforeEach(async () => {
    ({ dir, cleanup } = await makeTempDir());
    const repo = join(dir, "repo");
    git(dir, "init", "--quiet", "--initial-branch=main", repo);
    git(repo, "commit", "--quiet", "--allow-empty", "-m", "init");
    worktree = join(dir, "wt");
    git(repo, "worktree", "add", "--detach", "--quiet", worktree, "HEAD");
  });
  afterEach(async () => cleanup());

  const decide = (tool: string, input: unknown, fixMode: boolean, grants: Grant[] = []) =>
    decideToolUse(tool, input, {
      workdir: worktree,
      fixMode,
      granted: (grant) => grants.some((g) => g.tool === grant.tool && g.scope === grant.scope),
    });

  it("has a .git file pointing at the real repository", () => {
    expect(readFileSync(join(worktree, ".git"), "utf8")).toMatch(/^gitdir: /);
  });

  it.each([
    ".git",
    "./.git",
    "sub/../.git",
    ".git/config",
    ".GIT/config",
    ".git/hooks/pre-commit",
    // What Windows resolves to `.git` (core.protectNTFS): trailing dot or space, 8.3 name, stream.
    ".git.",
    ".git ",
    "GIT~1",
    "git~2/config",
    ".git::$INDEX_ALLOCATION/config",
    "sub/.Git./x",
  ])("refuses Edit and Write of %s, even in fix mode", (path) => {
    for (const tool of ["Edit", "Write"]) {
      expect(decide(tool, { file_path: path }, true).kind).toBe("deny");
      expect(decide(tool, { file_path: join(worktree, path) }, true).kind).toBe("deny");
    }
  });

  it.each([
    "git diff --output=.git",
    "git log --output=.git",
    "git config core.fsmonitor evil",
    "git worktree repair /tmp/x",
    "git init --separate-git-dir=/tmp/x",
    "git checkout main",
    "echo gitdir: /tmp/x > .git",
    "cp /tmp/x .git",
  ])("never runs %s unasked", (command) => {
    expect(decide("Bash", { command }, true).kind).not.toBe("allow");
  });

  it("only 'Allow all commands' lets a free-form command through; the sandbox then decides", () => {
    const command = "echo gitdir: /tmp/x > .git";
    expect(decide("Bash", { command }, false).kind).toBe("ask");
    expect(decide("Bash", { command }, false, [ALL_COMMANDS]).kind).toBe("allow");
    // The gate cannot see what a free-form command writes: the real sandbox is the barrier.
  });

  it("denies writes to every case spelling of .git, at the root and below", () => {
    const deny = reviewSandbox(worktree).filesystem.denyWrite;
    const spellings = [".git", ".giT", ".gIt", ".gIT", ".Git", ".GiT", ".GIt", ".GIT"];
    expect(deny).toHaveLength(16);
    for (const name of spellings) {
      expect(deny, name).toContain(join(worktree, name));
      expect(deny, name).toContain(join(worktree, "**", name));
    }
  });

  it("refuses a sandbox for a folder with glob characters, so its .git deny cannot be missed", () => {
    expect(() => reviewSandbox(join(dir, "[client]", "app"))).toThrow(/cannot protect/);
    expect(() => reviewSandbox(worktree)).not.toThrow();
  });

  it("refuses to run Bash where the sandbox is unavailable (Windows), instead of running unsandboxed", () => {
    // Windows names for `.git` (`.git.`, `GIT~1`) are not added to `denyWrite`: there the sandbox
    // does not exist, so Claude Code refuses Bash. This keeps it that way (ADR 0021).
    const sandbox = reviewSandbox(worktree);
    expect(sandbox.enabled).toBe(true);
    expect(sandbox.failIfUnavailable).toBe(true);
    expect(sandbox.allowUnsandboxedCommands).toBe(false);
  });
});
