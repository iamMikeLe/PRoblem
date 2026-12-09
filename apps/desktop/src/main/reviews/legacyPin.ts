import { basename, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Project } from "@problem/shared";
import { AppFailure } from "../errors.ts";
import { assertOwnAdminDir } from "../git/adminDir.ts";
import {
  assertPlainProjectFolder,
  assertRecordedIdentity,
  assertWorktreePointer,
} from "../git/pointer.ts";
import type { PinnedRepo } from "../git/repo.ts";
import { exists, pauseReason, readRegular } from "../git/safeRead.ts";
import {
  backfillProjectGit,
  getProjectGit,
  isProjectQuarantined,
  quarantineProject,
} from "./gitRecord.ts";
import { pinProjectFolder } from "./guard.ts";

/**
 * Pins git for the one-time repair of moved worktrees (the data folder moved). Only the project
 * level of `projectGit`: its checks and its record (taken now for a project that has none), but
 * not the baselines of open reviews, which must not see the registrations being repaired.
 */
export async function legacyProjectGit(
  db: DatabaseSync,
  project: Pick<Project, "id" | "name" | "path">,
): Promise<PinnedRepo> {
  const refused = (error: unknown): never => {
    if (error instanceof AppFailure && error.code === "checkout_failed") {
      throw new AppFailure("checkout_failed", `${project.name}: ${error.message}`, {
        cause: error,
      });
    }
    throw error;
  };
  if (!exists(project.path)) {
    throw new AppFailure("path_not_found", `${project.name}: the project folder is not there.`);
  }
  if (isProjectQuarantined(db, project.id)) {
    return refused(new AppFailure("checkout_failed", "Refusing to run git: the project is paused"));
  }
  let recorded = getProjectGit(db, project.id);
  if (!recorded) {
    try {
      recorded = (await pinProjectFolder(project.path)).record;
    } catch (error) {
      if (error instanceof AppFailure && error.code === "checkout_failed") {
        quarantineProject(
          db,
          project.id,
          `Its first check failed: ${pauseReason(error) ?? "the folder could not be checked"}`,
        );
      }
      return refused(error);
    }
    backfillProjectGit(db, project.id, recorded);
  }
  try {
    assertPlainProjectFolder(project.path, undefined, recorded.gitDir);
    assertRecordedIdentity(recorded);
  } catch (error) {
    quarantineProject(
      db,
      project.id,
      `The folder no longer matches what it was trusted with: ${pauseReason(error) ?? "it could not be checked"}`,
    );
    return refused(error);
  }
  return { workTree: project.path, gitDir: recorded.gitDir, commonDir: recorded.commonDir };
}

/**
 * A moved review folder is only repaired when its `.git` is exactly what `git worktree add` wrote
 * (`gitdir: <common dir>/worktrees/<folder name>`, no other spelling: git 2.48+ infers the
 * registration from the end of that text) and the registration is still a plain one. The
 * registration's own `gitdir` is stale until the repair, so it is not compared. A recorded
 * `config.worktree` hash is still held against the registration's.
 */
export function assertMovedWorktree(
  workdir: string,
  commonDir: string,
  worktreeConfig: string | null = null,
): void {
  const registration = join(commonDir, "worktrees", basename(workdir));
  assertWorktreePointer(workdir, registration);
  const text = readRegular(join(workdir, ".git"), "its .git file").toString("utf8");
  if (text.replace(/\r?\n$/, "") !== `gitdir: ${registration}`) {
    throw new AppFailure("checkout_failed", "its .git file is not what git wrote");
  }
  assertOwnAdminDir(registration, { commonDir, workdir, worktreeConfig }, { ignoreGitdir: true });
}
