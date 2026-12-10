import { realpath } from "node:fs/promises";
import { basename } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  type CreateProjectRequest,
  DEFAULT_REVIEW_PROMPT,
  type Project,
  type TrustPreview,
  type UpdateProjectRequest,
} from "@problem/shared";
import { AppFailure, type Logger } from "../errors.ts";
import { GitUnavailableError, NotAGitRepoError, resolveRepoRoot } from "../git/repo.ts";
import {
  findPausedOverlap,
  getPause,
  getProjectGit,
  saveProjectGit,
} from "../reviews/gitRecord.ts";
import { pinProjectFolder } from "../reviews/guard.ts";
import { countOpenReviews, findOpenInPlaceRecord } from "../reviews/repository.ts";
import { checkFolder, isInside } from "./paths.ts";
import {
  deleteProject,
  findProjectByPath,
  getProject,
  insertProject,
  isUniqueViolation,
  listProjects,
  updateProject,
} from "./repository.ts";
import type { TrustRequest } from "./trustDialog.ts";

export interface ProjectServiceDeps {
  db: DatabaseSync;
  /** Home folder used to expand `~`; injectable for tests. */
  home: string;
  log: Logger;
  /**
   * The native confirmation of "Trust this project's git again" (ADR 0022): `true` only when the
   * user chose to trust in a system dialog. Required, with no default, so the main process decides
   * and a renderer cannot lift a pause on its own.
   */
  confirmTrust(request: TrustRequest): Promise<boolean>;
  /** The clock for the cooldown after a cancelled confirmation, in ms; injectable for tests. */
  now?: () => number;
}

/** After a cancelled or refused confirmation no project is asked again for this long (app-wide). */
export const TRUST_COOLDOWN_MS = 60_000;

export interface ProjectService {
  list(): Project[];
  create(input: CreateProjectRequest): Promise<Project>;
  update(id: string, patch: UpdateProjectRequest): Project;
  remove(id: string): void;
  /**
   * "Trust this project's git again": re-reads the folder's git dirs after the user looked at its
   * `.git`, records them and lifts the quarantine. Refused while an in-place review is open.
   */
  trustGit(id: string): Promise<Project>;
  /** Read-only: the git dirs `trustGit` would record, the ones recorded now, and what is wrong. */
  trustPreview(id: string): Promise<TrustPreview>;
}

interface GitDirs {
  gitDir: string;
  commonDir: string;
}

const dirs = (git: GitDirs): GitDirs => ({ gitDir: git.gitDir, commonDir: git.commonDir });

/** Project use cases. Inputs are already validated against the shared schemas by the dispatcher. */
export function createProjectService({
  db,
  home,
  log,
  confirmTrust,
  now = Date.now,
}: ProjectServiceDeps): ProjectService {
  // One system dialog at a time in the whole app, and none for a project the user just cancelled:
  // a renderer cannot wear the user down by asking again and again.
  let confirming = false;
  let lastCancelAt = Number.NEGATIVE_INFINITY;

  async function repositoryRoot(folder: string): Promise<string> {
    try {
      return await resolveRepoRoot(folder);
    } catch (error) {
      if (error instanceof GitUnavailableError) {
        throw new AppFailure("git_unavailable", error.message, { cause: error });
      }
      if (!(error instanceof NotAGitRepoError)) throw error;
      log.info("not a git repository", { dir: folder, stderr: error.detail });
      const message = error.dubiousOwnership
        ? `${folder} belongs to another user, so git refuses to use it (see git's safe.directory)`
        : error.message;
      throw new AppFailure("not_a_git_repo", message, { cause: error });
    }
  }

  /** The repository root of `folder`, which must contain the folder itself (see `create`). */
  async function checkedRoot(folder: string): Promise<string> {
    const root = await repositoryRoot(folder);
    // A repository's own config (core.worktree, a gitdir: file) can point git at another
    // folder. Only accept a root that contains the folder the user actually picked.
    if (!isInside(root, await realpath(folder))) {
      throw new AppFailure(
        "outside_repository",
        `The repository at ${folder} declares its work tree elsewhere (${root})`,
      );
    }
    return root;
  }

  const recordedDirs = (id: string): GitDirs | null => {
    const git = getProjectGit(db, id);
    return git ? dirs(git) : null;
  };

  /** The folder's git dirs as `add` reads them, once nothing stands in the way of trusting. */
  async function readFolder(project: Project) {
    if (findOpenInPlaceRecord(db, project.id)) {
      throw new AppFailure(
        "project_has_reviews",
        "Close the review that runs in the project folder first",
      );
    }
    const root = await checkedRoot(project.path);
    if (root !== project.path) {
      throw new AppFailure("outside_repository", `${project.path} is no longer a repository root`);
    }
    return pinProjectFolder(root);
  }

  return {
    list: () => listProjects(db),

    async create(input) {
      const folder = await checkFolder(input.path, home);
      if (!folder.ok) throw new AppFailure(folder.code, folder.message);

      const root = await checkedRoot(folder.path);

      const existing = findProjectByPath(db, root);
      if (existing) {
        throw new AppFailure("project_exists", `${root} is already added as "${existing.name}"`);
      }

      // Adding a project is the user's explicit moment of trust: the git dirs it has today are
      // the ones PRoblem's git runs on from now on (ADR 0021).
      const { record } = await pinProjectFolder(root);
      // A submodule or a linked worktree of a paused repository shares its tampered `.git`.
      const paused = findPausedOverlap(db, { root, ...dirs(record) });
      if (paused !== undefined) {
        throw new AppFailure(
          "checkout_failed",
          `${root} overlaps ${paused}, where PRoblem paused git. Trust that project's git again first.`,
        );
      }
      try {
        return insertProject(
          db,
          {
            name: input.name ?? (basename(root) || root),
            path: root,
            reviewPrompt: DEFAULT_REVIEW_PROMPT,
          },
          record,
        );
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw new AppFailure("project_exists", `${root} is already added`, { cause: error });
      }
    },

    update(id, patch) {
      const project = updateProject(db, id, patch);
      if (!project) throw new AppFailure("project_not_found", "Project not found");
      return project;
    },

    async trustGit(id) {
      const project = getProject(db, id);
      if (!project) throw new AppFailure("project_not_found", "Project not found");
      // Only a paused project is asked about: no dialog for anything else.
      if (getPause(db, id) === null) {
        throw new AppFailure("invalid_request", "Git is not paused in this project.");
      }
      if (confirming) {
        throw new AppFailure("checkout_busy", "A confirmation to trust a project is already open");
      }
      const wait = lastCancelAt + TRUST_COOLDOWN_MS - now();
      if (wait > 0) {
        throw new AppFailure(
          "checkout_busy",
          `You cancelled this a moment ago. Try again in ${Math.ceil(wait / 1000)} seconds.`,
        );
      }
      confirming = true;
      try {
        const first = await readFolder(project);
        const answer = await confirmTrust({
          projectName: project.name,
          path: project.path,
          found: dirs(first.record),
          recorded: recordedDirs(id),
          reason: getPause(db, id)?.reason ?? null,
        });
        if (!answer) {
          lastCancelAt = now();
          throw new AppFailure("trust_cancelled", "Nothing was trusted.");
        }
        // The folder may have changed while the dialog was open: read it again, and only trust
        // what the user was shown.
        const { record } = await readFolder(project);
        const shown = first.record;
        if (
          record.gitDir !== shown.gitDir ||
          record.commonDir !== shown.commonDir ||
          record.ident !== shown.ident
        ) {
          lastCancelAt = now();
          throw new AppFailure(
            "checkout_failed",
            "The folder's .git changed while you were deciding. Nothing was trusted; look at it again.",
          );
        }
        saveProjectGit(db, id, record);
        log.info("project git trusted again", { project: id });
        return getProject(db, id) ?? project;
      } finally {
        confirming = false;
      }
    },

    async trustPreview(id) {
      const project = getProject(db, id);
      if (!project) throw new AppFailure("project_not_found", "Project not found");
      const base = { recorded: recordedDirs(id), pause: getPause(db, id) };
      if (findOpenInPlaceRecord(db, id)) {
        return {
          ...base,
          found: null,
          problem: "A review runs in the project folder. Close it first.",
        };
      }
      try {
        const root = await checkedRoot(project.path);
        const { record } = await pinProjectFolder(root);
        return { ...base, found: dirs(record), problem: null };
      } catch (error) {
        const problem = error instanceof AppFailure ? error.message : "The folder cannot be read.";
        return { ...base, found: null, problem };
      }
    },

    remove(id) {
      const open = countOpenReviews(db, id);
      if (open > 0) {
        throw new AppFailure(
          "project_has_reviews",
          `Close the project's ${open === 1 ? "open review" : `${open} open reviews`} first`,
        );
      }
      if (!deleteProject(db, id)) throw new AppFailure("project_not_found", "Project not found");
    },
  };
}
