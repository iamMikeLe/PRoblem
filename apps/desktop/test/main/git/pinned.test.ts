import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type PinnedRepo, readGitDirs, runGit } from "../../../src/main/git/repo.ts";
import {
  addWorktree,
  checkout,
  hasLocalChanges,
  removeWorktree,
} from "../../../src/main/git/worktree.ts";
import { git, initRepo, makeTempDir } from "../gitFixture.ts";

// Issue #53: PRoblem's git runs on a git dir fixed beforehand, so a rewritten `.git` file or
// `commondir` is never read. The scripts only write a marker inside the test's temporary folder.
// Each case has a control, the same call on a plain path, that must see the marker: the plant is
// a real attack, so "no marker" means something.
describe("git on a fixed target ignores a rewritten .git", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let repo: string;
  let first: string;
  let second: string;
  let marker: string;
  let filter: string;
  let fsmonitor: string;

  beforeEach(async () => {
    ({ dir, cleanup } = await makeTempDir());
    repo = join(dir, "repo");
    mkdirSync(repo);
    initRepo(repo);
    writeFileSync(join(repo, "a.txt"), "one\n");
    git(repo, "add", "a.txt");
    git(repo, "commit", "--quiet", "-m", "one");
    first = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo, "a.txt"), "two\n");
    git(repo, "commit", "--quiet", "-am", "two");
    second = git(repo, "rev-parse", "HEAD");
    git(repo, "checkout", "--quiet", first);

    marker = join(dir, "marker");
    filter = join(dir, "filter.sh");
    fsmonitor = join(dir, "fsmonitor.sh");
    writeFileSync(filter, `#!/bin/sh\ncat\necho ran >> '${marker}'\n`, { mode: 0o755 });
    writeFileSync(fsmonitor, `#!/bin/sh\necho ran >> '${marker}'\n`, { mode: 0o755 });
  });
  afterEach(async () => cleanup());

  /** A copy of the repository's git dir whose config names programs; objects included. */
  function evilCommonDir(): string {
    const evil = join(dir, "evil-git");
    cpSync(join(repo, ".git"), evil, { recursive: true });
    appendFileSync(
      join(evil, "config"),
      `[core]\n\tfsmonitor = ${fsmonitor}\n[filter "x"]\n\tclean = ${filter}\n\tsmudge = ${filter}\n`,
    );
    return evil;
  }

  /** A copy of a worktree's git dir that reads its config from the evil common dir. */
  function evilWorktreeGitDir(real: string): string {
    const fake = join(dir, "evil-wt");
    cpSync(real, fake, { recursive: true });
    writeFileSync(join(fake, "commondir"), evilCommonDir());
    return fake;
  }

  const touch = (file: string) => utimesSync(file, new Date(), new Date(Date.now() + 5000));
  const ran = () => existsSync(marker);

  /** Git's own worktree (added by the test, like `git worktree add`) and its fixed target. */
  async function worktree(name: string): Promise<{ folder: string; pinned: PinnedRepo }> {
    const folder = join(dir, name);
    git(repo, "worktree", "add", "--detach", "--quiet", folder, first);
    const dirs = await readGitDirs(folder);
    return { folder, pinned: { workTree: folder, ...dirs } };
  }

  describe("(a) a worktree whose .git file points at a git dir inside its folder", () => {
    async function plant() {
      const { folder, pinned } = await worktree("wt");
      const fake = join(folder, "fx");
      cpSync(pinned.gitDir, fake, { recursive: true });
      writeFileSync(join(fake, "commondir"), evilCommonDir());
      writeFileSync(join(folder, ".gitattributes"), "* filter=x\n");
      writeFileSync(join(folder, ".git"), "gitdir: fx\n");
      touch(join(folder, "a.txt"));
      return { folder, pinned };
    }

    it("control: plain git runs the attacker's filter and fsmonitor", async () => {
      const { folder } = await plant();
      await runGit(folder, ["checkout", "--detach", "--quiet", second]);
      expect(ran()).toBe(true);
    });

    it("control: a plain status runs the fsmonitor", async () => {
      const { folder } = await plant();
      await runGit(folder, ["status", "--porcelain"]);
      expect(ran()).toBe(true);
    });

    it("runs neither for status nor checkout on the fixed target", async () => {
      const { pinned } = await plant();
      expect(await hasLocalChanges(pinned)).toBe(false);
      await checkout(pinned, { sha: second });
      expect(ran()).toBe(false);
      expect(readFileSync(join(pinned.workTree, "a.txt"), "utf8")).toBe("two\n");
    });
  });

  describe("(b) a normal repository with .git/commondir planted", () => {
    const pinnedRepo = async (): Promise<PinnedRepo> => ({
      workTree: repo,
      ...(await readGitDirs(repo)),
    });

    async function plant() {
      const pinned = await pinnedRepo();
      writeFileSync(join(repo, ".git", "commondir"), evilCommonDir());
      writeFileSync(join(repo, ".gitattributes"), "* filter=x\n");
      touch(join(repo, "a.txt"));
      return pinned;
    }

    it("control: plain git runs the attacker's filter", async () => {
      await plant();
      await runGit(repo, ["checkout", "--detach", "--quiet", second]);
      expect(ran()).toBe(true);
    });

    it("runs nothing on the fixed target", async () => {
      const pinned = await plant();
      expect(await hasLocalChanges(pinned)).toBe(false);
      await checkout(pinned, { sha: second });
      expect(ran()).toBe(false);
      expect(await runGit(pinned, ["rev-parse", "HEAD"])).toBe(second);
    });
  });

  describe("(c) a project that is itself a linked worktree, its .git pointed outside", () => {
    async function plant() {
      const { folder, pinned } = await worktree("project");
      writeFileSync(join(folder, ".gitattributes"), "* filter=x\n");
      writeFileSync(join(folder, ".git"), `gitdir: ${evilWorktreeGitDir(pinned.gitDir)}\n`);
      touch(join(folder, "a.txt"));
      return { folder, pinned };
    }

    it("control: plain git runs the attacker's filter", async () => {
      const { folder } = await plant();
      await runGit(folder, ["checkout", "--detach", "--quiet", second]);
      expect(ran()).toBe(true);
    });

    it("runs nothing on the fixed target", async () => {
      const { pinned } = await plant();
      await checkout(pinned, { sha: second });
      expect(await hasLocalChanges(pinned)).toBe(false);
      expect(ran()).toBe(false);
    });
  });

  describe("(d) the environment of a fixed target", () => {
    it("sets GIT_COMMON_DIR and still drops inherited GIT_* variables", async () => {
      const { pinned } = await worktree("wt");
      vi.stubEnv("GIT_PROBE", "inherited");
      try {
        const env = (await runGit(pinned, ["-c", "alias.e=!env", "e"])).split("\n");
        expect(env).toContain(`GIT_COMMON_DIR=${pinned.commonDir}`);
        expect(env.some((line) => line.startsWith("GIT_PROBE="))).toBe(false);
        const plain = (await runGit(pinned.workTree, ["-c", "alias.e=!env", "e"])).split("\n");
        expect(plain.some((line) => line.startsWith("GIT_COMMON_DIR="))).toBe(false);
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });

  describe("(e) readGitDirs", () => {
    it("returns real paths, through a symbolic link", async () => {
      const link = join(dir, "link");
      symlinkSync(repo, link);
      const real = join(realpathSync(repo), ".git");
      expect(await readGitDirs(link)).toEqual({ gitDir: real, commonDir: real });
    });

    it("gives a worktree's dir as <common>/worktrees/<name>", async () => {
      const { folder } = await worktree("wt");
      const common = join(realpathSync(repo), ".git");
      expect(await readGitDirs(folder)).toEqual({
        gitDir: join(common, "worktrees", "wt"),
        commonDir: common,
      });
    });

    it("fails for a folder that is not a repository", async () => {
      const plain = join(dir, "plain");
      mkdirSync(plain);
      await expect(readGitDirs(plain)).rejects.toThrow();
    });
  });

  describe("administrative commands on a fixed target", () => {
    it("add and remove a worktree through the project's fixed target", async () => {
      const pinned: PinnedRepo = { workTree: repo, ...(await readGitDirs(repo)) };
      const folder = join(dir, "added");
      await addWorktree(pinned, folder, second);
      expect(existsSync(join(folder, ".git"))).toBe(true);
      expect((await readGitDirs(folder)).gitDir).toBe(join(pinned.commonDir, "worktrees", "added"));
      await removeWorktree(pinned, folder);
      expect(existsSync(folder)).toBe(false);
    });

    it("also from a project that is a linked worktree", async () => {
      const { pinned } = await worktree("project");
      const folder = join(dir, "added");
      await addWorktree(pinned, folder, second);
      expect((await readGitDirs(folder)).commonDir).toBe(pinned.commonDir);
      await removeWorktree(pinned, folder);
      expect(existsSync(folder)).toBe(false);
    });
  });
});
