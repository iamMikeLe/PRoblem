import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../src/main/db/database.ts";
import { silentLogger } from "../../src/main/errors.ts";
import { repairWorktree } from "../../src/main/git/worktree.ts";
import { migrateLegacyDataDir, relocateReviews } from "../../src/main/legacy.ts";
import { insertProject } from "../../src/main/projects/repository.ts";
import { isProjectQuarantined } from "../../src/main/reviews/gitRecord.ts";
import { projectGit } from "../../src/main/reviews/guard.ts";
import { getReviewRecord, markReviewClosed } from "../../src/main/reviews/repository.ts";
import { addReview } from "./findings/fixture.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
    cwd,
  })
    .toString()
    .trim();

describe("moving the ReviewRoom data folder (rename to PRoblem)", () => {
  let home: string;

  beforeEach(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), "problem-legacy-")));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("moves ~/.reviewroom with its database files once, only for the default location", () => {
    const old = join(home, ".reviewroom");
    mkdirSync(join(old, "worktrees"), { recursive: true });
    for (const name of ["reviewroom.db", "reviewroom.db-wal", "reviewroom.db-shm"]) {
      writeFileSync(join(old, name), name);
    }
    const target = join(home, ".problem");

    expect(
      migrateLegacyDataDir({ PROBLEM_HOME: "/elsewhere" }, home, "/elsewhere", "problem.db"),
    ).toBeUndefined();
    expect(existsSync(old)).toBe(true);

    expect(migrateLegacyDataDir({}, home, target, "problem.db")).toBe(old);
    expect(existsSync(old)).toBe(false);
    for (const name of ["problem.db", "problem.db-wal", "problem.db-shm"]) {
      expect(existsSync(join(target, name)), name).toBe(true);
    }
    expect(existsSync(join(target, "worktrees"))).toBe(true);
    // Second start: nothing left to move.
    expect(migrateLegacyDataDir({}, home, target, "problem.db")).toBeUndefined();
  });

  it("leaves an existing new folder alone", () => {
    mkdirSync(join(home, ".reviewroom"));
    mkdirSync(join(home, ".problem"));
    expect(migrateLegacyDataDir({}, home, join(home, ".problem"), "problem.db")).toBeUndefined();
    expect(existsSync(join(home, ".reviewroom"))).toBe(true);
  });

  it("points reviews at the moved folder and repairs their git worktrees", async () => {
    const repo = join(home, "repo");
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(join(repo, "a.txt"), "a");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "base");
    const old = join(home, ".reviewroom");
    const oldWorktree = join(old, "worktrees", "p1", "r1");
    git(repo, "worktree", "add", "-q", "--detach", oldWorktree, "HEAD");

    const db = openDatabase(":memory:");
    const project = insertProject(db, { name: "repo", path: repo, reviewPrompt: "x" });
    const open = addReview(db, "r1", oldWorktree);
    db.prepare("UPDATE reviews SET project_id = ? WHERE id = ?").run(project.id, open.id);
    const closed = addReview(db, "r2", join(old, "worktrees", "p1", "r2"));
    markReviewClosed(db, closed.id);
    addReview(db, "r3", repo);

    const target = join(home, ".problem");
    expect(migrateLegacyDataDir({}, home, target, "problem.db")).toBe(old);
    await relocateReviews(db, old, target, repairWorktree, silentLogger);

    const moved = join(target, "worktrees", "p1", "r1");
    expect(getReviewRecord(db, "r1")?.review.workdir).toBe(moved);
    expect(getReviewRecord(db, "r2")?.review.workdir).toBe(join(target, "worktrees", "p1", "r2"));
    expect(getReviewRecord(db, "r3")?.review.workdir).toBe(repo);
    // git works in the moved worktree, and the repository knows where it is now.
    expect(git(moved, "status", "--porcelain")).toBe("");
    expect(git(repo, "worktree", "list", "--porcelain")).toContain(`worktree ${moved}`);
    db.close();
  });

  /** A repository with open isolated reviews r1..rN in the old data folder, moved to the new one. */
  function movedReview(count = 1) {
    const repo = join(home, "repo");
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(join(repo, "a.txt"), "a");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "base");
    const old = join(home, ".reviewroom");
    const db = openDatabase(":memory:");
    const project = insertProject(db, { name: "repo", path: repo, reviewPrompt: "x" });
    for (let n = 1; n <= count; n++) {
      const workdir = join(old, "worktrees", "p1", `r${n}`);
      git(repo, "worktree", "add", "-q", "--detach", workdir, "HEAD");
      const review = addReview(db, `r${n}`, workdir);
      db.prepare("UPDATE reviews SET project_id = ? WHERE id = ?").run(project.id, review.id);
    }
    const target = join(home, ".problem");
    migrateLegacyDataDir({}, home, target, "problem.db");
    const at = (n: number) => join(target, "worktrees", "p1", `r${n}`);
    return { db, repo, old, target, project, moved: at(1), at };
  }

  it("does not repair when the project's .git was planted with a commondir (marker never runs)", async () => {
    const { db, repo, old, target, project } = movedReview();
    const marker = join(home, "marker");
    const script = join(home, "fsmonitor.sh");
    writeFileSync(script, `#!/bin/sh\necho ran >> '${marker}'\n`, { mode: 0o755 });
    const evil = join(home, "evil-git");
    cpSync(join(repo, ".git"), evil, { recursive: true });
    writeFileSync(join(evil, "config"), `[core]\n\tbare = false\n\tfsmonitor = ${script}\n`);
    writeFileSync(join(repo, ".git", "commondir"), `${evil}\n`);
    const repair = vi.fn(async () => {});

    await relocateReviews(db, old, target, repair, silentLogger);

    expect(repair).not.toHaveBeenCalled();
    expect(isProjectQuarantined(db, project.id)).toBe(true);
    expect(existsSync(marker)).toBe(false);
    // Control: git itself, left to follow the planted file, does run the program.
    try {
      git(repo, "status", "--porcelain");
    } catch {
      // The outcome of the command does not matter, only that the program ran.
    }
    expect(existsSync(marker), "control").toBe(true);
    db.close();
  });

  it("does not repair a moved worktree whose .git points somewhere else", async () => {
    const { db, repo, old, target, moved } = movedReview();
    const elsewhere = join(home, "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(join(moved, ".git"), `gitdir: ${elsewhere}\n`);
    const repair = vi.fn(async () => {});

    await relocateReviews(db, old, target, repair, silentLogger);

    expect(repair).not.toHaveBeenCalled();
    expect(git(repo, "worktree", "list", "--porcelain")).not.toContain(`worktree ${moved}`);
    db.close();
  });

  it.each([1, 2])(
    "repairs %i moved isolated review(s) and leaves an open in-place review of the project working",
    async (count) => {
      const { db, repo, old, target, project, at } = movedReview(count);
      const inPlace = addReview(db, "inplace", repo);
      db.prepare("UPDATE reviews SET project_id = ?, isolated = 0 WHERE id = ?").run(
        project.id,
        inPlace.id,
      );

      await relocateReviews(db, old, target, repairWorktree, silentLogger);

      for (let n = 1; n <= count; n++) {
        expect(git(at(n), "status", "--porcelain")).toBe("");
        expect(git(repo, "worktree", "list", "--porcelain")).toContain(`worktree ${at(n)}`);
      }
      expect(isProjectQuarantined(db, project.id)).toBe(false);
      // The in-place review's baseline is taken after the repairs, so it is not refused.
      await expect(projectGit(db, project)).resolves.toMatchObject({ workTree: repo });
      db.close();
    },
  );

  it.each(["symlink", "dot"])(
    "does not repair a .git whose text ends in a symlinked name or in /. even if its real path matches (%s)",
    async (variant) => {
      const { db, repo, old, target, moved, project } = movedReview();
      // The link lies outside the common dir, so only the exact-text check can refuse it.
      symlinkSync(join(repo, ".git"), join(home, "alias"));
      const registration =
        variant === "dot"
          ? `${join(repo, ".git", "worktrees", "r1")}/.`
          : join(home, "alias", "worktrees", "r1");
      writeFileSync(join(moved, ".git"), `gitdir: ${registration}\n`);
      const repair = vi.fn(async () => {});

      await relocateReviews(db, old, target, repair, silentLogger);

      expect(isProjectQuarantined(db, project.id)).toBe(false);
      expect(repair).not.toHaveBeenCalled();
      db.close();
    },
  );

  it("holds a recorded config.worktree against the registration's", async () => {
    for (const [recorded, repaired] of [
      ["absent", true],
      ["a".repeat(64), false],
    ] as const) {
      const { db, old, target } = movedReview();
      db.prepare("UPDATE reviews SET worktree_config = ? WHERE id = 'r1'").run(recorded);
      const repair = vi.fn(async () => {});

      await relocateReviews(db, old, target, repair, silentLogger);

      expect(repair.mock.calls.length > 0, recorded).toBe(repaired);
      db.close();
      rmSync(home, { recursive: true, force: true });
      mkdirSync(home);
    }
  });
});
