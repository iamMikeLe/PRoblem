import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { quarantineProject } from "../../../src/main/reviews/gitRecord.ts";
import { git, initRepo } from "../gitFixture.ts";
import { failureCode, useReviewHarness } from "../reviews/reviewHarness.ts";

// A renderer that cannot lift a pause could still add the paused repository's other entrances as
// new projects: a linked worktree or a submodule shares its tampered `.git`.
describe("adding a project that shares a paused project's git dir", () => {
  const h = useReviewHarness();

  it("refuses a linked worktree of a paused project, and accepts it once trusted", async () => {
    const linked = join(h.dir, "linked");
    git(h.fx.repo, "worktree", "add", "--quiet", "--detach", linked);
    quarantineProject(h.db, h.project.id, "hooks/x added");
    expect(await failureCode(() => h.projects.create({ path: linked }))).toBe("checkout_failed");
    await expect(h.projects.create({ path: linked })).rejects.toThrow(
      /Trust that project's git again/,
    );

    await h.projects.trustGit(h.project.id);
    await expect(h.projects.create({ path: linked })).resolves.toMatchObject({ path: linked });
  });

  it("refuses a submodule of a paused project", async () => {
    const sub = join(h.dir, "sub-src");
    mkdirSync(sub);
    initRepo(sub);
    git(
      h.fx.repo,
      "-c",
      "protocol.file.allow=always",
      "submodule",
      "add",
      "--quiet",
      sub,
      "vendor/sub",
    );
    quarantineProject(h.db, h.project.id, "x");
    expect(
      await failureCode(() => h.projects.create({ path: join(h.fx.repo, "vendor", "sub") })),
    ).toBe("checkout_failed");
  });

  it("refuses a repository that holds a paused project's git dir", async () => {
    const holder = join(h.dir, "holder");
    mkdirSync(holder);
    initRepo(holder);
    // The paused project's recorded dirs lie inside the repository that is being added.
    const inside = join(realpathSync(holder), ".git", "modules", "x");
    h.db
      .prepare("UPDATE projects SET git_dir = ?, git_common_dir = ? WHERE id = ?")
      .run(inside, inside, h.project.id);
    quarantineProject(h.db, h.project.id, "x");
    expect(await failureCode(() => h.projects.create({ path: holder }))).toBe("checkout_failed");
  });

  it("still refuses them after the paused project was removed", async () => {
    const linked = join(h.dir, "linked");
    git(h.fx.repo, "worktree", "add", "--quiet", "--detach", linked);
    const sub = join(h.dir, "sub-src");
    mkdirSync(sub);
    initRepo(sub);
    git(
      h.fx.repo,
      "-c",
      "protocol.file.allow=always",
      "submodule",
      "add",
      "--quiet",
      sub,
      "vendor/sub",
    );
    quarantineProject(h.db, h.project.id, "x");
    h.projects.remove(h.project.id);
    expect(await failureCode(() => h.projects.create({ path: linked }))).toBe("checkout_failed");
    expect(
      await failureCode(() => h.projects.create({ path: join(h.fx.repo, "vendor", "sub") })),
    ).toBe("checkout_failed");
  });

  it("matches a project paused before it had recorded dirs by its path", async () => {
    const linked = join(h.dir, "linked");
    git(h.fx.repo, "worktree", "add", "--quiet", "--detach", linked);
    const nested = join(h.fx.repo, "nested");
    mkdirSync(nested);
    initRepo(nested);
    h.db
      .prepare("UPDATE projects SET git_dir = NULL, git_common_dir = NULL, git_ident = NULL")
      .run();
    quarantineProject(h.db, h.project.id, "x");
    h.projects.remove(h.project.id);
    expect(await failureCode(() => h.projects.create({ path: linked }))).toBe("checkout_failed");
    expect(await failureCode(() => h.projects.create({ path: nested }))).toBe("checkout_failed");
  });

  it("still adds an unrelated repository while a project is paused", async () => {
    quarantineProject(h.db, h.project.id, "x");
    const other = join(h.dir, "unrelated");
    mkdirSync(other);
    initRepo(other);
    await expect(h.projects.create({ path: other })).resolves.toMatchObject({ path: other });
  });
});
