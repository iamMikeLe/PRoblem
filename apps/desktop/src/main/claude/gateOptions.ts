import type { CanUseTool, HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";
import type { Review } from "@problem/shared";
import { findingsServer } from "./findingsTool.ts";
import { FINDINGS_SERVER } from "./names.ts";
import type { Permissions } from "./permissions.ts";
import { REVIEW_TOOLS } from "./policy.ts";
import { reviewSystemAppend } from "./prompt.ts";
import { reviewEnv, reviewSandbox } from "./reviewOptions.ts";
import type { SessionContext } from "./sessionContext.ts";
import type { Turn } from "./sessionTypes.ts";

const GATE_FAILED = "The permission check failed, so this call was refused.";

/** The SDK options of one turn: the tools, the permission gate, the sandbox and the prompt. */
export function optionsFor(
  ctx: SessionContext,
  permissions: Permissions,
  review: Review,
  turn: Turn,
  executable: string,
): Options {
  const { deps } = ctx;
  // Anything that throws inside the gate becomes a refusal: an exception must never leave the
  // SDK to decide what happens next (it could fall back to the user's own allow rules).
  const gate: HookCallback = async (input, toolUseId, options) => {
    try {
      return await gateDecision(input, toolUseId, options);
    } catch (error) {
      deps.log.error("permission hook failed, call denied", { review: review.id, error });
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: GATE_FAILED,
        },
      };
    }
  };
  const gateDecision: HookCallback = async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    turn.gated.add(input.tool_use_id);
    const decision = permissions.decide(review, input.tool_name, input.tool_input);
    if (decision.kind === "allow") permissions.afterAllowed(review.id, input.tool_name);
    if (decision.kind === "deny") {
      deps.log.info("tool call denied", { review: review.id, tool: input.tool_name });
    }
    return {
      hookSpecificOutput:
        decision.kind === "allow"
          ? {
              hookEventName: "PreToolUse",
              permissionDecision: "allow",
              ...(decision.updatedInput ? { updatedInput: decision.updatedInput } : {}),
            }
          : {
              hookEventName: "PreToolUse",
              // "ask" goes on to canUseTool below, which shows the approval card.
              permissionDecision: decision.kind,
              permissionDecisionReason: decision.reason,
            },
    };
  };
  // Every permission prompt lands here. The gate decides again (fix mode or grants may have
  // changed), so nothing reaches the user that the gate would refuse.
  const canUseTool: CanUseTool = async (toolName, input, { signal, toolUseID }) => {
    try {
      const decision = permissions.decide(review, toolName, input);
      if (decision.kind === "allow") {
        return { behavior: "allow", updatedInput: decision.updatedInput ?? input };
      }
      if (decision.kind === "deny") return { behavior: "deny", message: decision.reason };
      return await permissions.askUser(review, toolName, input, decision, toolUseID, signal);
    } catch (error) {
      deps.log.error("permission prompt failed, call denied", { review: review.id, error });
      return { behavior: "deny", message: GATE_FAILED };
    }
  };
  return {
    cwd: review.workdir,
    pathToClaudeCodeExecutable: executable,
    abortController: turn.abort,
    ...(review.sessionId ? { resume: review.sessionId } : {}),
    ...(review.model ? { model: review.model } : {}),
    // The tools a review may use at all; the gate decides each call on top (ADR 0005, 0012).
    tools: [...REVIEW_TOOLS],
    // Never the user's defaultMode (it could be bypassPermissions) and never the checkout's own
    // settings: a pull request could ship `.claude/settings.json` with hooks that run commands.
    permissionMode: "default",
    settingSources: ["user"],
    // Only the app's own server: report_findings, bound to this review (ADR 0004).
    strictMcpConfig: true,
    mcpServers: {
      [FINDINGS_SERVER]: findingsServer((input) =>
        deps.findings.report(review.id, review.workdir, input),
      ),
    },
    hooks: { PreToolUse: [{ hooks: [gate] }] },
    canUseTool,
    // Our gate must run even if the user's settings disable hooks.
    settings: { disableAllHooks: false },
    // Approved commands run in Claude Code's OS sandbox (ADR 0012): writes only inside the
    // review's folder, no network, and no way for Claude to opt a command out of it.
    sandbox: reviewSandbox(review.workdir),
    env: reviewEnv(process.env),
    includePartialMessages: true,
    systemPrompt: {
      type: "preset",
      preset: "claude_code",
      append: reviewSystemAppend(review.fixMode),
    },
  };
}
