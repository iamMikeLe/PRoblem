import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, linkSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gitTreeListing, listingFingerprint, MAX_DIRS } from "../../../src/main/git/gitTree.ts";
import { exists } from "../../../src/main/git/safeRead.ts";
import { makeTempDir } from "../gitFixture.ts";

const fingerprint = (dir: string, skip?: ReadonlySet<string>) =>
  listingFingerprint(gitTreeListing(dir, skip));

describe("gitTreeListing", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  let gitDir: string;

  beforeEach(async () => {
    ({ dir, cleanup } = await makeTempDir());
    gitDir = join(dir, ".git");
    mkdirSync(join(gitDir, "info"), { recursive: true });
    writeFileSync(join(gitDir, "config"), "[core]\n");
    // A submodule's git dir (has HEAD) and a worktree's.
    mkdirSync(join(gitDir, "modules", "sub"), { recursive: true });
    writeFileSync(join(gitDir, "modules", "sub", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(gitDir, "modules", "sub", "config"), "[core]\n");
    mkdirSync(join(gitDir, "worktrees", "wt"), { recursive: true });
  });
  afterEach(async () => cleanup());

  it("is the sha256 of its listing joined by newlines, so records from before the listing still match", () => {
    mkdirSync(join(gitDir, "hooks"));
    writeFileSync(join(gitDir, "hooks", "pre-commit"), "#!/bin/sh\n");
    const listing = gitTreeListing(gitDir);
    expect(listing.map((line) => line.split("\0")[0])).toEqual([
      "config",
      "hooks/pre-commit",
      "modules/sub/config",
    ]);
    expect([...listing].sort()).toEqual(listing);
    expect(fingerprint(gitDir)).toBe(createHash("sha256").update(listing.join("\n")).digest("hex"));
  });

  it("is stable, and a change anywhere in the tree changes it", () => {
    const base = fingerprint(gitDir);
    expect(fingerprint(gitDir)).toBe(base);
    expect(base).toMatch(/^[0-9a-f]{64}$/);

    writeFileSync(join(gitDir, "config"), "[core]\n\tbare = false\n");
    const edited = fingerprint(gitDir);
    expect(edited).not.toBe(base);

    writeFileSync(join(gitDir, "modules", "sub", "config"), "[remote]\n");
    const module = fingerprint(gitDir);
    expect(module).not.toBe(edited);

    writeFileSync(join(gitDir, "worktrees", "wt", "config.worktree"), "[core]\n");
    const worktree = fingerprint(gitDir);
    expect(worktree).not.toBe(module);

    writeFileSync(join(gitDir, "info", "attributes"), "* filter=x\n");
    const attributes = fingerprint(gitDir);
    expect(attributes).not.toBe(worktree);

    rmSync(join(gitDir, "info", "attributes"));
    expect(fingerprint(gitDir)).toBe(worktree);
  });

  it("ignores files that git does not read for settings, and a worktree without any", () => {
    const base = fingerprint(gitDir);
    mkdirSync(join(gitDir, "worktrees", "other"));
    writeFileSync(join(gitDir, "worktrees", "other", "HEAD"), "x\n");
    writeFileSync(join(gitDir, "worktrees", "other", "index"), "x\n");
    mkdirSync(join(gitDir, "objects"));
    writeFileSync(join(gitDir, "objects", "config"), "[core]\n");
    expect(fingerprint(gitDir)).toBe(base);
  });

  it("finds a nested submodule, and a module whose name has a slash", () => {
    const nested = join(gitDir, "modules", "sub", "modules", "deep");
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(nested, "HEAD"), "x\n");
    const base = fingerprint(gitDir);
    writeFileSync(join(nested, "config"), "[remote]\n");
    expect(fingerprint(gitDir)).not.toBe(base);

    const grouped = join(gitDir, "modules", "vendor", "lib");
    mkdirSync(grouped, { recursive: true });
    writeFileSync(join(grouped, "HEAD"), "x\n");
    const before = fingerprint(gitDir);
    writeFileSync(join(grouped, "config"), "[remote]\n");
    expect(fingerprint(gitDir)).not.toBe(before);
  });

  it("refuses what it cannot read, instead of skipping it", () => {
    execFileSync("mkfifo", [join(gitDir, "modules", "sub", "config.worktree")]);
    expect(() => fingerprint(gitDir)).toThrow(/not a regular file/);
    rmSync(join(gitDir, "modules", "sub", "config.worktree"));

    const locked = join(gitDir, "modules", "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o000);
    try {
      expect(() => fingerprint(gitDir)).toThrow(/Refusing to run git/);
    } finally {
      chmodSync(locked, 0o755);
    }
  });

  it("exists() says no only for a path that is not there", () => {
    expect(exists(join(dir, "missing"))).toBe(false);
    expect(exists(join(gitDir, "config"))).toBe(true);
    // A file where a folder is expected: ENOTDIR is not "absent".
    expect(() => exists(join(gitDir, "config", "x"))).toThrow(/Refusing to run git/);
  });

  it("hashes commondir and gitdir in the root, worktrees and modules (item 3)", () => {
    for (const where of [gitDir, join(gitDir, "worktrees", "wt"), join(gitDir, "modules", "sub")]) {
      for (const file of ["commondir", "gitdir"]) {
        const base = fingerprint(gitDir);
        writeFileSync(join(where, file), "../..\n");
        const added = fingerprint(gitDir);
        expect(added, `${file} added in ${where}`).not.toBe(base);
        writeFileSync(join(where, file), "/elsewhere\n");
        expect(fingerprint(gitDir), `${file} edited in ${where}`).not.toBe(added);
      }
    }
  });

  it("hashes the hooks folder of the root and of modules, but not *.sample (item 4)", () => {
    mkdirSync(join(gitDir, "hooks"));
    writeFileSync(join(gitDir, "hooks", "pre-commit.sample"), "#!/bin/sh\n");
    const base = fingerprint(gitDir);
    writeFileSync(join(gitDir, "hooks", "pre-commit.sample"), "#!/bin/sh\n# edited\n");
    expect(fingerprint(gitDir), "a sample is not read by git").toBe(base);

    writeFileSync(join(gitDir, "hooks", "post-checkout"), "#!/bin/sh\n", { mode: 0o644 });
    const added = fingerprint(gitDir);
    expect(added).not.toBe(base);
    writeFileSync(join(gitDir, "hooks", "post-checkout"), "#!/bin/sh\necho x\n");
    const edited = fingerprint(gitDir);
    expect(edited).not.toBe(added);
    chmodSync(join(gitDir, "hooks", "post-checkout"), 0o755);
    const executable = fingerprint(gitDir);
    expect(executable, "making it executable").not.toBe(edited);

    // A hook that is a link counts by where it points, whatever is there.
    symlinkSync("../../tools/hook", join(gitDir, "hooks", "pre-push"));
    const linked = fingerprint(gitDir);
    expect(linked).not.toBe(executable);

    mkdirSync(join(gitDir, "modules", "sub", "hooks"));
    writeFileSync(join(gitDir, "modules", "sub", "hooks", "post-merge"), "#!/bin/sh\n");
    expect(fingerprint(gitDir), "a submodule's hook").not.toBe(linked);

    // A folder (a hook manager's `pre-commit.d`) would hide what runs.
    mkdirSync(join(gitDir, "hooks", "pre-push.d"));
    expect(() => fingerprint(gitDir)).toThrow(/pre-push\.d is not a regular file/);
    rmSync(join(gitDir, "hooks", "pre-push.d"), { recursive: true });

    // Something that is not a file or a link would stall or hide a hook.
    execFileSync("mkfifo", [join(gitDir, "hooks", "post-commit")]);
    expect(() => fingerprint(gitDir)).toThrow(/not a regular file/);
  });

  it("refuses a hooks that is not a folder, and an info that is not a folder (item 5)", () => {
    symlinkSync(dir, join(gitDir, "hooks"));
    expect(() => fingerprint(gitDir)).toThrow(/hooks is not a folder/);
    rmSync(join(gitDir, "hooks"));

    rmSync(join(gitDir, "info"), { recursive: true });
    mkdirSync(join(dir, "elsewhere"));
    writeFileSync(join(dir, "elsewhere", "attributes"), "* filter=x\n");
    symlinkSync(join(dir, "elsewhere"), join(gitDir, "info"));
    expect(() => fingerprint(gitDir)).toThrow(/info is not a folder/);
    rmSync(join(gitDir, "info"));
    expect(() => fingerprint(gitDir), "control: without the link").not.toThrow();
  });

  it("refuses a link or a file inside worktrees/ and modules/ instead of skipping it (item 5)", () => {
    const base = fingerprint(gitDir);
    mkdirSync(join(dir, "evil-worktree"));
    writeFileSync(join(dir, "evil-worktree", "config.worktree"), "[core]\n");
    symlinkSync(join(dir, "evil-worktree"), join(gitDir, "worktrees", "linked"));
    expect(() => fingerprint(gitDir)).toThrow(/worktrees\/linked is not a plain folder/);
    rmSync(join(gitDir, "worktrees", "linked"));

    symlinkSync(join(dir, "evil-worktree"), join(gitDir, "modules", "linked"));
    expect(() => fingerprint(gitDir)).toThrow(/modules\/linked is not a plain folder/);
    rmSync(join(gitDir, "modules", "linked"));

    writeFileSync(join(gitDir, "modules", "stray"), "x\n");
    expect(() => fingerprint(gitDir)).toThrow(/modules\/stray is not a plain folder/);
    rmSync(join(gitDir, "modules", "stray"));
    expect(fingerprint(gitDir), "control: back to what it was").toBe(base);
  });

  it("refuses a hashed file that has other links (item 5)", () => {
    const base = fingerprint(gitDir);
    linkSync(join(gitDir, "config"), join(dir, "config-link"));
    expect(() => fingerprint(gitDir)).toThrow(/config has other links/);
    rmSync(join(dir, "config-link"));
    expect(fingerprint(gitDir), "control").toBe(base);

    mkdirSync(join(gitDir, "hooks"));
    writeFileSync(join(gitDir, "hooks", "pre-commit"), "#!/bin/sh\n");
    linkSync(join(gitDir, "hooks", "pre-commit"), join(dir, "hook-link"));
    expect(() => fingerprint(gitDir)).toThrow(/hooks\/pre-commit has other links/);
  });

  it("leaves out a skipped worktree registration, and only that one (item 1)", () => {
    const own = join(gitDir, "worktrees", "own");
    mkdirSync(own);
    const without = fingerprint(gitDir, new Set([own]));
    writeFileSync(join(own, "config.worktree"), "[core]\n");
    writeFileSync(join(own, "gitdir"), "/x/.git\n");
    expect(fingerprint(gitDir, new Set([own]))).toBe(without);
    expect(fingerprint(gitDir), "control: not skipped").not.toBe(without);
    // Another registration still counts.
    writeFileSync(join(gitDir, "worktrees", "wt", "config.worktree"), "[core]\n");
    expect(fingerprint(gitDir, new Set([own]))).not.toBe(without);
  });

  it("is bounded by the folders it visits under modules/, and refuses when over (item 6)", () => {
    const group = join(gitDir, "modules", "group");
    mkdirSync(group);
    // Many folders that are not git dirs (no HEAD): only the number of folders bounds this.
    for (let i = 0; i < MAX_DIRS; i++) mkdirSync(join(group, String(i)));
    expect(() => fingerprint(gitDir)).toThrow(/too many folders/);
    // Take enough away for the folders already there (worktrees/wt, modules/sub, the group).
    for (let i = 0; i < 10; i++) rmSync(join(group, String(i)), { recursive: true });
    expect(() => fingerprint(gitDir), "control: under the bound").not.toThrow();
  });
});
