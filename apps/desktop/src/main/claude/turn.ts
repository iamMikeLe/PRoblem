import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { ConversationEntry, Review } from "@problem/shared";
import { AppFailure } from "../errors.ts";
import { findingsAddedSince, markVerdictsTold } from "../findings/repository.ts";
import { clearMovedFrom, markCommentsTold } from "../reviews/repository.ts";
import { toSignals } from "./normalize.ts";
import type { SessionContext } from "./sessionContext.ts";
import type { ClaudeQuery, QueuedTurn, Turn } from "./sessionTypes.ts";

const NOT_INSTALLED =
  "Claude Code was not found on your PATH. Install it (https://code.claude.com), run `claude` once to log in, then restart PRoblem.";

type TurnEnd = Extract<ConversationEntry, { kind: "turn-end" }>;

/** What `runTurn` needs from the service that owns the turns. */
export interface TurnRunner {
  readonly ctx: SessionContext;
  readonly running: Map<string, Turn>;
  options(review: Review, turn: Turn, executable: string): Options;
  loadCatalog(query: ClaudeQuery): void;
  /** Starts queued turns now that a slot is free. */
  pump(): void;
}

export const turnEnd = (outcome: "error" | "interrupted", message: string): TurnEnd => ({
  kind: "turn-end",
  outcome,
  costUsd: null,
  tokens: null,
  durationMs: null,
  message,
});

/** A finished or failed turn in the Activity feed; a stopped one is the user's own doing. */
function recordTurn(ctx: SessionContext, reviewId: string, entry: TurnEnd, startedAt: Date): void {
  const { activity } = ctx.deps;
  if (!activity) return;
  if (entry.outcome === "success") {
    const added = findingsAddedSince(ctx.deps.db, reviewId, startedAt);
    activity.record(reviewId, { kind: "finished", added: added.length, top: added[0] ?? null });
  } else if (entry.outcome === "error") {
    const firstLine = (entry.message ?? "").trim().split("\n", 1)[0] ?? "";
    activity.record(reviewId, {
      kind: "failed",
      message: firstLine.length > 300 ? `${firstLine.slice(0, 300)}…` : firstLine,
    });
  }
}

/** Runs one Claude turn to its end: streams its messages into the conversation, never throws. */
export async function runTurn(
  runner: TurnRunner,
  { reviewId, prompt, told, movedFrom: moved, commentsUntil }: QueuedTurn,
): Promise<void> {
  const { ctx, running } = runner;
  const { db, log } = ctx.deps;
  let finish!: () => void;
  const turn: Turn = {
    abort: new AbortController(),
    query: undefined,
    stopping: false,
    stopTimer: undefined,
    done: new Promise((resolve) => {
      finish = resolve;
    }),
    gated: new Set(),
  };
  running.set(reviewId, turn);
  const startedAt = ctx.now();
  let ended: ConversationEntry | undefined;
  const end = (entry: ConversationEntry) => {
    ended = entry;
    ctx.record(reviewId, entry);
  };

  try {
    ctx.setStatus(reviewId, "running");
    const review = ctx.openReview(reviewId);
    const executable = ctx.deps.claudePath();
    if (!executable) throw new AppFailure("claude_unavailable", NOT_INSTALLED);
    const query = ctx.deps.runQuery(prompt, runner.options(review, turn, executable));
    turn.query = query;
    for await (const message of query) {
      for (const signal of toSignals(message, review.workdir)) {
        if (signal.type === "session") {
          // Claude has the message now; a stopped or failed start keeps the note for next time.
          if (told.length > 0 && !ctx.isClosing()) markVerdictsTold(db, reviewId, told);
          if (moved !== null && !ctx.isClosing()) clearMovedFrom(db, reviewId, moved);
          if (commentsUntil !== null && !ctx.isClosing()) {
            markCommentsTold(db, reviewId, commentsUntil);
          }
          if (signal.sessionId !== review.sessionId) {
            ctx.patch(reviewId, { sessionId: signal.sessionId });
            ctx.deps.broadcast({ type: "review.session", reviewId, sessionId: signal.sessionId });
          }
          runner.loadCatalog(query);
        } else if (signal.type === "delta") {
          ctx.deps.broadcast({ type: "review.delta", reviewId, text: signal.text });
        } else if (signal.entry.kind === "turn-end") {
          // A turn that finished anyway keeps its result, even if Stop was clicked meanwhile.
          const stopped = turn.stopping && signal.entry.outcome !== "success";
          end(
            stopped
              ? { ...signal.entry, outcome: "interrupted", message: "Stopped." }
              : signal.entry,
          );
        } else {
          if (signal.entry.kind === "tool-result" && !turn.gated.has(signal.entry.toolUseId)) {
            // Defense in depth: every call must pass the gate. If one did not (a Claude Code
            // setting disabled the app's hook), end the turn rather than keep going unguarded.
            log.error("a tool ran without the permission gate", { review: reviewId });
            ctx.record(reviewId, signal.entry);
            throw new Error(
              "A tool ran without PRoblem's permission check, so the turn was stopped. Check your Claude Code hook settings.",
            );
          }
          ctx.record(reviewId, signal.entry);
        }
      }
    }
  } catch (error) {
    if (ended) {
      log.error("claude failed after the turn had ended", { review: reviewId, error });
    } else if (turn.stopping) {
      end(turnEnd("interrupted", "Stopped."));
    } else {
      log.error("claude turn failed", { review: reviewId, error });
      end(turnEnd("error", error instanceof Error ? error.message : String(error)));
    }
  } finally {
    // Release the review first: whatever happens below, it must not stay busy forever.
    running.delete(reviewId);
    clearTimeout(turn.stopTimer);
    try {
      if (!ended) {
        end(
          turn.stopping
            ? turnEnd("interrupted", "Stopped.")
            : turnEnd("error", "Claude ended the turn without a result."),
        );
      }
      const failed = ended?.kind === "turn-end" && ended.outcome === "error";
      ctx.setStatus(reviewId, failed ? "failed" : "idle");
      if (!ctx.isClosing() && ended?.kind === "turn-end") {
        recordTurn(ctx, reviewId, ended, startedAt);
      }
    } catch (error) {
      log.error("could not record the end of a turn", { review: reviewId, error });
    }
    finish();
    if (!ctx.isClosing()) ctx.deps.afterTurn?.(reviewId);
    runner.pump();
  }
}
