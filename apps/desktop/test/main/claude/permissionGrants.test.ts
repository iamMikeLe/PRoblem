import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { AppEvent, Review } from "@problem/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listEntries } from "../../../src/main/claude/entries.ts";
import { silentLogger } from "../../../src/main/errors.ts";
import { heldTurn, sessionFixture } from "./sessionHarness.ts";

const fx = sessionFixture();
const { settle } = fx;

describe("approval grants", () => {
  let db: DatabaseSync;
  let dir: string;
  let review: Review;

  beforeEach(() => {
    ({ db, dir, review } = fx);
  });

  const held = (extra?: Parameters<typeof heldTurn>[1]) => heldTurn(fx, extra);
  const lastEntry = () => listEntries(db, review.id, silentLogger).at(-1)?.entry;

  it("asks again for a command allowed for the review once a file was edited", async () => {
    const { claude, sessions, request } = await held();
    const first = request("Bash", { command: "npm test" });
    await vi.waitFor(() => expect(sessions.approvals()).toHaveLength(1));
    sessions.decide({
      reviewId: review.id,
      id: sessions.approvals()[0]?.id ?? "",
      decision: "allow-review",
    });
    await first;
    expect(await request("Bash", { command: "npm test" }, "t2")).toMatchObject({
      behavior: "allow",
    });

    sessions.setFixMode(review.id, true);
    const gate = claude.turns[0]?.options.hooks?.PreToolUse?.[0]?.hooks[0];
    await gate?.(
      {
        hook_event_name: "PreToolUse",
        tool_name: "Edit",
        tool_input: { file_path: join(dir, "package.json") },
        tool_use_id: "t3",
        session_id: "s",
        transcript_path: "",
        cwd: dir,
      },
      "t3",
      { signal: new AbortController().signal },
    );
    void request("Bash", { command: "npm test" }, "t4");
    await vi.waitFor(() => expect(sessions.approvals()).toHaveLength(1));
    claude.turns[0]?.release();
  });

  it('"Allow all commands" runs every later command, and the ones already waiting', async () => {
    const { claude, sessions, request } = await held();
    const gate = claude.turns[0]?.options.hooks?.PreToolUse?.[0]?.hooks[0];
    const first = request("Bash", { command: "npm test" });
    const waiting = request("Bash", { command: "ls -la" }, "t2");
    void request("WebFetch", { url: "https://example.com", prompt: "x" }, "t3");
    await vi.waitFor(() => expect(sessions.approvals()).toHaveLength(3));
    sessions.decide({
      reviewId: review.id,
      id: sessions.approvals()[0]?.id ?? "",
      decision: "allow-all-commands",
    });
    expect(await first).toMatchObject({ behavior: "allow" });
    expect(await waiting).toMatchObject({ behavior: "allow" });
    // The web card still waits: it never gets a review-wide grant.
    expect(sessions.approvals().map((card) => card.toolName)).toEqual(["WebFetch"]);
    expect(lastEntry()).toMatchObject({
      kind: "approval",
      summary: "ls -la",
      decision: "allow-all-commands",
    });

    // An edit in fix mode keeps the grant (unlike an exact one).
    sessions.setFixMode(review.id, true);
    await gate?.(
      {
        hook_event_name: "PreToolUse",
        tool_name: "Edit",
        tool_input: { file_path: join(dir, "package.json") },
        tool_use_id: "t4",
        session_id: "s",
        transcript_path: "",
        cwd: dir,
      },
      "t4",
      { signal: new AbortController().signal },
    );
    expect(await request("Bash", { command: "npm test && rm -rf build" }, "t5")).toMatchObject({
      behavior: "allow",
    });
    expect(sessions.approvals()).toHaveLength(1);
    claude.turns[0]?.release();
  });

  it("fix mode lets edits inside the folder run, from the next call on", async () => {
    const { claude, sessions, request } = await held();
    const file = join(dir, "src.ts");
    const first = request("Edit", { file_path: file, old_string: "a", new_string: "b" });
    await vi.waitFor(() => expect(sessions.approvals()).toHaveLength(1));

    expect(sessions.setFixMode(review.id, true).fixMode).toBe(true);
    expect(await request("Write", { file_path: file, content: "x" }, "t2")).toMatchObject({
      behavior: "allow",
    });
    // The card shown before fix mode was turned on still waits for its answer.
    sessions.decide({
      reviewId: review.id,
      id: sessions.approvals()[0]?.id ?? "",
      decision: "allow-once",
    });
    await first;
    claude.turns[0]?.release();
    await settle();
    sessions.send({ id: review.id, text: "Fix it", model: null });
    await vi.waitFor(() => expect(claude.turns).toHaveLength(2));
    expect(claude.turns[1]?.options.systemPrompt).toMatchObject({
      append: expect.stringContaining("Fix mode is on"),
    });
    claude.turns[1]?.release();
  });
});
