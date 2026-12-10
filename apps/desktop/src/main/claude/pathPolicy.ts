import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isDotGitName } from "../git/dotGit.ts";

/**
 * Resolves symlinks of the deepest part of `path` that exists, then appends the rest. A file that
 * does not exist yet (Write) under a symlinked folder is thereby placed where it would really go.
 */
function realpathDeep(path: string): string | undefined {
  let existing = path;
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(existing), ...rest);
    } catch {
      // It exists but cannot be resolved: a symlink to nowhere (or a loop). A write through it
      // would create its target, wherever that is, so it never counts as inside.
      if (lstatOrUndefined(existing)) return undefined;
      const parent = dirname(existing);
      if (parent === existing) return path;
      rest.unshift(basename(existing));
      existing = parent;
    }
  }
}

function lstatOrUndefined(path: string) {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

/**
 * Whether `path` (absolute, or relative to `workdir`) stays inside `workdir` once resolved, and
 * outside any `.git` folder, under any name Windows treats as `.git` (an in-place review's
 * `.git/config` may hold credentials in remote URLs, and a file in `.git/hooks` would run on the
 * next git command). A path with a `..` segment is never inside: `resolve` collapses `lnk/..`
 * before a symlink `lnk` is followed, while Claude's file tools may follow it first, so the gate
 * must not depend on both reading the path the same way.
 */
export function isInside(workdir: string, path: string): boolean {
  if (path.startsWith("~")) return false;
  if (path.split(/[\\/]/).includes("..")) return false;
  const root = realpathDeep(workdir);
  const target = realpathDeep(resolve(workdir, path));
  if (root === undefined || target === undefined) return false;
  const rel = relative(root, target);
  if (rel === "") return true;
  if (rel.startsWith("..") || isAbsolute(rel)) return false;
  return !rel.split(/[\\/]/).some(isDotGitName);
}

/** A glob pattern must be relative and must not climb out of its folder. */
export function escapingPattern(pattern: string): boolean {
  return isAbsolute(pattern) || pattern.startsWith("~") || pattern.split(/[\\/]/).includes("..");
}
