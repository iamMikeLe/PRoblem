import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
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

/**
 * A project folder (where reviews run in place, and where git fetches for every review). A normal
 * repository has a `.git` folder without `commondir` or `config.worktree`; a folder that is itself
 * a linked worktree has a `.git` file pointing outside of it.
 */
export function assertPlainProjectFolder(folder: string): void {
  const dotGit = join(folder, ".git");
  if (!existsSync(dotGit)) return;
  if (lstatSync(dotGit).isDirectory()) {
    for (const name of ["commondir", "config.worktree"]) {
      if (existsSync(join(dotGit, name))) refuse(`.git/${name} exists`);
    }
    return;
  }
  if (isInside(realpathSync(folder), pointerTarget(folder, dotGit))) {
    refuse("its .git file points inside the folder");
  }
}

/**
 * The worktree PRoblem made with `git worktree add`: its `.git` file must point at
 * `<project's git dir>/worktrees/<name>`, which only git (outside the sandbox) writes.
 */
export async function assertWorktreePointer(root: string, workdir: string): Promise<void> {
  const dotGit = join(workdir, ".git");
  if (!existsSync(dotGit) || lstatSync(dotGit).isDirectory()) refuse("its .git is not a file");
  const common = await runGit(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    noHooks: true,
  });
  const target = pointerTarget(workdir, dotGit);
  if (dirname(target) !== realpathSync(join(common, "worktrees"))) {
    refuse("its .git file no longer points at the project's repository");
  }
}
