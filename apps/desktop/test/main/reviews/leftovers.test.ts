import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { quarantineProject } from "../../../src/main/reviews/gitRecord.ts";
import { useReviewHarness } from "./reviewHarness.ts";

// Issue #55: a folder that could not be removed at close is tried again later (ADR 0022).
describe("leftover folders of closed isolated reviews", () => {
  const h = useReviewHarness();

  /** Closes a review, then puts a folder (with a file) back where it was: what a failed removal leaves. */
  async function leftover() {
    const review = await h.reviews.create(h.request());
    await h.reviews.close(review.id);
    mkdirSync(review.workdir);
    writeFileSync(join(review.workdir, "left.txt"), "x");
    return review;
  }

  it("a close that cannot remove the folder promises a retry, and a later close removes it", async () => {
    const first = await h.reviews.create(h.request());
    const second = await h.reviews.create(h.request());
    const parent = dirname(first.workdir);
    // Entries cannot be removed from a read-only folder.
    chmodSync(parent, 0o500);
    let note: string | null;
    try {
      ({ note } = await h.reviews.close(first.id));
    } finally {
      chmodSync(parent, 0o700);
    }
    expect(note).toMatch(/could not be removed/);
    expect(note).toMatch(
      /tries again when another review of this project closes and when it starts/,
    );
    expect(existsSync(first.workdir)).toBe(true);
    expect(h.reviews.list().map((r) => r.id)).toEqual([second.id]);

    expect((await h.reviews.close(second.id)).note).toBeNull();
    expect(existsSync(first.workdir)).toBe(false);
    expect(existsSync(second.workdir)).toBe(false);
  });

  it("the start-up sweep removes it", async () => {
    const review = await leftover();
    await h.reviews.sweepLeftovers();
    expect(existsSync(review.workdir)).toBe(false);
  });

  it("never touches an open review's folder, a stray folder, or a folder of another path", async () => {
    const open = await h.reviews.create(h.request());
    const closed = await leftover();
    const stray = join(dirname(open.workdir), "stray");
    mkdirSync(stray);
    // A closed review whose row names another folder: its id's folder here is not its own.
    const other = await h.reviews.create(h.request());
    await h.reviews.close(other.id);
    mkdirSync(other.workdir);
    h.db
      .prepare("UPDATE reviews SET workdir = ? WHERE id = ?")
      .run(join(h.dir, "elsewhere"), other.id);

    await h.reviews.sweepLeftovers();
    expect(existsSync(closed.workdir)).toBe(false);
    expect(existsSync(open.workdir)).toBe(true);
    expect(existsSync(stray)).toBe(true);
    expect(existsSync(other.workdir)).toBe(true);
  });

  it("never follows a link named like a closed review", async () => {
    const review = await h.reviews.create(h.request());
    await h.reviews.close(review.id);
    const precious = join(h.dir, "precious");
    mkdirSync(precious);
    writeFileSync(join(precious, "keep.txt"), "x");
    symlinkSync(precious, review.workdir);
    await h.reviews.sweepLeftovers();
    expect(existsSync(join(precious, "keep.txt"))).toBe(true);
    expect(existsSync(review.workdir)).toBe(true);
  });

  it("deletes a paused project's leftover without running git", async () => {
    const review = await h.reviews.create(h.request());
    await h.reviews.close(review.id);
    mkdirSync(review.workdir);
    writeFileSync(join(review.workdir, "left.txt"), "x");
    // git's record of the folder came back (a failed `worktree remove` leaves it); git would prune it.
    const registration = join(h.fx.repo, ".git", "worktrees", review.id);
    mkdirSync(registration, { recursive: true });
    quarantineProject(h.db, h.project.id, "test");

    await h.reviews.sweepLeftovers();
    expect(existsSync(review.workdir)).toBe(false);
    expect(existsSync(registration)).toBe(true);
    expect(h.projects.list()[0]?.gitQuarantined).toBe(true);
  });

  it("a sweep with nothing left is not an error", async () => {
    const review = await leftover();
    await h.reviews.sweepLeftovers();
    expect(existsSync(review.workdir)).toBe(false);
    // Nothing to do (no worktrees folder or no leftovers) is not an error.
    await expect(h.reviews.sweepLeftovers()).resolves.toBeUndefined();
  });

  it("sweeping a leftover's registration does not look like a change to an open in-place review", async () => {
    const isolated = await h.reviews.create(h.request());
    const registration = join(h.fx.repo, ".git", "worktrees", isolated.id);
    // What a close that could not finish leaves: the registration and the folder.
    cpSync(registration, join(h.dir, "registration-backup"), { recursive: true });
    await h.reviews.close(isolated.id);
    mkdirSync(dirname(registration), { recursive: true });
    renameSync(join(h.dir, "registration-backup"), registration);
    mkdirSync(isolated.workdir);
    expect(existsSync(registration)).toBe(true);

    // The baseline is taken while the leftover's registration is still in `.git`.
    const inPlace = await h.reviews.create(h.request({ isolated: false }));
    await h.reviews.sweepLeftovers();
    expect(existsSync(isolated.workdir)).toBe(false);
    expect(existsSync(registration)).toBe(false);

    await expect(h.reviews.repo(inPlace.id)).resolves.toBeDefined();
    expect((await h.reviews.close(inPlace.id)).note).not.toMatch(/Refusing|paused/);
    expect(h.projects.list()[0]?.gitQuarantined).toBe(false);
  });
});
