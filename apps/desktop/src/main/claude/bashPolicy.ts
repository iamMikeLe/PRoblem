import { gitSpec } from "./gitSpecs.ts";

export type ToolDecision =
  | { allow: true; updatedInput?: Record<string, unknown> }
  | { allow: false; reason: string };

/**
 * Characters allowed in a command: no shell syntax (no `;`, `|`, `&`, `$`, backticks, redirection,
 * quotes, globbing, newlines). `~` and `^` are left out too: with zsh's `extendedglob` they are
 * glob operators, so the shell could turn a checked word into file names from the PR.
 */
const SAFE_COMMAND = /^[A-Za-z0-9 ._/:=@+,%-]+$/;

const READ_ONLY_HINT =
  "Reviews are read-only: use Read, Grep and Glob, or a plain read-only git command (git diff, log, show, blame, status, ls-files, grep) with common options.";

const deny = (reason: string): ToolDecision => ({ allow: false, reason });

/** A path or revision argument must stay inside the checkout: no absolute paths, no `..` parts. */
function outsideArgument(value: string): boolean {
  return value.startsWith("/") || value.split(/[/=]/).includes("..");
}

/** Checks one git invocation; returns the command to run (with forced options) or a refusal. */
export function decideBashCommand(command: string): ToolDecision {
  const trimmed = command.trim();
  if (!SAFE_COMMAND.test(trimmed)) {
    return deny(
      `Command refused: only plain commands without quotes, pipes, redirection, variables, ~ or ^ are allowed (use full commit ids). ${READ_ONLY_HINT}`,
    );
  }
  const [program, subcommand, ...args] = trimmed.split(/\s+/);
  const spec = subcommand === undefined ? undefined : gitSpec(subcommand);
  if (program !== "git" || subcommand === undefined || spec === undefined) {
    return deny(`Command refused. ${READ_ONLY_HINT}`);
  }

  const checkValue = (option: string, value: string | undefined): ToolDecision | undefined => {
    if (value === undefined) return deny(`git option ${option} needs a value.`);
    if (outsideArgument(value)) return deny(`${value} points outside the review's folder.`);
    return undefined;
  };

  let pathsOnly = false;
  for (let i = 0; i < args.length; i++) {
    const word = args[i] ?? "";
    if (word.startsWith("=")) return deny(`Argument ${word} is not allowed.`);
    if (pathsOnly || !word.startsWith("-")) {
      if (outsideArgument(word)) return deny(`${word} points outside the review's folder.`);
      continue;
    }
    if (word === "--") {
      pathsOnly = true;
      continue;
    }
    if (word.startsWith("--")) {
      const eq = word.indexOf("=");
      const name = eq < 0 ? word : word.slice(0, eq);
      if (eq < 0 && spec.flags.includes(name)) continue;
      if (!spec.values.includes(name))
        return deny(`git ${subcommand} option ${name} is not allowed in a review.`);
      const refused = checkValue(name, eq < 0 ? args[++i] : word.slice(eq + 1));
      if (refused) return refused;
      continue;
    }
    if (spec.count && /^-\d+$/.test(word)) continue;
    // Short options: bundled flags (`-pw`), the last one may take a value (`-U3`, `-n 5`).
    const letters = word.slice(1);
    for (let j = 0; j < letters.length; j++) {
      const option = `-${letters[j]}`;
      if (spec.flags.includes(option)) continue;
      if (!spec.values.includes(option)) {
        return deny(`git ${subcommand} option ${option} is not allowed in a review.`);
      }
      const attached = letters.slice(j + 1);
      const refused = checkValue(option, attached === "" ? args[++i] : attached);
      if (refused) return refused;
      break;
    }
  }
  if (spec.forced.length === 0) return { allow: true };
  return {
    allow: true,
    updatedInput: { command: ["git", subcommand, ...spec.forced, ...args].join(" ") },
  };
}
