import type { Options } from "@anthropic-ai/claude-agent-sdk";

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
]);
const ALLOWED_PREFIXES = ["LC_", "ANTHROPIC_", "CLAUDE_"];

/**
 * Environment of the Claude process (and the commands it runs), built from an allowlist so a
 * token in the shell that started the app (`GH_TOKEN`, `AWS_*`, ...) never reaches Claude's
 * context. No `GIT_*` variable gets through (they could point git at another repository or
 * config), and Git LFS downloads from servers a pull request names in `.lfsconfig` are off.
 */
export function reviewEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (ALLOWED_ENV.has(key) || ALLOWED_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      clean[key] = value;
    }
  }
  return { ...clean, GIT_LFS_SKIP_SMUDGE: "1", GIT_TERMINAL_PROMPT: "0" };
}

/** The sandbox every Bash command of a review runs in. */
export const REVIEW_SANDBOX = {
  enabled: true,
  // Refuse to run rather than silently run commands unsandboxed.
  failIfUnavailable: true,
  // Sandboxed or not, a command still needs the gate's approval.
  autoAllowBashIfSandboxed: false,
  // Claude cannot ask for a command to run outside the sandbox.
  allowUnsandboxedCommands: false,
  network: { allowedDomains: [], strictAllowlist: true },
} as const satisfies NonNullable<Options["sandbox"]>;
