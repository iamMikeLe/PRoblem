import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { opendir } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { AppFailure } from "../errors.ts";
import { runGit } from "./repo.ts";

/**
 * Checks of `.git` before PRoblem runs git in a folder Claude could write to (issue #47). An
 * approved command can overwrite the worktree's `.git` file, or write `.git/commondir`, and git
 * then reads its config from a folder the review controls: a `filter.*.smudge` or `fsmonitor`
 * there is a program that runs outside the sandbox. The review sandbox denies these writes
 * (`reviewSandbox`); these checks are the second line.
 */

function refuse(what: string): never {
  throw new AppFailure(
    "checkout_failed",
    `Refusing to run git in this folder: ${what}. Something changed its .git; close the review.`,
  );
}

function isInside(parent: string, path: string): boolean {
  const rel = relative(parent, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** The folder a `.git` file points at (`gitdir: <path>`), as a real path. */
function pointerTarget(folder: string, file: string): string {
  const match = /^gitdir: (.+?)\r?\n?$/.exec(readFileSync(file, "utf8"));
  if (!match?.[1]) return refuse("its .git file is not a gitdir pointer");
  try {
    return realpathSync(resolve(folder, match[1]));
  } catch {
    return refuse("its .git file points at a folder that does not exist");
  }
}

const exists = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * What a project folder's `.git/config.worktree` looked like when a review started: a hash of its
 * content, or `"absent"`. `git sparse-checkout` writes that file legitimately, so only a change
 * since then counts as a redirect. `undefined` for a folder whose `.git` is not a folder.
 */
export function worktreeConfigFingerprint(folder: string): string | undefined {
  const dotGit = join(folder, ".git");
  try {
    if (!lstatSync(dotGit).isDirectory()) return undefined;
    const file = join(dotGit, "config.worktree");
    if (!exists(file)) return "absent";
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  } catch {
    return undefined;
  }
}

/**
 * A project folder (where reviews run in place, and where git fetches for every review). A normal
 * repository has a `.git` folder without `commondir`, and a `config.worktree` that is the same as
 * when the review started (`expectedWorktreeConfig`; without a record, e.g. after a restart, the
 * file is accepted). A folder that is itself a linked worktree has a `.git` file pointing outside.
 */
export function assertPlainProjectFolder(folder: string, expectedWorktreeConfig?: string): void {
  const dotGit = join(folder, ".git");
  // Without it git would search the parent folders for a repository.
  if (!exists(dotGit)) refuse("it has no .git");
  const stat = lstatSync(dotGit);
  if (stat.isSymbolicLink()) refuse("its .git is a symbolic link");
  if (stat.isDirectory()) {
    if (exists(join(dotGit, "commondir"))) refuse(".git/commondir exists");
    const now = worktreeConfigFingerprint(folder);
    if (expectedWorktreeConfig !== undefined && now !== expectedWorktreeConfig) {
      refuse(".git/config.worktree changed");
    }
    return;
  }
  if (isInside(realpathSync(folder), pointerTarget(folder, dotGit))) {
    refuse("its .git file points inside the folder");
  }
}

/**
 * The worktree PRoblem made with `git worktree add`: its `.git` file must be a plain file that
 * points at exactly `<project's git dir>/worktrees/<folder name>`, which only git (outside the
 * sandbox) writes.
 */
export async function assertWorktreePointer(root: string, workdir: string): Promise<void> {
  const dotGit = join(workdir, ".git");
  if (!exists(dotGit)) return refuse("it has no .git");
  const stat = lstatSync(dotGit);
  if (!stat.isFile()) return refuse("its .git is not a file");
  // A hard link would let a write elsewhere change this file.
  if (stat.nlink > 1) return refuse("its .git file has other links");
  const common = await runGit(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    noHooks: true,
  });
  const expected = join(realpathSync(common), "worktrees", basename(workdir));
  if (pointerTarget(workdir, dotGit) !== expected) {
    refuse("its .git file no longer points at the project's repository");
  }
}

/**
 * A review folder made from a commit has no `.git` below its top level (git cannot commit one, and
 * submodules are not checked out). A nested one, in any case, was planted: git would treat the
 * folder as another repository. `node_modules` is skipped. Fails closed: a folder that cannot be
 * read, or more than `limit` entries (Claude can create both), refuses. Asynchronous: it walks the
 * whole folder, so run it once per refresh, not on every click.
 */
export async function assertNoNestedGit(folder: string, limit = 250_000): Promise<void> {
  const pending = [folder];
  let seen = 0;
  for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
    try {
      for await (const entry of await opendir(dir)) {
        if (++seen > limit) return refuse("it has too many entries to check for a nested .git");
        const isGit = entry.name.toLowerCase() === ".git";
        if (isGit && dir !== folder) {
          return refuse(`${relative(folder, join(dir, entry.name))} was created`);
        }
        if (isGit || entry.name === "node_modules" || !entry.isDirectory()) continue;
        pending.push(join(dir, entry.name));
      }
    } catch (error) {
      if (error instanceof AppFailure) throw error;
      return refuse(`${relative(folder, dir) || "its folder"} cannot be read`);
    }
  }
}
