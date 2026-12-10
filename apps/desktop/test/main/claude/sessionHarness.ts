import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { AppEvent, ConversationEntry, Review } from "@problem/shared";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { z } from "zod";
import {
  type ClaudeQuery,
  createSessionService,
  type RunQuery,
  type SessionService,
  type SessionServiceDeps,
} from "../../../src/main/claude/sessions.ts";
import { openDatabase } from "../../../src/main/db/database.ts";
import { silentLogger } from "../../../src/main/errors.ts";
import { createFindingsService } from "../../../src/main/findings/service.ts";
import { insertProject } from "../../../src/main/projects/repository.ts";
import { getReviewRecord, insertReview } from "../../../src/main/reviews/repository.ts";
export const SHA = (c: string) => c.repeat(40);

/** SDK messages as Claude Code streams them (only the fields the app reads). */
export const sdk = {
  init: (sessionId = "session-1") => ({ type: "system", subtype: "init", session_id: sessionId }),
  delta: (text: string) => ({
    type: "stream_event",
    parent_tool_use_id: null,
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  }),
  text: (text: string) => ({
    type: "assistant",
    parent_tool_use_id: null,
    message: { content: [{ type: "text", text }] },
  }),
  toolUse: (id: string, name: string, input: unknown) => ({
    type: "assistant",
    parent_tool_use_id: null,
    message: { content: [{ type: "tool_use", id, name, input }] },
  }),
  toolResult: (id: string, content: string) => ({
    type: "user",
    parent_tool_use_id: null,
    message: { content: [{ type: "tool_result", tool_use_id: id, content }] },
  }),
  success: (result = "done") => ({
    type: "result",
    subtype: "success",
    is_error: false,
    result,
    total_cost_usd: 0.25,
    duration_ms: 4200,
  }),
};

export interface FakeTurn {
  prompt: string;
  options: Options;
  /** Lets the turn run to the end of its script. */
  release(): void;
  interrupted: boolean;
}

/**
 * A scripted `query`: yields the messages, optionally pausing before the result until released.
 * Interrupting ends the turn the way Claude Code does (an error result).
 */
export interface Script {
  messages: unknown[];
  /** Pause before the last message until `release()` (or an abort). */
  hold?: boolean;
  /** Ignore interrupts: the turn finishes normally (Stop arrived too late). */
  finishAnyway?: boolean;
  /** Throw after the last message (the process exits badly after its result). */
  throwAfter?: boolean;
  /** Skip the PreToolUse hook (as if a setting disabled the app's hook). */
  noHook?: boolean;
}

/** Calls the app's PreToolUse hook for each tool_use block, as Claude Code does before running it. */
async function runHooks(options: Options, message: unknown): Promise<void> {
  const parsed = z
    .object({
      type: z.literal("assistant"),
      message: z.object({ content: z.array(z.looseObject({ type: z.string() })) }),
    })
    .safeParse(message);
  if (!parsed.success) return;
  const hook = options.hooks?.PreToolUse?.[0]?.hooks[0];
  for (const block of parsed.data.message.content) {
    const tool = z
      .object({ type: z.literal("tool_use"), id: z.string(), name: z.string(), input: z.unknown() })
      .safeParse(block);
    if (!tool.success || !hook) continue;
    await hook(
      {
        hook_event_name: "PreToolUse",
        tool_name: tool.data.name,
        tool_input: tool.data.input,
        tool_use_id: tool.data.id,
        session_id: "s",
        transcript_path: "",
        cwd: "",
      },
      tool.data.id,
      { signal: new AbortController().signal },
    );
  }
}

export function fakeClaude(script: (turn: number) => Script) {
  const turns: FakeTurn[] = [];
  const runQuery: RunQuery = (prompt, options) => {
    const { messages, hold, finishAnyway, throwAfter, noHook } = script(turns.length);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    if (!hold) release();
    options.abortController?.signal.addEventListener("abort", () => release());
    const turn: FakeTurn = { prompt, options, release, interrupted: false };
    turns.push(turn);
    const query: ClaudeQuery = {
      async *[Symbol.asyncIterator]() {
        const last = messages.at(-1);
        for (const message of messages.slice(0, -1)) {
          if (!noHook) await runHooks(options, message);
          yield message;
        }
        await gate;
        if (options.abortController?.signal.aborted) throw new Error("aborted");
        if (turn.interrupted && !finishAnyway) {
          yield { type: "result", subtype: "error_during_execution", is_error: true, errors: [] };
          return;
        }
        if (last !== undefined) yield last;
        if (throwAfter) throw new Error("exited with code 1");
      },
      interrupt: async () => {
        turn.interrupted = true;
        release();
      },
      supportedModels: async () => [
        { value: "default", displayName: "Default (recommended)", description: "Opus" },
        { value: "opus", displayName: "Opus", description: "Most capable" },
      ],
      supportedCommands: async () => [
        { name: "security-review", description: "Security review", argumentHint: "" },
      ],
    };
    return query;
  };
  return { runQuery, turns };
}

/** A review, its database and a service wired to a scripted Claude; fresh for every test. */
export interface SessionFixture {
  db: DatabaseSync;
  dir: string;
  events: AppEvent[];
  review: Review;
  addReview(id: string): Review;
  service(runQuery: RunQuery, overrides?: { maxConcurrent?: number }): SessionService;
  entries(sessions: SessionService, id?: string): ConversationEntry[];
  status(id?: string): string | undefined;
  settle(): Promise<void>;
}

/** Registers the per-test setup; the returned fixture's fields are renewed before each test. */
export function sessionFixture(): SessionFixture {
  let db: DatabaseSync;
  let dir = "";
  let events: AppEvent[] = [];
  let review: Review;
  const fx: SessionFixture = {
    get db() {
      return db;
    },
    get dir() {
      return dir;
    },
    get events() {
      return events;
    },
    get review() {
      return review;
    },
    addReview(id) {
      const project = insertProject(fx.db, {
        name: `p-${id}`,
        path: join(fx.dir, id),
        reviewPrompt: "Review it.",
      });
      const value: Review = {
        id,
        projectId: project.id,
        title: "Retry webhooks",
        source: { kind: "branch", branch: "feature" },
        headBranch: "feature",
        headSha: SHA("a"),
        baseBranch: "main",
        baseSha: SHA("b"),
        mergeBaseSha: SHA("c"),
        workdir: fx.dir,
        isolated: true,
        prompt: "Review it.",
        status: "idle",
        sessionId: null,
        model: null,
        fixMode: false,
        createdAt: "2026-11-17T10:00:00.000Z",
        updatedAt: "2026-11-17T10:00:00.000Z",
      };
      insertReview(fx.db, value, null);
      return value;
    },
    service(runQuery, overrides = {}) {
      return createSessionService({
        db: fx.db,
        runQuery,
        broadcast: (event) => fx.events.push(event),
        findings: createFindingsService({ db: fx.db, broadcast: (event) => fx.events.push(event) }),
        claudePath: () => "/usr/local/bin/claude",
        log: silentLogger,
        ...overrides,
      });
    },
    entries: (sessions, id = fx.review.id) => sessions.entries(id).map((stored) => stored.entry),
    status: (id = fx.review.id) => getReviewRecord(fx.db, id)?.review.status,
    settle: () => vi.waitFor(() => expect(fx.status()).not.toMatch(/queued|running/)),
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "problem-sessions-"));
    db = openDatabase(":memory:");
    events = [];
    review = fx.addReview("r1");
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  return fx;
}
/** Starts a turn that stays open and returns a way to ask its `canUseTool` for permission. */
export async function heldTurn(fx: SessionFixture, extra: Partial<SessionServiceDeps> = {}) {
  const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()], hold: true }));
  const sessions = createSessionService({
    db: fx.db,
    runQuery: claude.runQuery,
    broadcast: (event) => fx.events.push(event),
    findings: createFindingsService({ db: fx.db, broadcast: () => {} }),
    claudePath: () => "/usr/local/bin/claude",
    log: silentLogger,
    ...extra,
  });
  sessions.start(fx.review);
  await vi.waitFor(() => expect(claude.turns).toHaveLength(1));
  const canUseTool = claude.turns[0]?.options.canUseTool;
  if (!canUseTool) throw new Error("no canUseTool");
  const signal = new AbortController().signal;
  const request = (toolName: string, input: Record<string, unknown>, toolUseID = "t1") =>
    canUseTool(toolName, input, { signal, toolUseID, requestId: "r" });
  return { claude, sessions, request };
}
