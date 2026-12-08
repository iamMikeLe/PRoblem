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
import { getProjectGit, saveProjectGit } from "../reviews/gitRecord.ts";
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

export interface ProjectServiceDeps {
  db: DatabaseSync;
  /** Home folder used to expand `~`; injectable for tests. */
  home: string;
  log: Logger;
}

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

/** Project use cases. Inputs are already validated against the shared schemas by the dispatcher. */
export function createProjectService({ db, home, log }: ProjectServiceDeps): ProjectService {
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
      if (findOpenInPlaceRecord(db, id)) {
        throw new AppFailure(
          "project_has_reviews",
          "Close the review that runs in the project folder first",
        );
      }
      const root = await checkedRoot(project.path);
      if (root !== project.path) {
        throw new AppFailure(
          "outside_repository",
          `${project.path} is no longer a repository root`,
        );
      }
      const { record } = await pinProjectFolder(root);
      saveProjectGit(db, id, record);
      log.info("project git trusted again", { project: id });
      return getProject(db, id) ?? project;
    },

    async trustPreview(id) {
      const project = getProject(db, id);
      if (!project) throw new AppFailure("project_not_found", "Project not found");
      const recorded = getProjectGit(db, id);
      const dirs = (git: { gitDir: string; commonDir: string }) => ({
        gitDir: git.gitDir,
        commonDir: git.commonDir,
      });
      const base = { recorded: recorded ? dirs(recorded) : null };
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
