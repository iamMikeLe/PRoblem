import type { Options } from "@anthropic-ai/claude-agent-sdk";

/**
 * Environment of the Claude process (and the git commands it runs): no inherited `GIT_*`
 * variables (which could point git at another repository or config), and no Git LFS downloads
 * from servers a pull request names in `.lfsconfig`.
 */
export function reviewEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && !key.startsWith("GIT_")) clean[key] = value;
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
