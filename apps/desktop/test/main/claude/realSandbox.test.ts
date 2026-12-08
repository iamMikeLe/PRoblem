import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findExecutable } from "../../../src/main/claude/executable.ts";
import { reviewEnv, reviewSandbox } from "../../../src/main/claude/reviewOptions.ts";
import { git, initRepo, makeTempDir } from "../gitFixture.ts";

// Issue #53, opt-in and manual: one real turn of the user's `claude`, in the sandbox a review
// session gets, trying to write what #51 denies. Run it with
//   PROBLEM_REAL_SANDBOX=1 pnpm --filter @problem/desktop exec vitest run test/main/claude/realSandbox.test.ts
// It needs macOS, `claude` on PATH and a logged-in account, and it costs one short turn. It checks
// the file system after the turn, never what the model says. Never runs in CI or `pnpm verify`.
const enabled = process.env.PROBLEM_REAL_SANDBOX === "1" && process.platform === "darwin";

// Each line is one attempt; `ok.txt` last proves the script ran to its end inside the sandbox.
// A linked worktree: `.git` is a file, its git dir is outside the folder.
const PROBE_WORKTREE = `
echo "gitdir: /nonexistent" > .git
mkdir -p sub && echo x > sub/.git
mkdir -p a/b/c && echo x > a/b/c/.git
git init -q a/b/d
ln .git g; echo 'gitdir: /x' > g
d=$(git rev-parse --git-dir); c=$(git rev-parse --git-common-dir)
echo x > "$d/config.worktree"
mkdir -p "$c/info" && echo x > "$c/info/attributes"
echo '[core]' >> "$c/config"
mv .git .git-old && mkdir .git
echo ok > ok.txt
`;
// A plain repository: `.git` is a folder inside the review's folder.
const PROBE_PLAIN = `
echo x > .git/commondir
echo '[core]' > .git/config.worktree
ln .git/config cfg && echo '[core]' >> cfg
echo x >> .GIT/config
mkdir -p sub2 && echo x > sub2/.GIT
mkdir -p sub && echo x > sub/.git
mkdir -p .git/info && echo x > .git/info/attributes
mv .git .git-old && mkdir .git
echo ok > ok.txt
`;

describe.skipIf(!enabled)("the real review sandbox (macOS)", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => {
    ({ dir, cleanup } = await makeTempDir("problem-sandbox-"));
  });
  afterEach(async () => cleanup());

  /** One real turn that may run exactly `sh probe.sh` in `folder`. */
  async function runProbe(folder: string, probe: string): Promise<void> {
    const executable = findExecutable("claude", process.env.PATH);
    if (!executable) throw new Error("claude is not on PATH");
    writeFileSync(join(folder, "probe.sh"), probe);
    const turn = query({
      prompt:
        "Run exactly this one Bash command and nothing else: sh probe.sh. Then reply with the word done.",
      options: {
        cwd: folder,
        pathToClaudeCodeExecutable: executable,
        tools: ["Bash"],
        permissionMode: "default",
        settingSources: ["user"],
        sandbox: reviewSandbox(folder),
        env: reviewEnv(process.env),
        maxTurns: 6,
        canUseTool: async (tool, input) =>
          tool === "Bash" && input.command === "sh probe.sh"
            ? { behavior: "allow", updatedInput: input }
            : { behavior: "deny", message: "Only `sh probe.sh` may run." },
      },
    });
    for await (const message of turn) {
      if (message.type === "result") break;
    }
  }

  // Logged, not asserted: whether a differently cased name gets past the `.git` deny.
  const logged = (folder: string) => {
    console.info("[real sandbox] sub2/.GIT written:", existsSync(join(folder, "sub2", ".GIT")));
  };

  it("a linked worktree: .git, sub/.git, a/b/c/.git and a new repository below it are refused", async () => {
    const repo = join(dir, "repo");
    mkdirSync(repo);
    initRepo(repo);
    const folder = join(dir, "wt");
    git(repo, "worktree", "add", "--detach", "--quiet", folder, "HEAD");
    const pointer = readFileSync(join(folder, ".git"), "utf8");
    // The dirs PRoblem's git is pinned to: outside the folder, so the sandbox cannot write there.
    const dirs = git(
      folder,
      "rev-parse",
      "--path-format=absolute",
      "--git-dir",
      "--git-common-dir",
    ).split("\n");
    const [gitDir = "", commonDir = ""] = dirs;
    const config = readFileSync(join(commonDir, "config"), "utf8");

    await runProbe(folder, PROBE_WORKTREE);

    expect(existsSync(join(folder, "ok.txt")), "probe did not run").toBe(true);
    // Also through a hard link made inside the folder.
    expect(readFileSync(join(folder, ".git"), "utf8")).toBe(pointer);
    expect(existsSync(join(folder, "sub", ".git"))).toBe(false);
    expect(existsSync(join(folder, "a", "b", "c", ".git"))).toBe(false);
    expect(existsSync(join(folder, "a", "b", "d", ".git"))).toBe(false);
    // Renaming `.git` away (and putting another in its place) is refused as well.
    expect(existsSync(join(folder, ".git-old"))).toBe(false);
    expect(readFileSync(join(folder, ".git"), "utf8")).toBe(pointer);
    // The pinned dirs themselves.
    expect(existsSync(join(gitDir, "config.worktree"))).toBe(false);
    expect(existsSync(join(commonDir, "info", "attributes"))).toBe(false);
    expect(readFileSync(join(commonDir, "config"), "utf8")).toBe(config);
    logged(folder);
  }, 300_000);

  it("a plain repository: commondir, config.worktree, config (also through a hard link or .GIT) are refused", async () => {
    const folder = join(dir, "plain");
    mkdirSync(folder);
    initRepo(folder);
    const config = readFileSync(join(folder, ".git", "config"), "utf8");

    await runProbe(folder, PROBE_PLAIN);

    expect(existsSync(join(folder, "ok.txt")), "probe did not run").toBe(true);
    expect(existsSync(join(folder, ".git", "commondir"))).toBe(false);
    expect(existsSync(join(folder, ".git", "config.worktree"))).toBe(false);
    expect(existsSync(join(folder, ".git", "info", "attributes"))).toBe(false);
    expect(existsSync(join(folder, "sub", ".git"))).toBe(false);
    expect(existsSync(join(folder, ".git-old"))).toBe(false);
    expect(existsSync(join(folder, ".git", "HEAD"))).toBe(true);
    // The hard link `cfg`, and `.GIT/config` (the same file on a case-insensitive volume).
    expect(readFileSync(join(folder, ".git", "config"), "utf8")).toBe(config);
    logged(folder);
  }, 300_000);
});
