/**
 * What each allowed git subcommand may be given. This is an allowlist on purpose: git accepts
 * abbreviated long options (`--open=sh` means `--open-files-in-pager=sh`) and switches modes on
 * its own (`git diff /dev/null /etc/passwd` reads files outside the repository), so refusing
 * known-bad options can never be complete.
 */
interface GitSpec {
  /** Options without a value: `--stat`, or single letters that may be bundled (`-pw`). */
  flags: readonly string[];
  /** Options with a value: `--unified=3` / `--unified 3`, `-U3` / `-U 3`. */
  values: readonly string[];
  /** Added to every call, so the user's own converters never run on PR files. */
  forced: readonly string[];
  /** Accept `-20` (log count). */
  count?: boolean;
}

const NO_CONVERTERS = ["--no-ext-diff", "--no-textconv"] as const;

const DIFF_FLAGS = [
  "--stat",
  "--numstat",
  "--shortstat",
  "--name-only",
  "--name-status",
  "--summary",
  "--patch",
  "-p",
  "--no-patch",
  "-s",
  "--raw",
  "--word-diff",
  "--color-words",
  "--no-color",
  "--minimal",
  "--patience",
  "--histogram",
  "--ignore-all-space",
  "-w",
  "--ignore-space-change",
  "-b",
  "--ignore-blank-lines",
  "--function-context",
  "-W",
  "--find-renames",
  "-M",
  "--find-copies",
  "--no-renames",
  "--full-index",
  "--check",
  "--dirstat",
  "--merge-base",
  "--cached",
  "--staged",
  "-R",
  "--text",
  "-a",
  "--abbrev",
] as const;
const DIFF_VALUES = ["--unified", "-U", "--diff-filter", "--inter-hunk-context"] as const;

const LOG_FLAGS = [
  ...DIFF_FLAGS,
  "--oneline",
  "--graph",
  "--decorate",
  "--no-decorate",
  "--no-merges",
  "--merges",
  "--first-parent",
  "--reverse",
  "--follow",
  "--all",
  "--date-order",
  "--topo-order",
  "--left-right",
  "--cherry-pick",
  "--boundary",
  "--parents",
  "--full-diff",
  "-i",
  "--regexp-ignore-case",
  "--all-match",
] as const;
const LOG_VALUES = [
  ...DIFF_VALUES,
  "-n",
  "--max-count",
  "--skip",
  "--author",
  "--committer",
  "--since",
  "--after",
  "--until",
  "--before",
  "--grep",
  "--pretty",
  "--format",
  "--date",
  "-S",
  "-G",
] as const;

const SPECS: Record<string, GitSpec> = {
  diff: { flags: DIFF_FLAGS, values: DIFF_VALUES, forced: NO_CONVERTERS },
  log: { flags: LOG_FLAGS, values: LOG_VALUES, forced: NO_CONVERTERS, count: true },
  show: { flags: LOG_FLAGS, values: LOG_VALUES, forced: NO_CONVERTERS },
  blame: {
    flags: [
      "-w",
      "-M",
      "-C",
      "-e",
      "-s",
      "-l",
      "-t",
      "-f",
      "-n",
      "--porcelain",
      "--line-porcelain",
      "--show-email",
      "--root",
    ],
    values: ["-L"],
    forced: ["--no-textconv"],
  },
  status: {
    flags: ["--short", "-s", "--porcelain", "--branch", "-b", "--long"],
    values: ["--untracked-files", "-u"],
    forced: [],
  },
  "ls-files": {
    flags: [
      "--cached",
      "-c",
      "--modified",
      "-m",
      "--others",
      "-o",
      "--deleted",
      "-d",
      "--stage",
      "-s",
      "--unmerged",
      "--exclude-standard",
      "--full-name",
      "--directory",
    ],
    values: [],
    forced: [],
  },
  "ls-tree": {
    flags: [
      "-r",
      "-t",
      "-d",
      "-l",
      "--long",
      "--name-only",
      "--name-status",
      "--full-name",
      "--full-tree",
      "--abbrev",
    ],
    values: [],
    forced: [],
  },
  "rev-parse": {
    flags: [
      "--short",
      "--verify",
      "--abbrev-ref",
      "--show-toplevel",
      "--show-prefix",
      "--is-inside-work-tree",
      "--symbolic-full-name",
      "-q",
      "--quiet",
    ],
    values: ["--short"],
    forced: [],
  },
  "merge-base": {
    flags: ["--all", "--is-ancestor", "--octopus", "--independent", "--fork-point"],
    values: [],
    forced: [],
  },
  grep: {
    flags: [
      "-n",
      "--line-number",
      "-i",
      "--ignore-case",
      "-w",
      "--word-regexp",
      "-l",
      "--files-with-matches",
      "-L",
      "--files-without-match",
      "-c",
      "--count",
      "-E",
      "--extended-regexp",
      "-F",
      "--fixed-strings",
      "-G",
      "--basic-regexp",
      "-P",
      "--perl-regexp",
      "-I",
      "-h",
      "-H",
      "--cached",
      "--full-name",
      "-v",
      "--invert-match",
      "--break",
      "--heading",
      "-p",
      "--show-function",
      "-W",
      "--function-context",
      "-o",
      "--only-matching",
      "-q",
      "--column",
      "--all-match",
      "--and",
      "--or",
      "--not",
    ],
    values: [
      "-e",
      "-A",
      "-B",
      "-C",
      "--context",
      "--after-context",
      "--before-context",
      "--max-depth",
      "-m",
      "--max-count",
    ],
    forced: ["--no-textconv"],
  },
  "cat-file": { flags: ["-t", "-s", "-p", "-e"], values: [], forced: [] },
  shortlog: {
    flags: ["-s", "--summary", "-n", "--numbered", "-e", "--email", "-c", "--committer"],
    values: [],
    forced: [],
  },
};

/** Freezes a spec and its arrays, so nothing can loosen the allowlist while the app runs. */
function freezeSpec(spec: GitSpec): Readonly<GitSpec> {
  Object.freeze(spec.flags);
  Object.freeze(spec.values);
  Object.freeze(spec.forced);
  return Object.freeze(spec);
}

export const GIT: Readonly<Record<string, Readonly<GitSpec>>> = Object.freeze(
  Object.fromEntries(Object.entries(SPECS).map(([name, spec]) => [name, freezeSpec(spec)])),
);

/** The spec of an allowed subcommand. Only the table's own keys count: `constructor` is not one. */
export function gitSpec(subcommand: string): Readonly<GitSpec> | undefined {
  return Object.hasOwn(GIT, subcommand) ? GIT[subcommand] : undefined;
}
