import { z } from "zod";

/** Error codes the main process returns. `AppErrorSchema.code` stays a plain string on purpose. */
export const AppErrorCodeSchema = z.enum([
  "invalid_request",
  "unknown_channel",
  "untrusted_sender",
  "internal",
  "invalid_path",
  "path_not_found",
  "path_not_accessible",
  "not_a_directory",
  "not_a_git_repo",
  "outside_repository",
  "git_unavailable",
  "project_exists",
  "project_not_found",
  "invalid_source",
  "pr_repo_mismatch",
  "gh_unavailable",
  "gh_failed",
  "branch_not_found",
  "base_not_found",
  "fetch_failed",
  "local_changes",
  "checkout_busy",
  "checkout_failed",
  "trust_cancelled",
  "review_not_found",
  "project_has_reviews",
  "ignored_files_at_risk",
  "review_busy",
  "claude_unavailable",
  "finding_not_found",
  "file_not_found",
  "editor_not_found",
  "editor_failed",
  "approval_not_found",
  "file_not_in_changes",
  "pr_moved",
  "already_posted",
  "post_uncertain",
  "no_pull_request",
  "invalid_url",
]);
export type AppErrorCode = z.infer<typeof AppErrorCodeSchema>;

export const AppErrorSchema = z.object({ code: z.string(), message: z.string() });
export type AppError = z.infer<typeof AppErrorSchema>;

/**
 * Electron passes only an error's message across IPC, so handlers never throw to the renderer:
 * every call resolves with this envelope instead.
 */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: AppError };
