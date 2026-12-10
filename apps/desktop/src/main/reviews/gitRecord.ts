import { isAbsolute, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { OwnWorktree } from "../git/adminDir.ts";
import { cleanText } from "../git/safeRead.ts";

/**
 * What PRoblem's git runs on (issue #53, ADR 0021), recorded when it is known to be good. One per
 * review (columns of `reviews`) and one per project (columns of
 * `projects`, taken when the project is added; only the dirs and `ident` are used there).
 */
export interface GitRecord {
  /** Real, normalised paths. */
  gitDir: string;
  commonDir: string;
  /** Hash of `config.worktree` then (in-place: the project's `.git`; isolated: the worktree's own git dir), or `"absent"`. */
  worktreeConfig: string | null;
  /** `dev:ino` of the git dir (in-place reviews and projects). */
  ident: string | null;
  /**
   * In-place reviews: one hash over the tree of git dirs: `config`, `config.worktree`,
   * `info/attributes`, `commondir` and `gitdir` of each, and `hooks/` of the repository and its
   * submodules (see `gitTreeListing`).
   */
  files: string | null;
  /** The listing `files` is the hash of (`gitTreeListing`), to name what changed; `null` if not kept. */
  filesList: string[] | null;
}

const Dir = z
  .string()
  .refine((p) => isAbsolute(p) && resolve(p) === p, "must be a normalised absolute path");
const Hash = z.string().regex(/^[0-9a-f]{64}$|^absent$/);
const Ident = z.string().regex(/^\d+:\d+$/);
/** Longest pause reason kept (the shared schema allows 2000). */
const MAX_REASON = 500;
const Files = z.string().regex(/^[0-9a-f]{64}$/);

const RowSchema = z.object({
  git_dir: Dir.nullable(),
  git_common_dir: Dir.nullable(),
  worktree_config: Hash.nullish(),
  git_ident: Ident.nullish(),
  git_files: Files.nullish(),
  git_files_list: z.string().nullish(),
});

const FilesList = z.array(z.string());

/** The stored listing; one that does not parse is dropped (the generic message is used). */
function parseFilesList(json: string | null | undefined): string[] | null {
  if (!json) return null;
  try {
    const parsed = FilesList.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The git record of a row (a review's, or a project's: `git_files` only exists on reviews). */
export function parseGitRecord(row: unknown): GitRecord | null {
  const parsed = RowSchema.parse(row);
  if (parsed.git_dir === null || parsed.git_common_dir === null) return null;
  return {
    gitDir: parsed.git_dir,
    commonDir: parsed.git_common_dir,
    worktreeConfig: parsed.worktree_config ?? null,
    ident: parsed.git_ident ?? null,
    files: parsed.git_files ?? null,
    filesList: parseFilesList(parsed.git_files_list),
  };
}

/** The columns `parseGitRecord` reads, for a review. */
export const REVIEW_GIT_COLUMNS =
  "git_dir, git_common_dir, worktree_config, git_ident, git_files, git_files_list";

/**
 * The registrations (`<common dir>/worktrees/<id>`) of the open isolated reviews (or, with
 * `closed`, the closed ones), with what each must still be. PRoblem itself writes them
 * (`worktree add` copies `config.worktree` there, `remove` deletes them), so an in-place review's
 * baseline leaves them out once each has been checked against that (`assertOwnAdminDir`).
 */
export function isolatedWorktreeRecords(
  db: DatabaseSync,
  { closed = false }: { closed?: boolean } = {},
): Map<string, OwnWorktree> {
  const rows = z
    .array(
      z.object({
        git_dir: Dir,
        git_common_dir: Dir,
        worktree_config: Hash.nullable(),
        workdir: z.string(),
      }),
    )
    .parse(
      db
        .prepare(
          `SELECT git_dir, git_common_dir, worktree_config, workdir FROM reviews WHERE isolated = 1 AND closed_at IS ${closed ? "NOT NULL" : "NULL"} AND git_dir IS NOT NULL AND git_common_dir IS NOT NULL`,
        )
        .all(),
    );
  return new Map(
    rows.map((row) => [
      row.git_dir,
      { commonDir: row.git_common_dir, workdir: row.workdir, worktreeConfig: row.worktree_config },
    ]),
  );
}

/** Records the dirs of a review that started before they were kept (the first writer wins). */
export function saveReviewGit(db: DatabaseSync, id: string, git: GitRecord): void {
  db.prepare(
    `UPDATE reviews SET git_dir = ?, git_common_dir = ?, worktree_config = ?, git_ident = ?,
       git_files = ?, git_files_list = ? WHERE id = ? AND closed_at IS NULL AND git_dir IS NULL`,
  ).run(
    git.gitDir,
    git.commonDir,
    git.worktreeConfig,
    git.ident,
    git.files,
    git.filesList ? JSON.stringify(git.filesList) : null,
    id,
  );
}

/**
 * The project folder's record, taken when the project is added (or on first use, for a project
 * from before migration 12), or `null` before that.
 */
export function getProjectGit(db: DatabaseSync, projectId: string): GitRecord | null {
  const row = db
    .prepare("SELECT git_dir, git_common_dir, git_ident FROM projects WHERE id = ?")
    .get(projectId);
  return row === undefined ? null : parseGitRecord(row);
}

/** Fills in the record of a project that has none. Never touches the quarantine. */
export function backfillProjectGit(db: DatabaseSync, projectId: string, git: GitRecord): void {
  db.prepare(
    "UPDATE projects SET git_dir = ?, git_common_dir = ?, git_ident = ? WHERE id = ? AND git_dir IS NULL",
  ).run(git.gitDir, git.commonDir, git.ident, projectId);
}

/**
 * Replaces the project's record and lifts the quarantine. Only called with dirs that passed their
 * checks just now, after the user looked: "Trust this project's git again".
 */
export function saveProjectGit(db: DatabaseSync, projectId: string, git: GitRecord): void {
  db.prepare("UPDATE projects SET git_dir = ?, git_common_dir = ?, git_ident = ? WHERE id = ?").run(
    git.gitDir,
    git.commonDir,
    git.ident,
    projectId,
  );
  db.prepare(
    "DELETE FROM quarantined_paths WHERE path = (SELECT path FROM projects WHERE id = ?)",
  ).run(projectId);
}

/**
 * No git runs in the project until the user trusts it again. `reason` says why (shown when the
 * user is asked to trust it); it comes from a folder a review could write, so it is cleaned and
 * cut. The first reason stays: a pause that is already there keeps its own.
 */
export function quarantineProject(
  db: DatabaseSync,
  projectId: string,
  reason: string | null,
  now = new Date(),
): void {
  db.prepare(
    "INSERT OR IGNORE INTO quarantined_paths (path, reason, paused_at, git_dir, git_common_dir) SELECT path, ?, ?, git_dir, git_common_dir FROM projects WHERE id = ?",
  ).run(reason === null ? null : cleanText(reason, MAX_REASON), now.toISOString(), projectId);
}

/**
 * Quarantines every project whose recorded git dir or common dir lies under `dir`: another
 * repository's `.git` that a refused review could have written (a submodule's project, a linked
 * worktree's project).
 */
export function quarantineProjectsUnder(
  db: DatabaseSync,
  dir: string,
  reason: string | null,
): void {
  const rows = z
    .array(z.object({ id: z.string(), git_dir: Dir.nullable(), git_common_dir: Dir.nullable() }))
    .parse(db.prepare("SELECT id, git_dir, git_common_dir FROM projects").all());
  const under = (path: string | null) =>
    path !== null && (path === dir || path.startsWith(`${dir}/`));
  for (const row of rows) {
    if (under(row.git_dir) || under(row.git_common_dir)) quarantineProject(db, row.id, reason);
  }
}

const sameOrInside = (a: string, b: string) => a === b || a.startsWith(`${b}/`);

/**
 * The path of a paused folder that a new project would share: its folder or `.git` is, lies
 * inside, or contains the paused folder's path or recorded git dirs (a submodule, a linked
 * worktree, a nested repository, or a repository that holds it). Read from the pause itself, so
 * removing the paused project does not lift it, and a project paused before it had recorded dirs
 * still matches by its path. Such a project would run git on a `.git` the pause says cannot be
 * vouched for. The same folder added again is not an overlap: it is paused on its own.
 */
export function findPausedOverlap(
  db: DatabaseSync,
  target: { root: string; gitDir: string; commonDir: string },
): string | undefined {
  const rows = z
    .array(z.object({ path: z.string(), git_dir: Dir.nullable(), git_common_dir: Dir.nullable() }))
    .parse(db.prepare("SELECT path, git_dir, git_common_dir FROM quarantined_paths").all());
  const mine = [target.root, target.gitDir, target.commonDir];
  for (const row of rows) {
    // The same folder added again stays paused on its own (the pause is keyed by path).
    if (row.path === target.root) continue;
    const theirs = [row.path, row.git_dir, row.git_common_dir].filter(
      (d): d is string => d !== null,
    );
    if (theirs.some((t) => mine.some((m) => sameOrInside(m, t) || sameOrInside(t, m)))) {
      return row.path;
    }
  }
  return undefined;
}

/** Why and when a project was paused; `null` when it is not paused. */
export function getPause(
  db: DatabaseSync,
  projectId: string,
): { reason: string | null; at: string | null } | null {
  const row = db
    .prepare(
      "SELECT q.reason, q.paused_at FROM quarantined_paths q JOIN projects p ON p.path = q.path WHERE p.id = ?",
    )
    .get(projectId);
  if (row === undefined) return null;
  const parsed = z
    .object({ reason: z.string().nullable(), paused_at: z.string().nullable() })
    .parse(row);
  return { reason: parsed.reason, at: parsed.paused_at };
}

export function isProjectQuarantined(db: DatabaseSync, projectId: string): boolean {
  const row = db
    .prepare(
      "SELECT EXISTS (SELECT 1 FROM quarantined_paths q JOIN projects p ON p.path = q.path WHERE p.id = ?) AS q",
    )
    .get(projectId);
  return Number(row?.q ?? 0) === 1;
}
