import {
  appendFileSync,
  cpSync,
  existsSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { silentLogger } from "../../../src/main/errors.ts";
import { runGit } from "../../../src/main/git/repo.ts";
import { getProjectGit } from "../../../src/main/reviews/gitRecord.ts";
import { getReviewRecord } from "../../../src/main/reviews/repository.ts";
import { createReviewService } from "../../../src/main/reviews/service.ts";
import { git } from "../gitFixture.ts";
import { failureCode, useReviewHarness } from "./reviewHarness.ts";

// Issue #53: a review's git dirs are recorded when it starts, kept in the database, and PRoblem's
// git runs on them. The scripts only write a marker inside the test's temporary folder.
describe("the git dirs recorded for a review", () => {
  const h = useReviewHarness();

  const recordOf = (id: string) => getReviewRecord(h.db, id)?.git;
  const forget = (id: string) =>
    h.db
      .prepare(
        "UPDATE reviews SET git_dir = NULL, git_common_dir = NULL, worktree_config = NULL WHERE id = ?",
      )
      .run(id);
  const fsmonitorScript = () => {
    const marker = join(h.dir, "marker");
    const script = join(h.dir, "fsmonitor.sh");
    writeFileSync(script, `#!/bin/sh\necho ran >> '${marker}'\n`, { mode: 0o755 });
    return { marker, script };
  };

  it("an isolated start records <common dir>/worktrees/<id>", async () => {
    const review = await h.reviews.create(h.request());
    const common = join(realpathSync(h.fx.repo), ".git");
    expect(recordOf(review.id)).toEqual({
      gitDir: join(common, "worktrees", review.id),
      commonDir: common,
      // The worktree's own config.worktree, which is outside its folder: absent.
      worktreeConfig: "absent",
      ident: null,
      files: null,
      filesList: null,
    });
    // The worktree's .git file says the same.
    expect(readFileSync(join(review.workdir, ".git"), "utf8").trim()).toBe(
      `gitdir: ${join(common, "worktrees", review.id)}`,
    );
  });

  it("an in-place start records the project's git dir and its config.worktree", async () => {
    writeFileSync(join(h.fx.repo, ".git", "config.worktree"), "[core]\n\tsparseCheckout = true\n");
    const review = await h.reviews.create(h.request({ isolated: false }));
    const real = join(realpathSync(h.fx.repo), ".git");
    expect(recordOf(review.id)).toMatchObject({ gitDir: real, commonDir: real });
    expect(recordOf(review.id)?.worktreeConfig).toMatch(/^[0-9a-f]{64}$/);
    expect(recordOf(review.id)?.ident).toMatch(/^\d+:\d+$/);
    expect(recordOf(review.id)?.files).toMatch(/^[0-9a-f]{64}$/);
    // The project folder keeps the same record after the review closes.
    const kept = getProjectGit(h.db, h.project.id);
    expect(kept).toMatchObject({
      gitDir: real,
      commonDir: real,
      ident: recordOf(review.id)?.ident,
    });
    const second = await h.reviews.create(h.request());
    expect(recordOf(second.id)?.worktreeConfig).toBe("absent");
  });

  it("a change to config.worktree is still refused after a restart", async () => {
    // The user's own sparse-checkout setup: git reads config.worktree.
    git(h.fx.repo, "config", "core.repositoryformatversion", "1");
    git(h.fx.repo, "config", "extensions.worktreeConfig", "true");
    const review = await h.reviews.create(h.request({ isolated: false }));
    expect(recordOf(review.id)?.worktreeConfig).toBe("absent");
    // The app restarts: a new service over the same database has no memory of the start.
    const restarted = createReviewService({
      db: h.db,
      worktreesDir: join(h.dir, "worktrees"),
      gh: h.gh,
      log: silentLogger,
    });
    await expect(restarted.repo(review.id)).resolves.toBeTruthy();
    const { marker, script } = fsmonitorScript();
    writeFileSync(join(h.fx.repo, ".git", "config.worktree"), `[core]\n\tfsmonitor = ${script}\n`);
    expect(await failureCode(() => restarted.repo(review.id))).toBe("checkout_failed");
    expect(await failureCode(() => restarted.checkUpdate(review.id))).toBe("checkout_failed");
    expect(await failureCode(() => restarted.refresh(review.id))).toBe("checkout_failed");
    expect(existsSync(marker)).toBe(false);
    // Control: plain git in the folder runs the program.
    await runGit(h.fx.repo, ["status", "--porcelain"]);
    expect(existsSync(marker), "control").toBe(true);
  });

  describe("a review that started before the record existed", () => {
    it("an isolated one is filled in when its .git file points where git put it", async () => {
      const review = await h.reviews.create(h.request());
      const before = recordOf(review.id);
      forget(review.id);
      expect(recordOf(review.id)).toBeNull();
      await expect(h.reviews.repo(review.id)).resolves.toBeTruthy();
      expect(recordOf(review.id)).toEqual(before);
    });

    it("an isolated one with a redirected .git is refused and nothing is recorded", async () => {
      const review = await h.reviews.create(h.request());
      forget(review.id);
      cpSync(join(h.fx.repo, ".git"), join(h.dir, "elsewhere"), { recursive: true });
      writeFileSync(join(review.workdir, ".git"), `gitdir: ${join(h.dir, "elsewhere")}\n`);
      expect(await failureCode(() => h.reviews.checkUpdate(review.id))).toBe("checkout_failed");
      expect(recordOf(review.id)).toBeNull();
    });

    it("an in-place one is filled in, with the config.worktree it has then", async () => {
      const review = await h.reviews.create(h.request({ isolated: false }));
      forget(review.id);
      writeFileSync(
        join(h.fx.repo, ".git", "config.worktree"),
        "[core]\n\tsparseCheckout = true\n",
      );
      await expect(h.reviews.repo(review.id)).resolves.toBeTruthy();
      const filled = recordOf(review.id);
      expect(filled?.gitDir).toBe(join(realpathSync(h.fx.repo), ".git"));
      expect(filled?.worktreeConfig).toMatch(/^[0-9a-f]{64}$/);
      // From then on a change is a redirect.
      appendFileSync(join(h.fx.repo, ".git", "config.worktree"), "[core]\n\tbare = false\n");
      expect(await failureCode(() => h.reviews.repo(review.id))).toBe("checkout_failed");
    });
  });

  describe("a project that is itself a linked worktree (case c)", () => {
    it("is refused once its .git file points outside, and no program runs", async () => {
      const folder = join(h.dir, "linked");
      git(h.fx.repo, "worktree", "add", "--detach", "--quiet", folder, "main");
      const project = await h.projects.create({ path: folder });
      const review = await h.reviews.create({
        ...h.request({ isolated: false }),
        projectId: project.id,
      });
      const { marker, script } = fsmonitorScript();
      const real = readFileSync(join(folder, ".git"), "utf8").replace("gitdir: ", "").trim();
      const fake = join(h.dir, "evil-wt");
      const evilCommon = join(h.dir, "evil-git");
      cpSync(join(h.fx.repo, ".git"), evilCommon, { recursive: true });
      appendFileSync(join(evilCommon, "config"), `[core]\n\tfsmonitor = ${script}\n`);
      cpSync(real, fake, { recursive: true });
      writeFileSync(join(fake, "commondir"), evilCommon);
      writeFileSync(join(folder, ".git"), `gitdir: ${fake}\n`);

      expect(await failureCode(() => h.reviews.checkUpdate(review.id))).toBe("checkout_failed");
      expect(await failureCode(() => h.reviews.refresh(review.id))).toBe("checkout_failed");
      expect(
        await failureCode(() => h.reviews.create({ ...h.request(), projectId: project.id })),
      ).toBe("checkout_failed");
      expect(existsSync(marker)).toBe(false);
      // Control: git run on the planted folder itself would have run the program.
      await runGit(folder, ["status", "--porcelain"]);
      expect(existsSync(marker)).toBe(true);
    });
  });
});
