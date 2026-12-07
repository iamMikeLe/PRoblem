import type { DatabaseSync } from "node:sqlite";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type {
  AppEvent,
  ClaudeCatalog,
  DecideApprovalRequest,
  PendingApproval,
  Review,
  SendMessageRequest,
} from "@problem/shared";
import type { ActivityService } from "../activity/service.ts";
import type { Logger } from "../errors.ts";
import type { VerdictChange } from "../findings/repository.ts";
import type { FindingsService } from "../findings/service.ts";
import type { listEntries } from "./entries.ts";

/** The part of the SDK's `Query` the app uses; tests provide a fake. */
export interface ClaudeQuery extends AsyncIterable<unknown> {
  interrupt(): Promise<unknown>;
  supportedModels(): Promise<unknown>;
  supportedCommands(): Promise<unknown>;
}

/** Starts one Claude turn: `query({ prompt, options })` in the app. */
export type RunQuery = (prompt: string, options: Options) => ClaudeQuery;

export interface SessionServiceDeps {
  db: DatabaseSync;
  runQuery: RunQuery;
  broadcast: (event: AppEvent) => void;
  /** Saves what Claude reports through `report_findings`. */
  findings: Pick<FindingsService, "report">;
  /** Path of the `claude` executable, or `undefined` when Claude Code is not installed. */
  claudePath: () => string | undefined;
  log: Logger;
  /** A review started waiting for the user (native notification; the app decides when to show it). */
  notify?: (approval: PendingApproval, reviewTitle: string) => void;
  /** New PR comments Claude has not been told about, as a note for the next message (ADR 0014). */
  commentsNote?: (reviewId: string) => { note: string; until: string } | undefined;
  /** A turn ended (to read the PR discussion again in the background). */
  afterTurn?: (reviewId: string) => void;
  /** Number of reviews waiting for the user changed (dock badge). */
  attention?: (waitingReviews: number) => void;
  /** The Activity feed: approvals asked, turns finished or failed (ADR 0015). */
  activity?: Pick<ActivityService, "record" | "resolve">;
  /** Turns that may run at the same time; the rest wait as `queued`. */
  maxConcurrent?: number;
  /** How long Stop waits for Claude to wind down before killing the turn. */
  stopTimeoutMs?: number;
  now?: () => Date;
}

export interface SessionService {
  /**
   * Sends the first message of a new review: its review prompt, plus the digest of the pull
   * request's existing discussion when there is one (ADR 0014).
   */
  start(review: Review, digest?: string): void;
  send(request: SendMessageRequest): void;
  stop(reviewId: string): Promise<void>;
  /**
   * Kills a review's turn at once (the review is being closed). Resolves when the turn has ended,
   * or after `waitMs`, so the caller can clean up its folder without Claude still running there.
   */
  cancel(reviewId: string, waitMs?: number): Promise<void>;
  entries(reviewId: string): ReturnType<typeof listEntries>;
  /** Tool calls of all reviews that wait for the user. */
  approvals(): PendingApproval[];
  decide(request: DecideApprovalRequest): void;
  /** Whether a turn of the review runs or waits in the queue. */
  isBusy(reviewId: string): boolean;
  /**
   * Runs `task` (a Refresh) while no turn of the review may start; fails with `review_busy` when
   * one runs or waits.
   */
  withoutTurns<T>(reviewId: string, task: () => Promise<T>): Promise<T>;
  /** Turns fix mode on or off (read by the gate at every tool call). */
  setFixMode(reviewId: string, fixMode: boolean): Review;
  catalog(): ClaudeCatalog;
  /** At startup: turns cut off by a quit are marked as interrupted. */
  recover(): void;
  shutdown(): void;
}

export interface Turn {
  readonly abort: AbortController;
  query: ClaudeQuery | undefined;
  stopping: boolean;
  /** Kills the turn if Stop's interrupt does not end it in time. */
  stopTimer: ReturnType<typeof setTimeout> | undefined;
  /** Resolves when the turn has fully ended (its turn-end is stored). */
  readonly done: Promise<void>;
  /** Tool calls the gate saw; a result for any other call means the gate was bypassed. */
  readonly gated: Set<string>;
}

/**
 * A turn waiting for a free slot. `told`: verdicts the prompt tells Claude about; `movedFrom`: the
 * head before a Refresh it tells Claude about. Both are marked as told once the turn has started.
 */
export interface QueuedTurn {
  reviewId: string;
  prompt: string;
  told: readonly VerdictChange[];
  movedFrom: string | null;
  /** The newest PR comment the prompt tells Claude about. */
  commentsUntil: string | null;
}
