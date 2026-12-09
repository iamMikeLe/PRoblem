import { lstat } from "node:fs/promises";
import { AppFailure } from "../errors.ts";
import { GitCommandError, type GitRepo, runGit } from "./repo.ts";

const CHECKOUT_TIMEOUT_MS = 120_000;

/** True when tracked files have uncommitted changes (untracked files do not block a checkout). */
export async function hasLocalChanges(root: GitRepo): Promise<boolean> {
  // Runs in code under review (a worktree, or the project folder): no hooks, no fsmonitor.
  const out = await runGit(
    root,
    [
      "status",
      "--porcelain",
      "--untracked-files=no",
      // A `sub/.git` planted by a review turns a folder into a submodule git would enter.
      "--ignore-submodules=all",
    ],
    {
      noHooks: true,
    },
  );
  return out.trim() !== "";
}

/** The checked-out branch, or `undefined` on a detached HEAD. */
export async function currentBranch(root: GitRepo): Promise<string | undefined> {
  try {
    return await runGit(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  } catch (error) {
    if (error instanceof GitCommandError) return undefined;
    throw error;
  }
}

function checkoutFailure(action: string, error: unknown): never {
  if (!(error instanceof GitCommandError)) throw error;
  throw new AppFailure("checkout_failed", `${action} failed: ${error.stderr || error.message}`, {
    cause: error,
  });
}

/**
 * Creates a worktree at `dir` with `sha` checked out on a detached HEAD, so no branch is created
 * and none can be "already checked out" elsewhere. Hooks are disabled (see `RunGitOptions`).
 */
export async function addWorktree(root: GitRepo, dir: string, sha: string): Promise<void> {
  try {
    // Absolute pointers: PRoblem checks them against the recorded dirs (`useRelativePaths` in the
    // user's config would write relative ones).
    await runGit(
      root,
      [
        "-c",
        "worktree.useRelativePaths=false",
        "worktree",
        "add",
        "--detach",
        "--quiet",
        "--end-of-options",
        dir,
        sha,
      ],
      {
        timeoutMs: CHECKOUT_TIMEOUT_MS,
        noHooks: true,
      },
    );
  } catch (error) {
    checkoutFailure("Creating the worktree", error);
  }
}

/**
 * Tracked files of `sha` that are ignored, untracked files in the work tree today (a local
 * `.env`, build output). `git checkout` overwrites ignored files without asking, and switching
 * back afterwards deletes them, so an in-place checkout must not touch any of these.
 */
export async function ignoredFilesOverwrittenBy(root: GitRepo, sha: string): Promise<string[]> {
  const ignored = (
    await runGit(
      root,
      ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"],
      { noHooks: true },
    )
  )
    .split("\0")
    .filter(Boolean);
  if (ignored.length === 0) return [];
  const tracked = (
    await runGit(root, ["ls-tree", "-r", "-z", "--name-only", "--end-of-options", sha], {
      noHooks: true,
    })
  )
    .split("\0")
    .filter(Boolean);
  // `--directory` lists a fully ignored folder once, with a trailing slash.
  return tracked.filter((path) =>
    ignored.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry)),
  );
}

/** Removes a worktree the app created. Already-deleted folders are pruned instead. */
export async function removeWorktree(root: GitRepo, dir: string): Promise<void> {
  try {
    await runGit(root, ["worktree", "remove", "--force", "--force", "--end-of-options", dir], {
      noHooks: true,
    });
  } catch (error) {
    if (!(error instanceof GitCommandError)) throw error;
    // The folder may already be gone (deleted by hand); drop git's record of it.
    await runGit(root, ["worktree", "prune"]);
  }
}

/** Whether anything is still at `path` (a failed check counts as yes). */
export async function stillThere(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ENOENT");
  }
}

/** Re-links a worktree whose folder was moved (both git's record and the folder's `.git` file). */
export async function repairWorktree(root: GitRepo, dir: string): Promise<void> {
  await runGit(root, ["worktree", "repair", "--end-of-options", dir], {
    noHooks: true,
    unattended: true,
  });
}

/** Checks out `target` (a SHA to detach at, or a branch to return to) in the project checkout. */
export async function checkout(
  root: GitRepo,
  target: { sha: string } | { branch: string },
): Promise<void> {
  const args =
    "sha" in target
      ? ["checkout", "--detach", "--quiet", target.sha]
      : ["checkout", "--quiet", target.branch, "--"];
  // `checkout` predates `--end-of-options` in older gits: refuse anything git could read as an option.
  if ("branch" in target && target.branch.startsWith("-")) {
    throw new AppFailure("checkout_failed", `Refusing to check out "${target.branch}"`);
  }
  try {
    await runGit(root, args, { timeoutMs: CHECKOUT_TIMEOUT_MS, noHooks: true });
  } catch (error) {
    checkoutFailure("Checkout", error);
  }
}
