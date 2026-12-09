import { join } from "node:path";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { AppFailure } from "../errors.ts";

const ALLOWED_ENV = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "TERM",
  "LANG",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
]);
const ALLOWED_PREFIXES = ["LC_", "ANTHROPIC_", "CLAUDE_"];
// Match a prefix but change how Claude Code runs; they could be inherited from a Claude Code
// session that started the app.
const DROPPED_ENV = new Set([
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SHELL_PREFIX",
  "CLAUDE_CODE_SANDBOXED",
  "CLAUDE_CODE_SSE_PORT",
]);

/**
 * Environment of the Claude process (and the commands it runs), built from an allowlist so a
 * token in the shell that started the app (`GH_TOKEN`, `AWS_*`, ...) never reaches Claude's
 * context. No `GIT_*` variable gets through (they could point git at another repository or
 * config), and Git LFS downloads from servers a pull request names in `.lfsconfig` are off.
 */
export function reviewEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || DROPPED_ENV.has(key)) continue;
    if (ALLOWED_ENV.has(key) || ALLOWED_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      clean[key] = value;
    }
  }
  return {
    ...clean,
    GIT_LFS_SKIP_SMUDGE: "1",
    GIT_TERMINAL_PROMPT: "0",
    // Claude Code keeps its own credentials but removes ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN
    // and the like from the environment of the commands it runs.
    CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1",
  };
}

/**
 * `[ ] * ? { }` in the folder's path would turn the `denyWrite` entries below into patterns that
 * no longer match its `.git`, and the sandbox's escaping rules are not confirmed: refuse such
 * folders instead.
 */
export function assertSandboxablePath(folder: string): void {
  if (/[[\]*?{}]/.test(folder)) {
    throw new AppFailure(
      "invalid_path",
      `Reviews cannot run in ${folder}: the sandbox cannot protect a folder whose path has any of [ ] * ? { }. Move the project, then try again.`,
    );
  }
}

/**
 * Every upper/lower-case spelling of `.git`. A case-insensitive volume (macOS default, Windows)
 * opens `.GiT` as `.git`, and the sandbox's deny paths are literal, so each spelling is listed.
 */
const DOT_GIT_SPELLINGS = [".git", ".giT", ".gIt", ".gIT", ".Git", ".GiT", ".GIt", ".GIT"] as const;

/**
 * The sandbox every Bash command of a review runs in. Besides what Claude Code protects itself
 * (`.git/hooks`, `.git/config`), writes to any `.git` under the review's folder are denied: on macOS
 * the worktree's `.git` file, `.git/commondir` and a planted `sub/.git` are otherwise writable, and
 * git would then read its config from a folder the review controls (ADR 0016, issue #47).
 */
export function reviewSandbox(workdir: string) {
  // Also for reviews that started before this check existed.
  assertSandboxablePath(workdir);
  return {
    enabled: true,
    // Refuse to run rather than silently run commands unsandboxed.
    failIfUnavailable: true,
    // Sandboxed or not, a command still needs the gate's approval.
    autoAllowBashIfSandboxed: false,
    // Claude cannot ask for a command to run outside the sandbox.
    allowUnsandboxedCommands: false,
    network: { allowedDomains: [], strictAllowlist: true },
    filesystem: {
      denyWrite: DOT_GIT_SPELLINGS.flatMap((name) => [
        join(workdir, name),
        join(workdir, "**", name),
      ]),
    },
  } as const satisfies NonNullable<Options["sandbox"]>;
}
