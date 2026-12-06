import { decideBashCommand, type ToolDecision } from "./bashPolicy.ts";
import { ALL_COMMANDS, type Grant } from "./grants.ts";
import { REPORT_TOOL_NAME } from "./names.ts";
import { escapingPattern, isInside } from "./pathPolicy.ts";

export { decideBashCommand, isInside, type ToolDecision };

/**
 * The permission gate of a review (ADR 0005, ADR 0012). Every tool call goes through
 * `decideToolUse`, which allows it, refuses it, or asks the user through an approval card.
 * Only reading inside the review's folder, plain read-only git commands and the app's own
 * `report_findings` run without asking (plus edits in fix mode, and what the user allowed for the
 * review: an exact command or path, or every command with "Allow all commands", ADR 0016). An allowed git command may come back rewritten (`updatedInput`) with safety options.
 */

export type GateDecision =
  | { kind: "allow"; updatedInput?: Record<string, unknown> }
  | { kind: "deny"; reason: string }
  /** `grant`: what "Allow for this review" would store; `null` = only "Allow once" is offered. */
  | { kind: "ask"; reason: string; grant: Grant | null };

export interface GateContext {
  workdir: string;
  /** Fix mode: edits inside `workdir` run without asking. */
  fixMode: boolean;
  /** Whether the user allowed exactly this for the review ("Allow for this review"). */
  granted: (grant: Grant) => boolean;
}

/** Built-in tools a review session gets at all (`tools` option); the gate decides each call. */
export const REVIEW_TOOLS = [
  "Read",
  "Grep",
  "Glob",
  "Bash",
  "Edit",
  "Write",
  "WebFetch",
  "WebSearch",
] as const;

function stringArgument(input: Record<string, unknown>, key: string): string | undefined {
  const value = input[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

const allow = (updatedInput?: Record<string, unknown>): GateDecision =>
  updatedInput ? { kind: "allow", updatedInput } : { kind: "allow" };
const refuse = (reason: string): GateDecision => ({ kind: "deny", reason });
const ask = (reason: string, grant: Grant | null = null): GateDecision => ({
  kind: "ask",
  reason,
  grant,
});

/** Quotes a value for a POSIX shell. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/** `git sub …` → `git -C '<workdir>' sub …`. */
function pinToFolder(command: string, workdir: string): string {
  return `git -C ${shellQuote(workdir)} ${command.replace(/^git\s+/, "")}`;
}

/** Asks, unless the user already allowed exactly this for the review. */
function askUnlessGranted(context: GateContext, reason: string, grant: Grant): GateDecision {
  return context.granted(grant) ? allow() : ask(reason, grant);
}

export function decideToolUse(
  toolName: string,
  input: unknown,
  context: GateContext,
): GateDecision {
  const { workdir } = context;
  const args =
    typeof input === "object" && input !== null && !Array.isArray(input)
      ? Object.fromEntries(Object.entries(input))
      : {};
  const outsidePath = (key: string): string | undefined => {
    const value = stringArgument(args, key);
    return value !== undefined && !isInside(workdir, value) ? value : undefined;
  };
  const escapingPatternOf = (key: string): string | undefined => {
    const value = stringArgument(args, key);
    return value !== undefined && escapingPattern(value) ? value : undefined;
  };
  const OUTSIDE = "It reads outside the review's folder.";

  switch (toolName) {
    case "Read": {
      const outside = outsidePath("file_path");
      return outside === undefined
        ? allow()
        : askUnlessGranted(context, OUTSIDE, { tool: "Read", scope: outside });
    }
    case "Grep":
      return outsidePath("path") === undefined && escapingPatternOf("glob") === undefined
        ? allow()
        : ask(OUTSIDE);
    case "Glob":
      return outsidePath("path") === undefined && escapingPatternOf("pattern") === undefined
        ? allow()
        : ask(OUTSIDE);
    case "Bash": {
      const command = args.command;
      if (typeof command !== "string" || command.trim() === "") return refuse("Missing command.");
      const decision = decideBashCommand(command);
      if (decision.allow) {
        // Pinned to the review's folder: an earlier approved `cd` must not move these unasked
        // git commands into another repository.
        const checked = decision.updatedInput?.command;
        const git = typeof checked === "string" ? checked : command.trim();
        return allow({ ...args, command: pinToFolder(git, workdir) });
      }
      // "Allow all commands" (ADR 0016): the command still runs in the review's sandbox.
      if (context.granted(ALL_COMMANDS)) return allow();
      return askUnlessGranted(context, "It runs a command that is not a read-only git command.", {
        tool: "Bash",
        scope: command,
      });
    }
    case "Edit":
    case "Write": {
      const path = stringArgument(args, "file_path");
      if (path === undefined) return refuse("Missing file_path.");
      if (!isInside(workdir, path)) {
        return refuse(
          "Edits are only possible inside the review's folder, and never in .git. The call was refused.",
        );
      }
      if (context.fixMode) return allow();
      return askUnlessGranted(context, "It changes a file, and fix mode is off.", {
        tool: toolName,
        scope: path,
      });
    }
    case "WebFetch":
      // Always asks: a prompt-injected URL could carry data out of the checkout.
      return ask("It fetches a web page; the URL can carry data out.");
    case "WebSearch":
      return ask("It searches the web; the query can carry data out.");
    case REPORT_TOOL_NAME:
      // The app's own tool: it only saves findings, and checks its input itself (ADR 0004).
      return allow();
    default:
      return refuse(`${toolName} is not available in a review.`);
  }
}
