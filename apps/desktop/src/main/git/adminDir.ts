import { lstatSync, readdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { exists, fileHash, followPointer, readRegular, refuse } from "./safeRead.ts";

/** Most entries one registration may hold (`logs/` and `info/` are small). */
const MAX_ENTRIES = 500;

/** What PRoblem knows about a worktree it made, to hold its registration against. */
export interface OwnWorktree {
  /** The common dir the registration lives in. */
  commonDir: string;
  /** The review's folder: its `.git` file is what `gitdir` must name. */
  workdir: string;
  /** The recorded hash of `config.worktree` (or `"absent"`), when there is one. */
  worktreeConfig: string | null;
}

/** Every entry under `dir` is a plain folder or a file with one link. */
function assertPlainTree(dir: string, root: string, seen = { n: 0 }): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    refuse("its worktree's registration cannot be read");
  }
  for (const name of names) {
    if (++seen.n > MAX_ENTRIES) refuse("its worktree's registration has too many entries");
    const path = join(dir, name);
    // Something that came and went (`index.lock`) is not there to judge.
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) continue;
    if (stat.isDirectory()) {
      // A worktree's own `modules/` holds the git dirs of its submodules: PRoblem never makes one.
      if (dir === root && name === "modules") refuse("its worktree's registration has modules");
      assertPlainTree(path, root, seen);
    } else if (!stat.isFile() || stat.nlink > 1) {
      refuse(`${name} in its worktree's registration is a link or has other links`);
    }
  }
}

/**
 * A worktree registration PRoblem made (`<common dir>/worktrees/<review id>`) must still be what
 * `git worktree add` wrote: a real folder with plain files, `commondir` leading to the recorded
 * common dir, `gitdir` naming the review folder's `.git`, no submodule git dirs, and the recorded
 * `config.worktree`. `HEAD`, `index`, `logs/` and `info/sparse-checkout` change freely. It lies
 * inside the project's `.git`, which an in-place review could have written.
 */
export function assertOwnAdminDir(
  dir: string,
  own: OwnWorktree,
  { ignoreGitdir = false }: { ignoreGitdir?: boolean } = {},
): void {
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    refuse("its worktree's registration is not a folder");
  }
  assertPlainTree(dir, dir);
  const commonFile = join(dir, "commondir");
  if (!exists(commonFile)) refuse("its worktree's registration has no commondir");
  // Exactly what `git worktree add` writes: no other spelling (a `link/..` would lead elsewhere).
  if (readRegular(commonFile, "commondir").toString("utf8").replace(/\n$/, "") !== "../..") {
    refuse("its worktree's commondir was rewritten");
  }
  if (followPointer(dir, "../..") !== own.commonDir) {
    refuse("its worktree's commondir leads elsewhere");
  }
  const gitdirFile = join(dir, "gitdir");
  // A review folder that moved: git's own `gitdir` still names the old place until it is repaired.
  if (ignoreGitdir) {
    assertConfigWorktree(dir, own);
    return;
  }
  if (!exists(gitdirFile)) refuse("its worktree's registration has no gitdir");
  // Absolute as PRoblem makes it; a relative one (`worktree.useRelativePaths`) must lead there.
  const gitdir = readRegular(gitdirFile, "gitdir").toString("utf8").replace(/\n$/, "");
  const names = isAbsolute(gitdir)
    ? gitdir === join(own.workdir, ".git")
    : followPointer(dir, gitdir) === join(own.workdir, ".git");
  if (!names) refuse("its worktree's gitdir names another folder");
  assertConfigWorktree(dir, own);
}

function assertConfigWorktree(dir: string, own: OwnWorktree): void {
  if (
    own.worktreeConfig &&
    fileHash(join(dir, "config.worktree"), "config.worktree") !== own.worktreeConfig
  ) {
    refuse("its worktree's config.worktree changed");
  }
}
