import { lstat, readdir, realpath, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Project, Review } from "@problem/shared";
import { z } from "zod";
import { AppFailure, type Logger } from "../errors.ts";
import { GitCommandError, GitUnavailableError } from "../git/repo.ts";
import { removeWorktree, stillThere } from "../git/worktree.ts";
import { listProjects } from "../projects/repository.ts";
import { projectGit } from "./guard.ts";

/**
 * Removing the folder of a closed isolated review (ADR 0022). A close archives the review even
 * when its folder cannot be removed (a locked file, an antivirus scan, a folder open elsewhere).
 * The folder is then a leftover: a later close in the project, and the start of the app, try
 * again. Only a real folder named like a closed isolated review of the project, at exactly the
 * path the review recorded under the app's worktrees folder, is ever removed.
 */

export interface LeftoverDeps {
  db: DatabaseSync;
  worktreesDir: string;
  log: Logger;
}

type ProjectFolder = Pick<Project, "id" | "name" | "path">;
type OwnReview = Pick<Review, "id" | "projectId" | "workdir">;

/** Whether `review.workdir` is `<worktreesDir>/<projectId>/<reviewId>`, the only place PRoblem deletes. */
export async function isOwnFolder(worktreesDir: string, review: OwnReview): Promise<boolean> {
  const parent = await realpath(worktreesDir).catch(() => worktreesDir);
  return review.workdir === join(parent, review.projectId, review.id);
}

/** What the close says when a folder is left behind. */
export const leftoverNote = (dir: string, detail?: string) =>
  `The worktree folder ${dir} could not be removed${detail ? ` (${detail})` : ""}. PRoblem tries again when another review of this project closes and when it starts.`;

/** Git's own failures: logged, then the folder is removed without it. Anything else is a bug. */
const isGitFailure = (error: unknown): boolean =>
  error instanceof AppFailure ||
  error instanceof GitCommandError ||
  error instanceof GitUnavailableError;

/**
 * Removes the folder of an isolated review: with `git worktree remove` first, then, if something
 * is still there (git refused, the project is paused, a rewritten registration made git miss it),
 * by deleting the folder itself. Returns whether it is gone. A folder that is not PRoblem's own, or
 * whose parent folders are links, is not touched.
 */
export async function removeOwnFolder(
  deps: LeftoverDeps,
  project: ProjectFolder,
  review: OwnReview,
): Promise<boolean> {
  const dir = review.workdir;
  if (!(await isOwnFolder(deps.worktreesDir, review))) return false;
  try {
    await removeWorktree(await projectGit(deps.db, project), dir);
  } catch (error) {
    if (!isGitFailure(error)) throw error;
    deps.log.error("git could not remove a review's worktree", { review: review.id, error });
  }
  if (!(await stillThere(dir))) return true;
  // Never through a link planted in the path above it.
  if ((await realpath(dirname(dir)).catch(() => undefined)) !== dirname(dir)) return false;
  await rm(dir, { recursive: true, force: true }).catch((error: unknown) =>
    deps.log.error("could not delete a review's worktree folder", { review: review.id, error }),
  );
  return !(await stillThere(dir));
}

const ClosedRow = z.array(z.object({ id: z.string(), workdir: z.string() }));

/**
 * Removes what closed isolated reviews left behind under `<worktreesDir>/<projectId>/`, for one
 * project or all of them. Call inside the project's queue. Failures are logged, never thrown.
 */
export async function sweepLeftovers(deps: LeftoverDeps, projectId?: string): Promise<void> {
  const root = await realpath(deps.worktreesDir).catch(() => undefined);
  if (root === undefined) return;
  for (const project of listProjects(deps.db)) {
    if (projectId !== undefined && project.id !== projectId) continue;
    const folder = join(root, project.id);
    // A project folder that is a link leads elsewhere: leave it.
    if ((await realpath(folder).catch(() => undefined)) !== folder) continue;
    const names = await readdir(folder).catch((): string[] => []);
    if (names.length === 0) continue;
    const closed = ClosedRow.parse(
      deps.db
        .prepare(
          "SELECT id, workdir FROM reviews WHERE project_id = ? AND isolated = 1 AND closed_at IS NOT NULL",
        )
        .all(project.id),
    );
    for (const review of closed) {
      const path = join(folder, review.id);
      if (review.workdir !== path || !names.includes(review.id)) continue;
      // A real folder: not a link, not a file.
      const stat = await lstat(path).catch(() => undefined);
      if (!stat?.isDirectory()) continue;
      const gone = await removeOwnFolder(deps, project, {
        id: review.id,
        projectId: project.id,
        workdir: path,
      }).catch((error: unknown) => {
        deps.log.error("could not clean up a closed review's folder", { review: review.id, error });
        return false;
      });
      if (gone) deps.log.info("removed a closed review's leftover folder", { review: review.id });
    }
  }
}
