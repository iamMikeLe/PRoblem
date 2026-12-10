import { lstatSync, realpathSync } from "node:fs";
import { opendir } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { AppFailure } from "../errors.ts";
import { assertOwnAdminDir } from "./adminDir.ts";
import { isDotGitName } from "./dotGit.ts";
import { gitTreeListing, listingFingerprint } from "./gitTree.ts";
import { describeListingChange } from "./listingDiff.ts";
import { exists, fileHash, followPointer, readRegular, refuse } from "./safeRead.ts";

/**
 * Checks of `.git` before PRoblem runs git in a folder Claude could write to (issue #47). An
 * approved command can overwrite the worktree's `.git` file, or write `.git/commondir`, and git
 * then reads its config from a folder the review controls: a `filter.*.smudge` or `fsmonitor`
 * there is a program that runs outside the sandbox. The review sandbox denies these writes
 * (`reviewSandbox`); these checks are the second line, behind the recorded git dirs (ADR 0021).
 */

function isInside(parent: string, path: string): boolean {
  const rel = relative(parent, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** The folder a `.git` file points at (`gitdir: <path>`), as a real path. */
function pointerTarget(folder: string, file: string): string {
  const match = /^gitdir: (.+?)\r?\n?$/.exec(readRegular(file, "its .git file").toString("utf8"));
  if (!match?.[1]) return refuse("its .git file is not a gitdir pointer");
  return followPointer(folder, match[1]);
}

/**
 * What a project folder's `.git/config.worktree` looked like when a review started: a hash of its
 * content, or `"absent"`. `git sparse-checkout` writes that file legitimately, so only a change
 * since then counts as a redirect. `undefined` for a folder whose `.git` is not a folder.
 */
export function worktreeConfigFingerprint(folder: string): string | undefined {
  const dotGit = join(folder, ".git");
  try {
    if (!lstatSync(dotGit).isDirectory()) return undefined;
  } catch {
    return undefined;
  }
  return fileHash(join(dotGit, "config.worktree"), ".git/config.worktree");
}

/**
 * Who a git dir is: its device and inode, so a `.git` renamed away and replaced by a copy (same
 * path, other folder) is noticed. A symbolic link or a non-folder refuses.
 */
export function gitDirIdentity(gitDir: string): string {
  const stat = lstatSync(gitDir, { bigint: true, throwIfNoEntry: false });
  if (!stat?.isDirectory()) return refuse("its git dir is not a folder");
  return `${stat.dev}:${stat.ino}`;
}

/**
 * Every config-bearing file under the common dir, hashed (see `gitTreeListing`), leaving out the
 * registrations in `skip` (PRoblem's own isolated reviews). The listing is kept next to its hash
 * so a later mismatch can say which file changed.
 */
export function gitFilesListing(commonDir: string, skip?: ReadonlySet<string>): string[] {
  return gitTreeListing(commonDir, skip);
}

export { listingFingerprint };

/**
 * The `config.worktree` of a worktree's own git dir (`<common>/worktrees/<name>`): hash or
 * `"absent"`. It lies outside the review's folder, so it never changes legitimately.
 */
export function gitDirConfigWorktree(gitDir: string): string {
  return fileHash(join(gitDir, "config.worktree"), "the worktree's config.worktree");
}

/** What a folder's `.git` leads to today: its own `.git` folder, or the target of its `.git` file. */
function folderGitDir(folder: string): string {
  const dotGit = join(folder, ".git");
  const stat = lstatSync(dotGit, { throwIfNoEntry: false });
  if (!stat) return refuse("it has no .git");
  if (stat.isSymbolicLink()) return refuse("its .git is a symbolic link");
  return stat.isDirectory()
    ? join(realpathSync.native(folder), ".git")
    : pointerTarget(folder, dotGit);
}

/**
 * What git reported for a folder (`rev-parse`) must be what the checks saw: a `.git` folder is its
 * own git dir and common dir; a `.git` file's target is the git dir.
 */
export function assertDirsMatchFolder(
  folder: string,
  dirs: { gitDir: string; commonDir: string },
): void {
  const leads = folderGitDir(folder);
  const own = lstatSync(join(folder, ".git")).isDirectory();
  // A linked worktree's git dir names its common dir in `commondir` (relative to itself).
  const commonFile = join(leads, "commondir");
  let common = leads;
  if (!own && exists(commonFile)) {
    common = followPointer(
      leads,
      readRegular(commonFile, "commondir")
        .toString("utf8")
        .replace(/[\r\n]+$/, ""),
    );
  }
  if (dirs.gitDir !== leads || dirs.commonDir !== common) {
    refuse("git found another repository than its .git leads to");
  }
}

/** The recorded identity of an in-place review's git dir and config files, when it has one. */
export function assertRecordedIdentity(
  record: {
    gitDir: string;
    commonDir: string;
    ident?: string | null;
    files?: string | null;
    /** The listing `files` is the hash of, to name what changed. */
    filesList?: string[] | null;
  },
  skip?: ReadonlySet<string>,
): void {
  if (record.ident && gitDirIdentity(record.gitDir) !== record.ident) {
    refuse("its git dir was replaced");
  }
  if (record.files) {
    const now = gitFilesListing(record.commonDir, skip);
    if (listingFingerprint(now) !== record.files) {
      const what = record.filesList ? describeListingChange(record.filesList, now) : "";
      refuse(
        `a config or attributes file in the repository's git dir changed${what ? ` (${what})` : ""}`,
      );
    }
  }
}

/**
 * A project folder (where reviews run in place, and where git fetches for every review). A normal
 * repository has a `.git` folder without `commondir`, and a `config.worktree` that is the same as
 * when the review started (`expectedWorktreeConfig`). A folder that is itself a linked worktree has
 * a `.git` file pointing at its own registration in the repository, and a submodule or a
 * `--separate-git-dir` repository one at its git dir. What a `.git` file may point at is not
 * judged here: the folder is compared with the git dir recorded when the project was added
 * (`expectedGitDir`), which must still be exactly where it leads.
 */
export function assertPlainProjectFolder(
  folder: string,
  expectedWorktreeConfig?: string,
  expectedGitDir?: string,
): void {
  const dotGit = join(folder, ".git");
  // Without it git would search the parent folders for a repository.
  if (!exists(dotGit)) refuse("it has no .git");
  const stat = lstatSync(dotGit);
  if (stat.isSymbolicLink()) refuse("its .git is a symbolic link");
  const real = realpathSync.native(folder);
  if (stat.isDirectory()) {
    if (exists(join(dotGit, "commondir"))) refuse(".git/commondir exists");
    const now = worktreeConfigFingerprint(folder);
    if (expectedWorktreeConfig !== undefined && now !== expectedWorktreeConfig) {
      refuse(".git/config.worktree changed");
    }
    if (expectedGitDir !== undefined && join(real, ".git") !== expectedGitDir) {
      refuse("its .git is not the one it was trusted with");
    }
    return;
  }
  const target = pointerTarget(folder, dotGit);
  if (isInside(real, target)) refuse("its .git file points inside the folder");
  if (expectedGitDir !== undefined && target !== expectedGitDir) {
    refuse("its .git file no longer points at the repository it was trusted with");
  }
}

/**
 * The worktree PRoblem made with `git worktree add`: its `.git` file must be a plain file that
 * points at exactly the git dir recorded when the review started. A safety net: PRoblem's git
 * runs on the recorded dirs and never reads this file. Synchronous, no git call.
 */
export function assertWorktreePointer(
  workdir: string,
  recordedGitDir: string,
  recordedConfigWorktree?: string | null,
  commonDir?: string,
): void {
  const dotGit = join(workdir, ".git");
  if (!exists(dotGit)) refuse("it has no .git");
  const stat = lstatSync(dotGit);
  if (!stat.isFile()) refuse("its .git is not a file");
  // A hard link would let a write elsewhere change this file.
  if (stat.nlink > 1) refuse("its .git file has other links");
  if (pointerTarget(workdir, dotGit) !== recordedGitDir) {
    refuse("its .git file no longer points at the project's repository");
  }
  if (recordedConfigWorktree && gitDirConfigWorktree(recordedGitDir) !== recordedConfigWorktree) {
    refuse("its worktree's config.worktree changed");
  }
  // The registration in the repository's `.git` (which an in-place review could have written).
  if (commonDir) {
    assertOwnAdminDir(recordedGitDir, {
      commonDir,
      workdir,
      worktreeConfig: recordedConfigWorktree ?? null,
    });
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
        // Only the folder's own `.git` is expected; `.git.`, `GIT~1` and the like are other
        // folders here, and a `.git` is checked for below them too.
        const own = dir === folder && entry.name.toLowerCase() === ".git";
        if (isDotGitName(entry.name) && !own) {
          return refuse(`${relative(folder, join(dir, entry.name))} was created`);
        }
        if (own || entry.name === "node_modules" || !entry.isDirectory()) continue;
        pending.push(join(dir, entry.name));
      }
    } catch (error) {
      if (error instanceof AppFailure) throw error;
      return refuse(`${relative(folder, dir) || "its folder"} cannot be read`);
    }
  }
}
