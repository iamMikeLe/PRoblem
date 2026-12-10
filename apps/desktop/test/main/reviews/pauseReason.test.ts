import { appendFileSync, cpSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/main/db/database.ts";
import { migrations } from "../../../src/main/db/migrations.ts";
import {
  findPausedOverlap,
  getPause,
  getProjectGit,
  quarantineProject,
  quarantineProjectsUnder,
} from "../../../src/main/reviews/gitRecord.ts";
import { makeTempDir } from "../gitFixture.ts";
import { useReviewHarness } from "./reviewHarness.ts";

// Issue #55: a pause keeps its reason, and the Trust dialog can show it.
describe("why a project was paused", () => {
  const h = useReviewHarness();
  const pause = () => getPause(h.db, h.project.id);
  const previewPause = async () => (await h.projects.trustPreview(h.project.id)).pause;

  it("is null for a project that is not paused", async () => {
    expect(pause()).toBeNull();
    expect(await previewPause()).toBeNull();
  });

  it("names the edited config when an in-place review's close is refused", async () => {
    const review = await h.reviews.create(h.request({ isolated: false }));
    appendFileSync(join(h.fx.repo, ".git", "config"), "[alias]\n\tx = status\n");
    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/\(“config” changed\)/);
    expect(pause()?.reason).toMatch(
      /^Closing the review that ran there found: .*\(“config” changed\)/,
    );
    expect(pause()?.at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect((await previewPause())?.reason).toBe(pause()?.reason);
  });

  it("names a hook planted during the review", async () => {
    const review = await h.reviews.create(h.request({ isolated: false }));
    writeFileSync(join(h.fx.repo, ".git", "hooks", "post-checkout"), "#!/bin/sh\n", {
      mode: 0o755,
    });
    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/“hooks\/post-checkout” added/);
    expect(pause()?.reason).toMatch(/“hooks\/post-checkout” added/);
  });

  it("names a removed file too, and lists at most ten names", async () => {
    const review = await h.reviews.create(h.request({ isolated: false }));
    for (let i = 0; i < 12; i++) {
      writeFileSync(join(h.fx.repo, ".git", "hooks", `hook-${String(i).padStart(2, "0")}`), "x");
    }
    await h.reviews.close(review.id);
    const reason = pause()?.reason ?? "";
    expect(reason).toMatch(/“hooks\/hook-00” added/);
    expect(reason).toMatch(/and 2 more/);
    for (const bad of ["\n", "\u202e", "\u001b"]) expect(reason).not.toContain(bad);
  });

  it("says the folder no longer matches its record, with what was wrong", async () => {
    // A copy of .git put in its place: same path, another folder.
    const git = join(h.fx.repo, ".git");
    cpSync(git, `${git}-copy`, { recursive: true });
    rmSync(git, { recursive: true });
    renameSync(`${git}-copy`, git);
    await expect(h.reviews.branches(h.project.id)).rejects.toThrow(/Refusing to run git/);
    expect(pause()?.reason).toBe(
      "The folder no longer matches what it was trusted with: its git dir was replaced",
    );
  });

  it("says a project's first check failed when it has no record yet", async () => {
    h.db
      .prepare("UPDATE projects SET git_dir = NULL, git_common_dir = NULL, git_ident = NULL")
      .run();
    writeFileSync(join(h.fx.repo, ".git", "commondir"), "../elsewhere");
    await expect(h.reviews.branches(h.project.id)).rejects.toThrow(/Refusing to run git/);
    expect(pause()?.reason).toBe("Its first check failed: .git/commondir exists");
  });

  it("keeps the first reason when the project is paused again", () => {
    quarantineProject(h.db, h.project.id, "first", new Date("2026-01-01T00:00:00.000Z"));
    quarantineProject(h.db, h.project.id, "second", new Date("2026-02-01T00:00:00.000Z"));
    expect(pause()).toEqual({ reason: "first", at: "2026-01-01T00:00:00.000Z" });
  });

  it("pauses the projects under a refused git dir with their own reason", () => {
    const common = getProjectGit(h.db, h.project.id)?.commonDir ?? "";
    quarantineProjectsUnder(h.db, common, "shared repository");
    expect(pause()?.reason).toBe("shared repository");
  });

  it("drops control and bidi characters from a reason and cuts it", () => {
    const bidi = String.fromCodePoint(0x202e);
    const esc = String.fromCodePoint(0x1b);
    quarantineProject(h.db, h.project.id, `hooks/a\nb${bidi}c${esc}[31m${"x".repeat(900)}`);
    const reason = pause()?.reason ?? "";
    expect(reason.startsWith("hooks/abc[31mxxx")).toBe(true);
    for (const bad of ["\n", bidi, esc]) expect(reason).not.toContain(bad);
    expect(reason.length).toBeLessThanOrEqual(501);
  });

  it("is gone once the user trusts the project again", async () => {
    quarantineProject(h.db, h.project.id, "something changed");
    expect(pause()?.reason).toBe("something changed");
    await h.projects.trustGit(h.project.id);
    expect(pause()).toBeNull();
    expect(await previewPause()).toBeNull();
  });
});

describe("migration 13", () => {
  let cleanup: (() => Promise<void>) | undefined;
  afterEach(async () => cleanup?.());

  it("keeps a pause from before it, with no reason and no time", async () => {
    const made = await makeTempDir();
    cleanup = made.cleanup;
    const file = join(made.dir, "test.db");
    const old = openDatabase(file, migrations.slice(0, 12));
    old
      .prepare(
        "INSERT INTO projects (id, name, path, review_prompt, created_at, updated_at) VALUES ('p1', 'a', '/repos/a', 'x', 't', 't')",
      )
      .run();
    old.prepare("INSERT INTO quarantined_paths (path) VALUES ('/repos/a')").run();
    old.close();

    const db = openDatabase(file);
    expect(getPause(db, "p1")).toEqual({ reason: null, at: null });
    db.close();
  });

  it("gives a pause from before it the dirs its project recorded, so removing the project keeps it covered", async () => {
    const made = await makeTempDir();
    cleanup = made.cleanup;
    const file = join(made.dir, "test.db");
    const old = openDatabase(file, migrations.slice(0, 12));
    // A linked worktree: its git dir lives in the main repository's `.git`.
    old
      .prepare(
        "INSERT INTO projects (id, name, path, review_prompt, created_at, updated_at, git_dir, git_common_dir) VALUES ('p1', 'wt', '/repos/wt', 'x', 't', 't', '/repos/main/.git/worktrees/wt', '/repos/main/.git')",
      )
      .run();
    old.prepare("INSERT INTO quarantined_paths (path) VALUES ('/repos/wt')").run();
    old.close();

    const db = openDatabase(file);
    db.prepare("DELETE FROM projects WHERE id = 'p1'").run();
    const main = { root: "/repos/main", gitDir: "/repos/main/.git", commonDir: "/repos/main/.git" };
    expect(findPausedOverlap(db, main)).toBe("/repos/wt");
    const other = {
      root: "/repos/other",
      gitDir: "/repos/main/.git/worktrees/other",
      commonDir: "/repos/main/.git",
    };
    expect(findPausedOverlap(db, other)).toBe("/repos/wt");
    db.close();
  });
});
