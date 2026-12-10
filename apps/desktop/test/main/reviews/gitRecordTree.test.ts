import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runGit } from "../../../src/main/git/repo.ts";
import {
  backfillProjectGit,
  getProjectGit,
  isProjectQuarantined,
  quarantineProject,
} from "../../../src/main/reviews/gitRecord.ts";
import { getReviewRecord } from "../../../src/main/reviews/repository.ts";
import { git } from "../gitFixture.ts";
import { failureCode, useReviewHarness } from "./reviewHarness.ts";

// Issue #53, review round 3: other git dirs inside a project's `.git`, a quarantine that is not
// lost, and a project that no longer matches its record. Scripts only write a marker inside the
// test's temporary folder; each attack has a control that sees it.
describe("the git dirs inside a project's .git", () => {
  const h = useReviewHarness();

  const marker = () => join(h.dir, "marker");
  function script(name: string): string {
    const path = join(h.dir, name);
    writeFileSync(path, `#!/bin/sh\necho ran >> '${marker()}'\nexec git upload-pack "$@"\n`, {
      mode: 0o755,
    });
    return path;
  }
  const fsmonitor = () => {
    const path = join(h.dir, "fsmonitor.sh");
    writeFileSync(path, `#!/bin/sh\necho ran >> '${marker()}'\n`, { mode: 0o755 });
    return path;
  };
  const project = (id = h.project.id) => h.projects.list().find((p) => p.id === id);
  const enableWorktreeConfig = () => {
    git(h.fx.repo, "config", "core.repositoryformatversion", "1");
    git(h.fx.repo, "config", "extensions.worktreeConfig", "true");
  };

  describe("(a) a sibling worktree's config.worktree", () => {
    it("is noticed when an in-place review writes it: the close is refused and the project paused", async () => {
      enableWorktreeConfig();
      // The user's own linked worktree (not one of PRoblem's reviews).
      const other = join(h.dir, "other-worktree");
      git(h.fx.repo, "worktree", "add", "--quiet", "--detach", other);
      const inPlace = await h.reviews.create(h.request({ isolated: false }));
      const sibling = join(h.fx.repo, ".git", "worktrees", "other-worktree", "config.worktree");
      writeFileSync(sibling, `[core]\n\tfsmonitor = ${fsmonitor()}\n`);

      const { note } = await h.reviews.close(inPlace.id);
      expect(note).toMatch(/Refusing to run git/);
      expect(project()?.gitQuarantined).toBe(true);
      expect(existsSync(marker())).toBe(false);

      await runGit(other, ["status", "--porcelain"]);
      expect(existsSync(marker()), "control").toBe(true);
    });

    it("of an open isolated review is checked against what PRoblem recorded: both the close and the isolated review refuse", async () => {
      enableWorktreeConfig();
      const isolated = await h.reviews.create(h.request());
      const inPlace = await h.reviews.create(h.request({ isolated: false }));
      const sibling = join(h.fx.repo, ".git", "worktrees", isolated.id, "config.worktree");
      writeFileSync(sibling, `[core]\n\tfsmonitor = ${fsmonitor()}\n`);

      const { note } = await h.reviews.close(inPlace.id);
      expect(note).toMatch(/Refusing to run git/);
      expect(project()?.gitQuarantined).toBe(true);
      expect(await failureCode(() => h.reviews.refresh(isolated.id))).toBe("checkout_failed");
      expect(await failureCode(() => h.reviews.repo(isolated.id))).toBe("checkout_failed");
      expect(existsSync(marker())).toBe(false);

      await runGit(isolated.workdir, ["status", "--porcelain"]);
      expect(existsSync(marker()), "control").toBe(true);
    });

    it("is noticed for an isolated review on its own, with no in-place review open", async () => {
      enableWorktreeConfig();
      const isolated = await h.reviews.create(h.request());
      writeFileSync(
        join(h.fx.repo, ".git", "worktrees", isolated.id, "config.worktree"),
        `[core]\n\tfsmonitor = ${fsmonitor()}\n`,
      );
      expect(await failureCode(() => h.reviews.refresh(isolated.id))).toBe("checkout_failed");
      expect(await failureCode(() => h.reviews.repo(isolated.id))).toBe("checkout_failed");
      expect(existsSync(marker())).toBe(false);
      await runGit(isolated.workdir, ["status", "--porcelain"]);
      expect(existsSync(marker()), "control").toBe(true);
    });
  });

  describe("(b) a submodule's config, used by the project added for the submodule", () => {
    it("pauses that project too when the superproject's review is closed", async () => {
      const subrepo = join(h.dir, "subrepo");
      git(h.dir, "init", "--quiet", "--initial-branch=main", subrepo);
      git(subrepo, "commit", "--quiet", "--allow-empty", "-m", "init");
      // What `git submodule add` leaves: the submodule's git dir under the superproject's.
      const checkout = join(h.dir, "subco");
      mkdirSync(join(h.fx.repo, ".git", "modules"), { recursive: true });
      git(
        h.dir,
        "clone",
        "--quiet",
        `--separate-git-dir=${join(h.fx.repo, ".git", "modules", "sub")}`,
        subrepo,
        checkout,
      );
      const sub = await h.projects.create({ path: checkout });
      expect(sub.gitQuarantined).toBe(false);

      const review = await h.reviews.create(h.request({ isolated: false }));
      appendFileSync(
        join(h.fx.repo, ".git", "modules", "sub", "config"),
        `[remote "origin"]\n\tuploadpack = ${script("uploadpack.sh")}\n`,
      );
      const { note } = await h.reviews.close(review.id);
      expect(note).toMatch(/Refusing to run git/);
      expect(project(sub.id)?.gitQuarantined).toBe(true);

      const start = () =>
        h.reviews.create({ ...h.request(), projectId: sub.id, source: "main", isolated: true });
      expect(await failureCode(start)).toBe("checkout_failed");
      expect(existsSync(marker())).toBe(false);
      await runGit(checkout, ["fetch", "--quiet", "origin", "main"]);
      expect(existsSync(marker()), "control").toBe(true);
    });
  });
});

describe("a project that no longer matches its record, and a quarantine that stays", () => {
  const h = useReviewHarness();
  const quarantined = () =>
    h.projects.list().some((p) => p.id === h.project.id && p.gitQuarantined);

  it("a re-clone at the same path pauses the project, with its name, until it is trusted again", async () => {
    renameSync(join(h.fx.repo, ".git"), join(h.dir, "old-git"));
    cpSync(join(h.dir, "old-git"), join(h.fx.repo, ".git"), { recursive: true });
    await expect(h.reviews.branches(h.project.id)).rejects.toThrow(/^repo: Refusing to run git/);
    expect(quarantined()).toBe(true);
    expect(await failureCode(() => h.reviews.create(h.request()))).toBe("checkout_failed");

    await h.projects.trustGit(h.project.id);
    expect(quarantined()).toBe(false);
    await expect(h.reviews.branches(h.project.id)).resolves.toContain("main");
  });

  it("previews what trusting would record, and says why it cannot", async () => {
    const dirs = join(realpathSync(h.fx.repo), ".git");
    await expect(h.projects.trustPreview(h.project.id)).resolves.toEqual({
      recorded: { gitDir: dirs, commonDir: dirs },
      found: { gitDir: dirs, commonDir: dirs },
      problem: null,
      pause: null,
    });
    const review = await h.reviews.create(h.request({ isolated: false }));
    await expect(h.projects.trustPreview(h.project.id)).resolves.toMatchObject({
      found: null,
      problem: expect.stringMatching(/review runs/),
    });
    await h.reviews.close(review.id);
    rmSync(join(h.fx.repo, ".git", "HEAD"));
    const broken = await h.projects.trustPreview(h.project.id);
    expect(broken.found).toBeNull();
    expect(broken.problem).not.toBeNull();
    expect(await failureCode(() => h.projects.trustPreview("nope"))).toBe("project_not_found");
  });

  it("the backfill never lifts a quarantine", async () => {
    const record = getProjectGit(h.db, h.project.id);
    if (!record) throw new Error("no record");
    h.db
      .prepare("UPDATE projects SET git_dir = NULL, git_common_dir = NULL, git_ident = NULL")
      .run();
    quarantineProject(h.db, h.project.id, "test");
    backfillProjectGit(h.db, h.project.id, record);
    expect(getProjectGit(h.db, h.project.id)).toEqual(record);
    expect(isProjectQuarantined(h.db, h.project.id)).toBe(true);
    // And only fills what is missing.
    backfillProjectGit(h.db, h.project.id, { ...record, gitDir: "/elsewhere" });
    expect(getProjectGit(h.db, h.project.id)?.gitDir).toBe(record.gitDir);
  });

  it("removing and adding the project again keeps the quarantine of its path", async () => {
    quarantineProject(h.db, h.project.id, "test");
    h.projects.remove(h.project.id);
    const again = await h.projects.create({ path: h.fx.repo });
    expect(again.gitQuarantined).toBe(true);
    expect(await failureCode(() => h.reviews.branches(again.id))).toBe("checkout_failed");
    await expect(h.projects.trustGit(again.id)).resolves.toMatchObject({ gitQuarantined: false });
  });

  it("an error of any kind while closing an in-place review pauses the project", async () => {
    const review = await h.reviews.create(h.request({ isolated: false }));
    h.db
      .prepare("UPDATE reviews SET git_dir = NULL, git_common_dir = NULL WHERE id = ?")
      .run(review.id);
    // git itself fails (not a refusal of the checks): fail closed all the same.
    rmSync(join(h.fx.repo, ".git", "HEAD"));
    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/could not be switched back/);
    expect(quarantined()).toBe(true);
  });

  it("at startup, records the git dirs that projects and open reviews from before lack", async () => {
    const inPlace = await h.reviews.create(h.request({ isolated: false }));
    const isolated = await h.reviews.create(h.request());
    h.db
      .prepare("UPDATE projects SET git_dir = NULL, git_common_dir = NULL, git_ident = NULL")
      .run();
    h.db
      .prepare(
        "UPDATE reviews SET git_dir = NULL, git_common_dir = NULL, worktree_config = NULL, git_ident = NULL, git_files = NULL",
      )
      .run();
    expect(getProjectGit(h.db, h.project.id)).toBeNull();
    expect(getReviewRecord(h.db, inPlace.id)?.git).toBeNull();

    await h.reviews.recordGitBaselines();

    expect(getProjectGit(h.db, h.project.id)).not.toBeNull();
    expect(getReviewRecord(h.db, inPlace.id)?.git?.files).toMatch(/^[0-9a-f]{64}$/);
    expect(getReviewRecord(h.db, isolated.id)?.git?.worktreeConfig).toBe("absent");

    // The isolated review's registration is known before the in-place baseline leaves it out, so
    // nothing refuses and nothing pauses afterwards.
    await expect(h.reviews.repo(inPlace.id)).resolves.toBeDefined();
    await expect(h.reviews.repo(isolated.id)).resolves.toBeDefined();
    const { note } = await h.reviews.close(inPlace.id);
    expect(note).not.toMatch(/Refusing to run git/);
    expect(quarantined()).toBe(false);
  });
});
