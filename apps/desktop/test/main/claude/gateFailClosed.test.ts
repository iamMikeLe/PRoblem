import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it, vi } from "vitest";
import { fakeClaude, sdk, sessionFixture } from "./sessionHarness.ts";

const boom = vi.hoisted(() => ({ on: false }));
vi.mock("../../../src/main/claude/policy.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../../src/main/claude/policy.ts")>();
  return {
    ...original,
    decideToolUse: (...args: Parameters<typeof original.decideToolUse>) => {
      if (boom.on) throw new TypeError("boom: secret internal detail");
      return original.decideToolUse(...args);
    },
  };
});

const fx = sessionFixture();

async function gates() {
  const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()] }));
  const log = { info: vi.fn(), error: vi.fn() };
  fx.service(claude.runQuery, { log }).start(fx.review);
  await fx.settle();
  const options = claude.turns[0]?.options;
  const hook: HookCallback | undefined = options?.hooks?.PreToolUse?.[0]?.hooks[0];
  const canUseTool = options?.canUseTool;
  if (!hook || !canUseTool) throw new Error("no gate");
  const input = { command: "git status" };
  return {
    log,
    viaHook: () =>
      hook(
        {
          hook_event_name: "PreToolUse",
          tool_name: "Bash",
          tool_input: input,
          tool_use_id: "t",
          session_id: "s",
          transcript_path: "",
          cwd: fx.dir,
        },
        "t",
        { signal: new AbortController().signal },
      ),
    viaCanUseTool: () =>
      canUseTool("Bash", input, {
        signal: new AbortController().signal,
        toolUseID: "t",
        requestId: "r",
      }),
  };
}

describe("the permission gate fails closed", () => {
  it("still allows a read-only command when nothing throws", async () => {
    boom.on = false;
    const { viaHook } = await gates();
    expect(await viaHook()).toMatchObject({
      hookSpecificOutput: { permissionDecision: "allow" },
    });
  });

  it("denies, with a generic reason, and logs when the decision throws in the hook", async () => {
    const { viaHook, log } = await gates();
    boom.on = true;
    try {
      expect(await viaHook()).toEqual({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: expect.not.stringContaining("secret"),
        },
      });
      expect(log.error).toHaveBeenCalledOnce();
    } finally {
      boom.on = false;
    }
  });

  it("denies, with a generic reason, and logs when the decision throws in canUseTool", async () => {
    const { viaCanUseTool, log } = await gates();
    boom.on = true;
    try {
      expect(await viaCanUseTool()).toEqual({
        behavior: "deny",
        message: expect.not.stringContaining("secret"),
      });
      expect(log.error).toHaveBeenCalledOnce();
    } finally {
      boom.on = false;
    }
  });
});
