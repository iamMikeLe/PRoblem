import { lstatSync, readdirSync, readlinkSync } from "node:fs";
import { join, relative } from "node:path";
import { exists, readRegular, refuse, sha256 } from "./safeRead.ts";

/**
 * Files git reads settings, filters, attributes and pointers from, inside a git dir. `commondir`
 * and `gitdir` are the pointers of a linked worktree's registration.
 */
const CONFIG_FILES = [
  "config",
  "config.worktree",
  join("info", "attributes"),
  "commondir",
  "gitdir",
] as const;
/** Most git dirs a walk visits: a folder with more is not looked at, it refuses. */
const MAX_GIT_DIRS = 2000;
/** Most folders the walk enters under `worktrees/` and `modules/`, git dirs or not. */
export const MAX_DIRS = 5000;
/** Most entries in one `hooks/` folder. */
const MAX_HOOKS = 500;

function listDir(path: string, what: string): string[] {
  try {
    return readdirSync(path).sort();
  } catch {
    return refuse(`${what} cannot be read`);
  }
}

const isDir = (path: string): boolean =>
  lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

interface Found {
  path: string;
  /** A repository's own git dir or a submodule's: it has `hooks/` (a worktree's registration has none). */
  hooks: boolean;
}

/**
 * The git dirs under `gitDir` whose config git reads: the git dir itself, `worktrees/*` and
 * `modules/**` (a submodule's git dir has a `HEAD`; a folder without one only groups module names).
 * Their `objects`, `refs` and `logs` are never entered. Anything in `worktrees/` or `modules/`
 * that is not a plain folder (a link, a file) refuses; a git dir in `skip` is not looked at.
 */
function gitDirsUnder(gitDir: string, skip: ReadonlySet<string>): Found[] {
  const found: Found[] = [{ path: gitDir, hooks: true }];
  const queue = [gitDir];
  let entered = 0;
  for (let dir = queue.pop(); dir !== undefined; dir = queue.pop()) {
    for (const group of ["worktrees", "modules"]) {
      const base = join(dir, group);
      if (!exists(base)) continue;
      if (!isDir(base)) return refuse(`${group} in the git dir is not a folder`);
      const pending = [base];
      for (let sub = pending.pop(); sub !== undefined; sub = pending.pop()) {
        for (const name of listDir(sub, `${group} in the git dir`)) {
          const path = join(sub, name);
          if (!isDir(path)) return refuse(`${relative(gitDir, path)} is not a plain folder`);
          if (skip.has(path)) continue;
          if (++entered > MAX_DIRS) return refuse("its git dir has too many folders to check");
          // Worktrees are one level; a module is a git dir (has HEAD) or groups more modules.
          if (group === "worktrees" || exists(join(path, "HEAD"))) {
            found.push({ path, hooks: group === "modules" });
            queue.push(path);
          } else pending.push(path);
          if (found.length > MAX_GIT_DIRS) return refuse("its git dir has too many modules");
        }
      }
    }
  }
  return found;
}

/** A file's content hash; one with other links could be changed through another path. */
function hashedFile(path: string, what: string): string {
  if (lstatSync(path).nlink > 1) return refuse(`${what} has other links`);
  return sha256(readRegular(path, what));
}

/**
 * The `hooks/` of a git dir as lines: every entry but `*.sample` with its mode and content hash (a
 * link by its target text). They do not run in PRoblem's git (`noHooks`) but would in the user's.
 */
function hookLines(dir: string, root: string): string[] {
  const hooks = join(dir, "hooks");
  if (!exists(hooks)) return [];
  if (!isDir(hooks)) return refuse(`${relative(root, hooks)} is not a folder`);
  const names = listDir(hooks, "hooks in the git dir").filter((n) => !n.endsWith(".sample"));
  if (names.length > MAX_HOOKS) return refuse("its git dir has too many hooks");
  return names.map((name) => {
    const path = join(hooks, name);
    const what = relative(root, path);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return `${what}\0link\0${readlinkSync(path)}`;
    // A folder (a `pre-commit.d` of a hook manager) or a device would hide what a hook runs.
    if (!stat.isFile()) return refuse(`${what} is not a regular file`);
    return `${what}\0${(stat.mode & 0o777).toString(8)}\0${hashedFile(path, what)}`;
  });
}

/**
 * Every config-bearing file under a git dir (`config`, `config.worktree`, `info/attributes`,
 * `commondir` and `gitdir` in it, in `worktrees/*` and in `modules/**`, and `hooks/` in the git dir
 * and `modules/**`) as a sorted listing: one entry per file that exists, `name\0` and its content
 * hash (hooks also carry their mode), so adding, removing or editing one changes it. Another git
 * dir inside it can be as dangerous as the one in use (a sibling worktree's `config.worktree`, a
 * submodule's `config`). `skip` names worktree registrations to leave out (those of PRoblem's own
 * isolated reviews, which check their own). Refuses on anything it cannot read or that is not what
 * it should be (a linked `info`, a file with other links).
 */
export function gitTreeListing(gitDir: string, skip: ReadonlySet<string> = new Set()): string[] {
  const lines: string[] = [];
  for (const { path: dir, hooks } of gitDirsUnder(gitDir, skip)) {
    const info = join(dir, "info");
    if (exists(info) && !isDir(info)) return refuse(`${relative(gitDir, info)} is not a folder`);
    for (const file of CONFIG_FILES) {
      const path = join(dir, file);
      if (!exists(path)) continue;
      const what = relative(gitDir, path);
      lines.push(`${what}\0${hashedFile(path, what)}`);
    }
    if (hooks) lines.push(...hookLines(dir, gitDir));
  }
  return lines.sort();
}

/** The one hash over a listing; what the review row's `git_files` holds. */
export const listingFingerprint = (listing: readonly string[]): string =>
  sha256(listing.join("\n"));
