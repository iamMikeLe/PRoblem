import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { runGit } from "../../../src/main/git/repo.ts";
import { getProjectGit, quarantineProject } from "../../../src/main/reviews/gitRecord.ts";
import { git } from "../gitFixture.ts";
import { failureCode, useReviewHarness } from "./reviewHarness.ts";

// Issue #53, review round 1: the project folder is checked against what it was when an in-place
// review started, also after that review closes, and a swapped `.git` is noticed. The scripts only
// write a marker inside the test's temporary folder; each attack has a control that sees it.
describe("the project folder after an in-place review", () => {
  const h = useReviewHarness();

  /** A stand-in for `git-upload-pack` that leaves a marker: a fetch runs it. */
  function uploadPack(): { marker: string; config: string } {
    const marker = join(h.dir, "marker");
    const script = join(h.dir, "uploadpack.sh");
    writeFileSync(script, `#!/bin/sh\necho ran >> '${marker}'\nexec git upload-pack "$@"\n`, {
      mode: 0o755,
    });
    return { marker, config: `[remote "origin"]\n\tuploadpack = ${script}\n` };
  }
  const quarantined = () =>
    h.projects.list().some((p) => p.id === h.project.id && p.gitQuarantined);
  const fetchPlain = (dir: string) =>
    runGit(dir, ["fetch", "--quiet", "origin", "feature"]).catch(() => undefined);

  it("a config.worktree planted during the review keeps the project refused after a refused close", async () => {
    // The user's own sparse-checkout setup: git reads config.worktree.
    git(h.fx.repo, "config", "core.repositoryformatversion", "1");
    git(h.fx.repo, "config", "extensions.worktreeConfig", "true");
    const review = await h.reviews.create(h.request({ isolated: false }));
    const { marker, config } = uploadPack();
    writeFileSync(join(h.fx.repo, ".git", "config.worktree"), config);

    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/Refusing to run git/);
    expect(await failureCode(() => h.reviews.branches(h.project.id))).toBe("checkout_failed");
    expect(await failureCode(() => h.reviews.create(h.request()))).toBe("checkout_failed");
    expect(await failureCode(() => h.reviews.create(h.request({ isolated: false })))).toBe(
      "checkout_failed",
    );
    expect(existsSync(marker)).toBe(false);

    await fetchPlain(h.fx.repo);
    expect(existsSync(marker), "control").toBe(true);

    // Quarantined until the user has looked and trusts it again; removing the file is not enough.
    expect(quarantined()).toBe(true);
    rmSync(join(h.fx.repo, ".git", "config.worktree"));
    expect(await failureCode(() => h.reviews.branches(h.project.id))).toBe("checkout_failed");
    await h.projects.trustGit(h.project.id);
    expect(quarantined()).toBe(false);
    await expect(h.reviews.branches(h.project.id)).resolves.toContain("main");
  });

  it("a .git/config edited in place during the review quarantines the project (M1)", async () => {
    const original = readFileSync(join(h.fx.repo, ".git", "config"), "utf8");
    const review = await h.reviews.create(h.request({ isolated: false }));
    const { marker, config } = uploadPack();
    appendFileSync(join(h.fx.repo, ".git", "config"), config);

    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/Refusing to run git/);
    expect(quarantined()).toBe(true);
    expect(await failureCode(() => h.reviews.branches(h.project.id))).toBe("checkout_failed");
    expect(await failureCode(() => h.reviews.create(h.request()))).toBe("checkout_failed");
    expect(existsSync(marker)).toBe(false);
    await fetchPlain(h.fx.repo);
    expect(existsSync(marker), "control").toBe(true);

    // The user cleans the file, then trusts the folder again.
    writeFileSync(join(h.fx.repo, ".git", "config"), original);
    await h.projects.trustGit(h.project.id);
    await expect(h.reviews.branches(h.project.id)).resolves.toContain("main");
  });

  it("a clean close leaves no baseline: a later config.worktree change just works", async () => {
    git(h.fx.repo, "config", "core.repositoryformatversion", "1");
    git(h.fx.repo, "config", "extensions.worktreeConfig", "true");
    const review = await h.reviews.create(h.request({ isolated: false }));
    const { note } = await h.reviews.close(review.id);
    expect(note).not.toMatch(/Refusing/);
    // The user's own `git sparse-checkout set` or `git config --worktree`.
    writeFileSync(join(h.fx.repo, ".git", "config.worktree"), "[core]\n\tsparseCheckout = true\n");
    expect(quarantined()).toBe(false);
    await expect(h.reviews.branches(h.project.id)).resolves.toContain("main");
    await expect(h.reviews.create(h.request())).resolves.toMatchObject({ isolated: true });
  });

  describe("the record taken when a project is added", () => {
    it("is there after create, and an old project gets one on first use", async () => {
      expect(getProjectGit(h.db, h.project.id)).toMatchObject({
        gitDir: join(realpathSync(h.fx.repo), ".git"),
        commonDir: join(realpathSync(h.fx.repo), ".git"),
      });
      expect(getProjectGit(h.db, h.project.id)?.ident).toMatch(/^\d+:\d+$/);
      const before = getProjectGit(h.db, h.project.id);
      h.db
        .prepare("UPDATE projects SET git_dir = NULL, git_common_dir = NULL, git_ident = NULL")
        .run();
      expect(getProjectGit(h.db, h.project.id)).toBeNull();
      await expect(h.reviews.branches(h.project.id)).resolves.toContain("main");
      expect(getProjectGit(h.db, h.project.id)).toEqual(before);
    });

    it("trusting again is refused while an in-place review is open, and for unknown projects", async () => {
      const review = await h.reviews.create(h.request({ isolated: false }));
      quarantineProject(h.db, h.project.id, "test");
      expect(await failureCode(() => h.projects.trustGit(h.project.id))).toBe(
        "project_has_reviews",
      );
      expect(await failureCode(() => h.projects.trustGit("nope"))).toBe("project_not_found");
      await h.reviews.close(review.id);
      await expect(h.projects.trustGit(h.project.id)).resolves.toMatchObject({
        gitQuarantined: false,
      });
    });

    it("accepts a submodule project (its git dir lives in the superproject)", async () => {
      const sub = join(h.dir, "subrepo");
      git(h.dir, "init", "--quiet", "--initial-branch=main", sub);
      git(sub, "commit", "--quiet", "--allow-empty", "-m", "init");
      git(h.fx.repo, "-c", "protocol.file.allow=always", "submodule", "add", "--quiet", sub, "sub");
      const project = await h.projects.create({ path: join(h.fx.repo, "sub") });
      expect(getProjectGit(h.db, project.id)?.gitDir).toBe(
        join(realpathSync(h.fx.repo), ".git", "modules", "sub"),
      );
      await expect(h.reviews.branches(project.id)).resolves.toContain("main");
    });

    it("accepts a linked worktree whose .git file has a relative path", async () => {
      const folder = join(h.dir, "relative");
      git(h.fx.repo, "worktree", "add", "--detach", "--quiet", folder, "main");
      const target = readFileSync(join(folder, ".git"), "utf8").replace("gitdir: ", "").trim();
      writeFileSync(join(folder, ".git"), `gitdir: ${relative(folder, target)}\n`);
      const project = await h.projects.create({ path: folder });
      expect(getProjectGit(h.db, project.id)?.gitDir).toBe(realpathSync(target));
      await expect(h.reviews.branches(project.id)).resolves.toContain("main");
    });
  });

  describe("a project that is a linked worktree", () => {
    /** The project, with the hostile git dirs planted and ready to point its `.git` at. */
    async function linkedProject() {
      const folder = join(h.dir, "linked");
      git(h.fx.repo, "worktree", "add", "--detach", "--quiet", folder, "main");
      const project = await h.projects.create({ path: folder });
      const marker = join(h.dir, "marker");
      const script = join(h.dir, "fsmonitor.sh");
      writeFileSync(script, `#!/bin/sh\necho ran >> '${marker}'\n`, { mode: 0o755 });
      const real = readFileSync(join(folder, ".git"), "utf8").replace("gitdir: ", "").trim();
      const evilCommon = join(h.dir, "evil-git");
      cpSync(join(h.fx.repo, ".git"), evilCommon, { recursive: true });
      appendFileSync(join(evilCommon, "config"), `[core]\n\tfsmonitor = ${script}\n`);
      const fake = join(h.dir, "evil-wt");
      cpSync(real, fake, { recursive: true });
      writeFileSync(join(fake, "commondir"), evilCommon);
      const redirect = () => writeFileSync(join(folder, ".git"), `gitdir: ${fake}\n`);
      /** A registration that looks right: `<common>/worktrees/x`, `commondir` and `gitdir` back. */
      const forge = () => {
        const forged = join(h.dir, "elsewhere", "forged");
        cpSync(evilCommon, forged, { recursive: true });
        const registration = join(forged, "worktrees", "x");
        mkdirSync(registration, { recursive: true });
        writeFileSync(join(registration, "commondir"), "../..\n");
        writeFileSync(join(registration, "gitdir"), `${join(folder, ".git")}\n`);
        cpSync(join(real, "HEAD"), join(registration, "HEAD"));
        writeFileSync(join(folder, ".git"), `gitdir: ${registration}\n`);
      };
      return { folder, project, marker, redirect, forge };
    }

    it("stays refused after a refused close", async () => {
      const { folder, project, marker, redirect } = await linkedProject();
      const review = await h.reviews.create({
        ...h.request({ isolated: false }),
        projectId: project.id,
      });
      redirect();
      const { note } = await h.reviews.close(review.id);
      expect(note).toMatch(/Refusing to run git/);
      expect(await failureCode(() => h.reviews.branches(project.id))).toBe("checkout_failed");
      expect(
        await failureCode(() => h.reviews.create({ ...h.request(), projectId: project.id })),
      ).toBe("checkout_failed");
      expect(existsSync(marker)).toBe(false);
      await runGit(folder, ["status", "--porcelain"]);
      expect(existsSync(marker), "control").toBe(true);
    });

    it("is refused when its .git file points at a forged registration (L2)", async () => {
      const { folder, project, marker, forge } = await linkedProject();
      forge();
      expect(await failureCode(() => h.reviews.branches(project.id))).toBe("checkout_failed");
      expect(
        await failureCode(() => h.reviews.create({ ...h.request(), projectId: project.id })),
      ).toBe("checkout_failed");
      expect(existsSync(marker)).toBe(false);
      await runGit(folder, ["status", "--porcelain"]).catch(() => undefined);
      expect(existsSync(marker), "control").toBe(true);
    });

    it("is refused before any review when its .git file points at another worktree's dir", async () => {
      const { folder, project, marker, redirect } = await linkedProject();
      redirect();
      expect(await failureCode(() => h.reviews.branches(project.id))).toBe("checkout_failed");
      expect(
        await failureCode(() => h.reviews.create({ ...h.request(), projectId: project.id })),
      ).toBe("checkout_failed");
      expect(existsSync(marker)).toBe(false);
      await runGit(folder, ["status", "--porcelain"]);
      expect(existsSync(marker), "control").toBe(true);
    });
  });

  describe("a .git that was renamed away and replaced by a copy", () => {
    function swap(evil: string | undefined) {
      renameSync(join(h.fx.repo, ".git"), join(h.dir, "real-git"));
      cpSync(join(h.dir, "real-git"), join(h.fx.repo, ".git"), { recursive: true });
      if (evil) appendFileSync(join(h.fx.repo, ".git", "config"), evil);
    }

    it("is refused for a hostile copy, and a plain fetch would run it", async () => {
      const review = await h.reviews.create(h.request({ isolated: false }));
      const { marker, config } = uploadPack();
      swap(config);
      expect(await failureCode(() => h.reviews.checkUpdate(review.id))).toBe("checkout_failed");
      expect(await failureCode(() => h.reviews.refresh(review.id))).toBe("checkout_failed");
      expect(existsSync(marker)).toBe(false);
      await fetchPlain(h.fx.repo);
      expect(existsSync(marker), "control").toBe(true);
    });

    it("is refused even for an identical copy: it is not the git dir the review started with", async () => {
      const review = await h.reviews.create(h.request({ isolated: false }));
      swap(undefined);
      await expect(h.reviews.checkUpdate(review.id)).rejects.toThrow(/replaced/);
      // After the review closes the project is still checked against the same git dir.
      await h.reviews.close(review.id);
      await expect(h.reviews.branches(h.project.id)).rejects.toThrow(/Trust this project/);
      expect(quarantined()).toBe(true);
    });

    it("is refused when the repository's own config is edited in place", async () => {
      const review = await h.reviews.create(h.request({ isolated: false }));
      const { marker, config } = uploadPack();
      appendFileSync(join(h.fx.repo, ".git", "config"), config);
      await expect(h.reviews.checkUpdate(review.id)).rejects.toThrow(/config/);
      expect(existsSync(marker)).toBe(false);
      await fetchPlain(h.fx.repo);
      expect(existsSync(marker), "control").toBe(true);
    });

    it("is refused when info/attributes appears and names a filter program", async () => {
      // A filter the user has configured themselves (git-crypt style): only attributes name it.
      const marker = join(h.dir, "marker");
      const script = join(h.dir, "filter.sh");
      writeFileSync(script, `#!/bin/sh\ncat\necho ran >> '${marker}'\n`, { mode: 0o755 });
      git(h.fx.repo, "config", "filter.x.clean", script);
      const review = await h.reviews.create(h.request({ isolated: false }));
      writeFileSync(join(h.fx.repo, ".git", "info", "attributes"), "* filter=x\n");
      const later = new Date(Date.now() + 5000);
      utimesSync(join(h.fx.repo, "a.txt"), later, later);
      await expect(h.reviews.checkUpdate(review.id)).rejects.toThrow(/config or attributes/);
      expect(await failureCode(() => h.reviews.refresh(review.id))).toBe("checkout_failed");
      expect(existsSync(marker)).toBe(false);
      await runGit(h.fx.repo, ["status", "--porcelain"]);
      expect(existsSync(marker), "control").toBe(true);
    });
  });
});
