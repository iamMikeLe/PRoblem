#!/usr/bin/env node
// PreToolUse hook (Bash): before `git commit`, `gh pr create` or `gh pr ready`, block if a changed
// code file is over the line limit and its first line has no "large-file: <reason>" comment.
// Test files are exempt. Checks staged files and files changed against the base branch.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const LIMIT = Number(process.env.FILE_LINE_LIMIT ?? 300);
const BASE = process.env.FILE_SIZE_BASE ?? "develop";
// Which files count as code: FILE_SIZE_EXTENSIONS="ts,tsx,css" overrides this broad default.
const EXTENSIONS = (
  process.env.FILE_SIZE_EXTENSIONS ??
  "ts,tsx,js,jsx,mjs,cjs,vue,svelte,css,scss,py,go,rb,java,kt,kts,scala,cs,fs,php,rs,swift,c,h,cpp,hpp,ex,exs,dart"
)
  .split(",")
  .map((extension) => extension.trim().replace(/^\./, ""))
  .filter(Boolean);
const CODE = new RegExp(`\\.(${EXTENSIONS.join("|")})$`);
// Test files are exempt from the limit. FILE_SIZE_TEST_PATTERN (a regular expression on the repo-relative
// path) overrides this default; set it to an empty string to count test files again.
const TEST_PATTERN =
  process.env.FILE_SIZE_TEST_PATTERN ??
  String.raw`(^|/)(tests?|__tests__|specs?|e2e)/|\.(test|spec)\.[^/]+$|_test\.[^/]+$|(^|/)test_[^/]+\.py$|Tests?\.(java|kt|kts|scala|cs|swift)$`;
const TEST = TEST_PATTERN ? new RegExp(TEST_PATTERN) : null;

let raw = "";
for await (const chunk of process.stdin) raw += chunk;
const input = JSON.parse(raw);
const command = input.tool_input?.command ?? "";
if (!/\bgit\s+commit\b|\bgh\s+pr\s+(create|ready)\b/.test(command)) process.exit(0);

const cwd = input.cwd ?? process.cwd();
const git = (...args) => {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
};

const root = git("rev-parse", "--show-toplevel").trim() || cwd;
const ref = git("rev-parse", "--verify", "--quiet", `origin/${BASE}`) ? `origin/${BASE}` : BASE;
const files = new Set(
  [
    git("diff", "--cached", "--name-only", "--diff-filter=AM"),
    git("diff", "--name-only", "--diff-filter=AM", `${ref}...HEAD`),
  ]
    .join("\n")
    .split("\n")
    .filter((file) => CODE.test(file) && !TEST?.test(file)),
);

const tooLong = [];
for (const file of files) {
  const path = join(root, file);
  if (!existsSync(path)) continue;
  const lines = readFileSync(path, "utf8").split("\n");
  const count = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  if (count > LIMIT && !/large-file:\s*\S/.test(lines[0] ?? ""))
    tooLong.push(`${file} (${count} lines)`);
}

if (tooLong.length > 0) {
  console.error(
    `Files over ${LIMIT} lines:\n  ${tooLong.join("\n  ")}\n` +
      'Split them by responsibility, or add a first-line comment "large-file: <reason>" and repeat the reason in the PR.',
  );
  process.exit(2);
}
