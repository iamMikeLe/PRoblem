import type { PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import { type Review, TOOL_TEXT_MAX } from "@problem/shared";
import { getReviewRecord } from "../reviews/repository.ts";
import type { ApprovalAnswer, ApprovalQueue } from "./approvals.ts";
import { ALL_COMMANDS, addGrant, hasGrant, removeExactGrants } from "./grants.ts";
import { decideToolUse, type GateDecision } from "./policy.ts";
import type { SessionContext } from "./sessionContext.ts";

/** The longest text an approval card shows; longer requests are refused, never shortened. */
const APPROVAL_TEXT_MAX = 4000;
/** Cards one review may have waiting at once; more are refused (no flooding the user). */
const MAX_PENDING_PER_REVIEW = 5;

/** The part of a request the user approves, in full: the command, URL, query or path. */
export function approvalText(toolName: string, input: Record<string, unknown>): string {
  const field = {
    Bash: "command",
    WebFetch: "url",
    WebSearch: "query",
    Read: "file_path",
    Edit: "file_path",
    Write: "file_path",
  }[toolName];
  const value = field === undefined ? undefined : input[field];
  return typeof value === "string" ? value : JSON.stringify(input, null, 2);
}

export interface Permissions {
  /** The gate's decision for one call, with the review's current fix mode and grants. */
  decide(review: Review, toolName: string, input: unknown): GateDecision;
  /**
   * After an edit was allowed, "Allow for this review" Bash commands no longer mean what the user
   * approved (`npm test` runs the edited code), so they ask again. "Allow all commands" stays: it
   * already lets Bash change and run any file in the folder (ADR 0016).
   */
  afterAllowed(reviewId: string, toolName: string): void;
  /** Shows an approval card and waits for the user's answer (ADR 0012). */
  askUser(
    review: Review,
    toolName: string,
    input: Record<string, unknown>,
    decision: Extract<GateDecision, { kind: "ask" }>,
    toolUseId: string,
    signal: AbortSignal,
  ): Promise<PermissionResult>;
}

export function createPermissions(
  ctx: SessionContext,
  approvals: ApprovalQueue,
  isRunning: (reviewId: string) => boolean,
): Permissions {
  const { db } = ctx.deps;

  function decide(review: Review, toolName: string, input: unknown): GateDecision {
    const current = getReviewRecord(db, review.id)?.review ?? review;
    return decideToolUse(toolName, input, {
      workdir: review.workdir,
      fixMode: current.fixMode,
      granted: (grant) => hasGrant(db, review.id, grant),
    });
  }

  function afterAllowed(reviewId: string, toolName: string): void {
    if (toolName === "Edit" || toolName === "Write") removeExactGrants(db, reviewId, "Bash");
  }

  async function askUser(
    review: Review,
    toolName: string,
    input: Record<string, unknown>,
    decision: Extract<GateDecision, { kind: "ask" }>,
    toolUseId: string,
    signal: AbortSignal,
  ): Promise<PermissionResult> {
    const { deps } = ctx;
    // The card shows exactly what would run, never a shortened version: a command padded with
    // spaces or split over lines must not hide its tail. What cannot be shown whole is refused.
    const summary = approvalText(toolName, input);
    const detail = JSON.stringify(input, null, 2);
    if (summary.length > APPROVAL_TEXT_MAX || detail.length > TOOL_TEXT_MAX) {
      return {
        behavior: "deny",
        message:
          "This request is too long to show the user for approval. Split it into smaller steps.",
      };
    }
    if (approvals.count(review.id) >= MAX_PENDING_PER_REVIEW) {
      return {
        behavior: "deny",
        message: "Several requests already wait for the user. Wait for their answers first.",
      };
    }
    const first = approvals.count(review.id) === 0;
    // Only a Bash card that could be allowed for the review can allow every command.
    const allowsAll = toolName === "Bash" && decision.grant !== null;
    const { approval, answer } = approvals.add(
      {
        reviewId: review.id,
        toolUseId,
        toolName,
        summary,
        detail,
        reason: decision.reason,
        canAllowForReview: decision.grant !== null,
        canAllowAllCommands: allowsAll,
      },
      signal,
    );
    deps.broadcast({ type: "review.approval", approval });
    ctx.setStatus(review.id, "needs-input");
    // One notification per review while it waits, not one per card.
    if (first) {
      deps.notify?.(approval, review.title);
      deps.activity?.record(review.id, { kind: "approval", toolName });
    }
    deps.attention?.(approvals.waitingReviews());

    let result: ApprovalAnswer;
    try {
      result = await answer;
    } finally {
      if (!ctx.isClosing()) {
        deps.broadcast({ type: "review.approvalDone", reviewId: review.id, id: approval.id });
        if (approvals.count(review.id) === 0) {
          // Answered (or stopped): the Activity row no longer asks for anything.
          deps.activity?.resolve(review.id, "approval");
          if (isRunning(review.id)) ctx.setStatus(review.id, "running");
        }
        deps.attention?.(approvals.waitingReviews());
      }
    }
    const message = result.decision === "deny" ? result.message : null;
    ctx.record(review.id, {
      kind: "approval",
      toolUseId,
      toolName,
      summary,
      decision: result.decision,
      message,
    });
    if (result.decision === "allow-review" && decision.grant && !ctx.isClosing()) {
      addGrant(db, review.id, decision.grant, ctx.now());
    }
    if (result.decision === "allow-all-commands" && allowsAll && !ctx.isClosing()) {
      addGrant(db, review.id, ALL_COMMANDS, ctx.now());
      // The review's other waiting commands are covered by the same click.
      for (const other of approvals.list()) {
        if (other.reviewId === review.id && other.toolName === "Bash" && other.id !== approval.id) {
          approvals.answer(review.id, other.id, { decision: "allow-all-commands" });
        }
      }
    }
    if (result.decision !== "deny" && result.decision !== "expired" && !ctx.isClosing()) {
      afterAllowed(review.id, toolName);
    }
    switch (result.decision) {
      case "allow-once":
      case "allow-review":
      case "allow-all-commands":
        return { behavior: "allow", updatedInput: input };
      case "deny":
        return {
          behavior: "deny",
          message: message
            ? `The user denied this call and said: ${message}`
            : "The user denied this call. Do not retry it; continue without it or ask the user.",
        };
      case "expired":
        return { behavior: "deny", message: "The turn was stopped.", interrupt: true };
    }
  }

  return { decide, afterAllowed, askUser };
}
