import { join } from "node:path";
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import type { Review } from "@problem/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reviewEnv } from "../../../src/main/claude/sessions.ts";
import { fakeClaude, sdk, sessionFixture } from "./sessionHarness.ts";

const fx = sessionFixture();
const { addReview, service, entries, status, settle } = fx;

describe("session service options", () => {
  let dir: string;
  let review: Review;

  beforeEach(() => {
    ({ dir, review } = fx);
  });

  it("runs every turn behind the gate: own tools, no project settings, only the app's MCP server", async () => {
    const claude = fakeClaude(() => ({ messages: [sdk.init(), sdk.success()] }));
    service(claude.runQuery).start(review);
    await settle();

    const options = claude.turns[0]?.options;
    expect(options).toMatchObject({
      cwd: dir,
      pathToClaudeCodeExecutable: "/usr/local/bin/claude",
      tools: ["Read", "Grep", "Glob", "Bash", "Edit", "Write", "WebFetch", "WebSearch"],
      permissionMode: "default",
      settingSources: ["user"],
      strictMcpConfig: true,
      settings: { disableAllHooks: false },
      sandbox: {
        enabled: true,
        failIfUnavailable: true,
        autoAllowBashIfSandboxed: false,
        allowUnsandboxedCommands: false,
        network: { allowedDomains: [], strictAllowlist: true },
      },
    });
    // No write to any .git under the review's folder (issue #47).
    const spellings = [".git", ".giT", ".gIt", ".gIT", ".Git", ".GiT", ".GIt", ".GIT"];
    expect(options?.sandbox?.filesystem?.denyWrite).toEqual(
      spellings.flatMap((name) => [join(dir, name), join(dir, "**", name)]),
    );
    expect(Object.keys(options?.mcpServers ?? {})).toEqual(["problem"]);
    expect(options?.mcpServers?.problem).toMatchObject({ type: "sdk", name: "problem" });
    expect(options?.env?.GIT_LFS_SKIP_SMUDGE).toBe("1");

    const gate: HookCallback | undefined = options?.hooks?.PreToolUse?.[0]?.hooks[0];
    if (!gate) throw new Error("no PreToolUse hook");
    const ask = (tool_name: string, tool_input: unknown) =>
      gate(
        {
          hook_event_name: "PreToolUse",
          tool_name,
          tool_input,
          tool_use_id: "t",
          session_id: "s",
          transcript_path: "",
          cwd: dir,
        },
        "t",
        { signal: new AbortController().signal },
      );
    expect(await ask("Bash", { command: "git log --oneline" })).toMatchObject({
      hookSpecificOutput: {
        permissionDecision: "allow",
        updatedInput: { command: `git -C '${dir}' log --no-ext-diff --no-textconv --oneline` },
      },
    });
    expect(await ask("Bash", { command: "rm -rf ." })).toMatchObject({
      hookSpecificOutput: { permissionDecision: "ask" },
    });
    expect(await ask("mcp__problem__report_findings", { add: [] })).toMatchObject({
      hookSpecificOutput: { permissionDecision: "allow" },
    });
    expect(await ask("mcp__other__report_findings", {})).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny" },
    });
    expect(await ask("Write", { file_path: "/etc/x", content: "" })).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny" },
    });
    // A prompt that reaches canUseTool is decided by the gate again: refused calls never show a card.
    expect(
      await options?.canUseTool?.(
        "Edit",
        { file_path: "/etc/hosts" },
        { signal: new AbortController().signal, toolUseID: "t", requestId: "r" },
      ),
    ).toMatchObject({ behavior: "deny" });
    expect(options?.systemPrompt).toMatchObject({
      append: expect.stringContaining("Fix mode is off"),
    });
  });

  it("stops a turn in which a tool ran without passing the gate", async () => {
    const script = (noHook: boolean) => () => ({
      noHook,
      messages: [
        sdk.init(),
        sdk.toolUse("t1", "Bash", { command: "git status" }),
        sdk.toolResult("t1", "clean"),
        sdk.success(),
      ],
    });
    const guarded = fakeClaude(script(false));
    service(guarded.runQuery).start(review);
    await settle();
    expect(status()).toBe("idle");

    const other = addReview("r2");
    const bypassed = fakeClaude(script(true));
    const sessions = service(bypassed.runQuery);
    sessions.start(other);
    await vi.waitFor(() => expect(status(other.id)).toBe("failed"));
    expect(entries(sessions, other.id).at(-1)).toMatchObject({
      kind: "turn-end",
      outcome: "error",
      message: expect.stringContaining("without PRoblem's permission check"),
    });
  });

  it("gives Claude a git environment without inherited GIT_ variables and without LFS downloads", () => {
    expect(reviewEnv({ PATH: "/usr/bin", GIT_DIR: "/elsewhere", GIT_CONFIG_GLOBAL: "/x" })).toEqual(
      {
        PATH: "/usr/bin",
        GIT_LFS_SKIP_SMUDGE: "1",
        GIT_TERMINAL_PROMPT: "0",
        CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1",
      },
    );
  });

  it("passes Claude only the variables it needs, not inherited secrets", () => {
    const env = reviewEnv({
      PATH: "/usr/bin",
      HOME: "/home/me",
      LANG: "en_US.UTF-8",
      LC_ALL: "C",
      HTTPS_PROXY: "http://proxy:8080",
      https_proxy: "http://proxy:8080",
      ANTHROPIC_API_KEY: "sk-ant-x",
      CLAUDE_CONFIG_DIR: "/cfg",
      GH_TOKEN: "ghp_x",
      GITHUB_TOKEN: "ghp_y",
      AWS_SECRET_ACCESS_KEY: "aws",
      NPM_TOKEN: "npm",
      GIT_DIR: "/elsewhere",
    });
    expect(env).toMatchObject({
      PATH: "/usr/bin",
      HOME: "/home/me",
      LANG: "en_US.UTF-8",
      LC_ALL: "C",
      HTTPS_PROXY: "http://proxy:8080",
      https_proxy: "http://proxy:8080",
      ANTHROPIC_API_KEY: "sk-ant-x",
      CLAUDE_CONFIG_DIR: "/cfg",
      GIT_LFS_SKIP_SMUDGE: "1",
      GIT_TERMINAL_PROMPT: "0",
    });
    for (const key of [
      "GH_TOKEN",
      "GITHUB_TOKEN",
      "AWS_SECRET_ACCESS_KEY",
      "NPM_TOKEN",
      "GIT_DIR",
    ]) {
      expect(env).not.toHaveProperty(key);
    }
  });

  it("always turns on Claude Code's scrubbing of credentials from child processes", () => {
    expect(reviewEnv({}).CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe("1");
    expect(
      reviewEnv({ CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "0" }).CLAUDE_CODE_SUBPROCESS_ENV_SCRUB,
    ).toBe("1");
  });

  it("drops Claude Code variables that change how it runs, and keeps SSL_CERT_FILE", () => {
    const env = reviewEnv({
      CLAUDE_CODE_ENTRYPOINT: "cli",
      CLAUDE_CODE_SHELL_PREFIX: "x",
      CLAUDE_CODE_SANDBOXED: "1",
      CLAUDE_CODE_SSE_PORT: "1234",
      SSL_CERT_FILE: "/ca.pem",
    });
    for (const key of [
      "CLAUDE_CODE_ENTRYPOINT",
      "CLAUDE_CODE_SHELL_PREFIX",
      "CLAUDE_CODE_SANDBOXED",
      "CLAUDE_CODE_SSE_PORT",
    ]) {
      expect(env).not.toHaveProperty(key);
    }
    expect(env.SSL_CERT_FILE).toBe("/ca.pem");
  });
});
