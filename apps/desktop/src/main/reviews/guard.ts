import { lstatSync } from "node:fs";
import { basename, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Project, Review } from "@problem/shared";
import { AppFailure } from "../errors.ts";
import { assertOwnAdminDir } from "../git/adminDir.ts";
import {
  assertDirsMatchFolder,
  assertNoNestedGit,
  assertPlainProjectFolder,
  assertRecordedIdentity,
  assertWorktreePointer,
  gitDirConfigWorktree,
  gitDirIdentity,
  gitFilesListing,
  listingFingerprint,
  worktreeConfigFingerprint,
} from "../git/pointer.ts";
import { GitCommandError, GitUnavailableError, type PinnedRepo, readGitDirs } from "../git/repo.ts";
import { exists, pauseReason } from "../git/safeRead.ts";
import {
  backfillProjectGit,
  type GitRecord,
  getProjectGit,
  isolatedWorktreeRecords,
  isProjectQuarantined,
  quarantineProject,
  saveReviewGit,
} from "./gitRecord.ts";
import {
  findOpenInPlaceRecord,
  getReviewRecord,
  listOpenReviews,
  type ReviewRecord,
} from "./repository.ts";

/**
 * PRoblem's git runs on the git dirs recorded when a review started (issue #53), so a `.git` file,
 * `commondir` or `gitdir` pointer that an approved command rewrote is never read. These functions
 * hand out those fixed targets. The checks inside them are a safety net: they still run before
 * every use and refuse (`checkout_failed`) when something changed. A review or project that has no
 * record yet is filled in on first use (ADR 0021).
 */

type ProjectFolder = Pick<Project, "id" | "name" | "path">;

const pinned = (workTree: string, git: GitRecord): PinnedRepo => ({
  workTree,
  gitDir: git.gitDir,
  commonDir: git.commonDir,
});

/**
 * The registrations of PRoblem's own open isolated reviews in this repository, which an in-place
 * review's baseline leaves out: each is checked against what `git worktree add` wrote first, so
 * a rewritten `commondir`, `gitdir` or a planted `modules/` is not hidden by the skip.
 */
function ownRegistrations(db: DatabaseSync, commonDir: string): Set<string> {
  const skip = new Set<string>();
  for (const [dir, own] of isolatedWorktreeRecords(db)) {
    if (own.commonDir !== commonDir) continue;
    // Gone: a close is removing it. It contributes nothing to the hash.
    if (!lstatSync(dir, { throwIfNoEntry: false })) continue;
    assertOwnAdminDir(dir, own);
    skip.add(dir);
  }
  // A closed review's registration can outlive its close (a folder that could not be removed);
  // the sweep that finally prunes it must not look like a change to a baseline taken meanwhile.
  // One that no longer holds what PRoblem wrote is not skipped: the baseline hashes it.
  for (const [dir, own] of isolatedWorktreeRecords(db, { closed: true })) {
    if (own.commonDir !== commonDir || !lstatSync(dir, { throwIfNoEntry: false })) continue;
    try {
      assertOwnAdminDir(dir, own);
      skip.add(dir);
    } catch (error) {
      if (!(error instanceof AppFailure)) throw error;
    }
  }
  return skip;
}

/**
 * Reads and fixes the git dirs of a project folder whose `.git` passed its checks just now, and
 * checks that git found what the checks saw.
 */
export async function pinProjectFolder(
  root: string,
  db?: DatabaseSync,
): Promise<{ target: PinnedRepo; record: GitRecord }> {
  assertPlainProjectFolder(root);
  const dirs = await readGitDirs(root);
  assertDirsMatchFolder(root, dirs);
  const skip = db ? ownRegistrations(db, dirs.commonDir) : undefined;
  const filesList = gitFilesListing(dirs.commonDir, skip);
  const record: GitRecord = {
    ...dirs,
    worktreeConfig: worktreeConfigFingerprint(root) ?? null,
    ident: gitDirIdentity(dirs.gitDir),
    files: listingFingerprint(filesList),
    filesList,
  };
  // Once more with what was just recorded: nothing changed while git was asked.
  assertPlainProjectFolder(root, record.worktreeConfig ?? undefined, record.gitDir);
  assertRecordedIdentity(record, skip);
  return { target: pinned(root, record), record };
}

/**
 * The project folder's target for an in-place review: the project's own checks (`projectGit`),
 * then the review's baseline (`config.worktree`, git dir identity, repository config), filling in
 * the baseline of a review that started before it was kept. The registrations of PRoblem's own
 * open isolated reviews are left out of the baseline: its `worktree add` and `remove` write there,
 * and each of those reviews checks its own `config.worktree`.
 */
async function inPlaceTarget(
  db: DatabaseSync,
  project: ProjectFolder,
  record: ReviewRecord,
): Promise<PinnedRepo> {
  const { git } = record;
  assertPlainProjectFolder(project.path, git?.worktreeConfig ?? undefined, git?.gitDir);
  if (git) {
    assertRecordedIdentity(git, ownRegistrations(db, git.commonDir));
    return pinned(project.path, git);
  }
  // One-time trust: the folder passed the checks above, and this is the first the app sees of it.
  const { target, record: saved } = await pinProjectFolder(project.path, db);
  saveReviewGit(db, record.review.id, saved);
  return target;
}

/**
 * Where git runs for the project folder (fetches, refs, `worktree add`): on the git dirs recorded
 * when the project was added (a project from before that is recorded on first use, which trusts
 * the folder as it is then). The folder must still lead to exactly those, and a quarantined
 * project (an in-place review's close was refused) is refused until the user trusts it again.
 * While an in-place review is open it is that review's target, with its baseline. A folder that
 * is not there (an unmounted drive, a move) is only unavailable: nothing is paused, and it works
 * again when the folder is back. A folder that is there but disagrees with its record is paused.
 */
export async function projectGit(db: DatabaseSync, project: ProjectFolder): Promise<PinnedRepo> {
  const refused = (error: unknown): never => {
    // Named, so a review that fails to start says which project it is.
    if (error instanceof AppFailure && error.code === "checkout_failed") {
      throw new AppFailure("checkout_failed", `${project.name}: ${error.message}`, {
        cause: error,
      });
    }
    throw error;
  };
  if (!exists(project.path)) {
    throw new AppFailure(
      "path_not_found",
      `${project.name}: the project folder is not there (${project.path}). Reviews work again when it is back.`,
    );
  }
  if (isProjectQuarantined(db, project.id)) {
    return refused(
      new AppFailure(
        "checkout_failed",
        "Refusing to run git in this folder: PRoblem paused it because its .git changed. Check the folder's .git yourself (config, hooks, and any file that points elsewhere), then choose \"Trust this project's git again\" in the project's settings.",
      ),
    );
  }
  let recorded = getProjectGit(db, project.id);
  if (!recorded) {
    try {
      recorded = (await pinProjectFolder(project.path)).record;
    } catch (error) {
      // Its first recording failed its checks: the notice says to trust it again, so offer that.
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
    // It no longer matches what the project was added with (a re-clone, a restore, a changed
    // `.git`): paused, so the project's settings offer "Trust this project's git again".
    quarantineProject(
      db,
      project.id,
      `The folder no longer matches what it was trusted with: ${pauseReason(error) ?? "it could not be checked"}`,
    );
    return refused(error);
  }
  const open = findOpenInPlaceRecord(db, project.id);
  await recordLegacyIsolated(db, project, pinned(project.path, recorded));
  try {
    return open ? await inPlaceTarget(db, project, open) : pinned(project.path, recorded);
  } catch (error) {
    return refused(error);
  }
}

/**
 * Where git runs for a review's own folder (status, checkout, diffs). Checks the project folder and
 * the review folder's `.git` first. An isolated review of the old kind gets the dirs git itself
 * would have made (`<common dir>/worktrees/<folder name>`), accepted only if its `.git` file
 * points there now.
 */
export async function reviewGit(
  db: DatabaseSync,
  project: ProjectFolder,
  record: ReviewRecord,
): Promise<PinnedRepo> {
  const { review, git } = record;
  const projectRepo = await projectGit(db, project);
  if (!review.isolated) return projectRepo;
  const workTree = review.workdir;
  if (git) {
    assertWorktreePointer(workTree, git.gitDir, git.worktreeConfig, git.commonDir);
    return pinned(workTree, git);
  }
  return pinned(workTree, await recordIsolated(db, review, projectRepo));
}

/** Records the dirs of an isolated review from before they were kept, on first use. */
async function recordIsolated(
  db: DatabaseSync,
  review: Review,
  projectRepo: PinnedRepo,
): Promise<GitRecord> {
  const { commonDir } = await readGitDirs(projectRepo);
  const gitDir = join(commonDir, "worktrees", basename(review.workdir));
  assertWorktreePointer(review.workdir, gitDir, undefined, commonDir);
  const saved = {
    gitDir,
    commonDir,
    worktreeConfig: gitDirConfigWorktree(gitDir),
    ident: null,
    files: null,
    filesList: null,
  };
  saveReviewGit(db, review.id, saved);
  return saved;
}

/**
 * Records the open isolated reviews of a project that started before dirs were kept, before an
 * in-place baseline is taken: the baseline leaves their registrations out, so it must know them
 * (whatever order the app asks in). One that fails its checks is left; it refuses on its own use.
 */
async function recordLegacyIsolated(
  db: DatabaseSync,
  project: ProjectFolder,
  projectRepo: PinnedRepo,
): Promise<void> {
  for (const review of listOpenReviews(db)) {
    if (!review.isolated || review.projectId !== project.id) continue;
    if (getReviewRecord(db, review.id)?.git) continue;
    await recordIsolated(db, review, projectRepo).catch((error: unknown) => {
      // Set aside: a refused folder (it refuses again on its own use) and a git that could not
      // run or answer (transient). Anything else, such as a locked database, is real.
      if (
        !(
          error instanceof AppFailure ||
          error instanceof GitCommandError ||
          error instanceof GitUnavailableError
        )
      ) {
        throw error;
      }
    });
  }
}

/**
 * Walks an isolated review's folder for a nested `.git` (slow: once per refresh). In-place reviews
 * work in the user's own folder, which may hold submodules or vendored repositories on purpose.
 */
export async function assertNoNestedGitIn(review: Review): Promise<void> {
  if (review.isolated) await assertNoNestedGit(review.workdir);
}
