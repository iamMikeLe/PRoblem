import { existsSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { git } from "../gitFixture.ts";
import { useReviewHarness } from "./reviewHarness.ts";

describe("closing a review", () => {
  const h = useReviewHarness();

  it("closes without switching back when the folder has changes, and says so", async () => {
    const review = await h.reviews.create(h.request({ isolated: false }));
    await writeFile(join(h.fx.repo, "a.txt"), "edited\n");
    const result = await h.reviews.close(review.id);
    expect(result.note).toMatch(/uncommitted changes.*Switch back to main yourself/);
    expect(h.reviews.list()).toEqual([]);
  });

  it("leaves the project folder alone on close when the user has moved on", async () => {
    const { fx } = h;
    const review = await h.reviews.create(h.request({ isolated: false }));
    await writeFile(join(fx.repo, "mine.txt"), "work\n");
    git(fx.repo, "add", "mine.txt");
    git(fx.repo, "commit", "--quiet", "-m", "my work on the detached head");
    const mine = git(fx.repo, "rev-parse", "HEAD");

    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/moved on since the review started/);
    expect(git(fx.repo, "rev-parse", "HEAD")).toBe(mine);
  });

  it("says where it stays when the project folder was detached before the review", async () => {
    git(h.fx.repo, "checkout", "--quiet", "--detach", "main");
    const review = await h.reviews.create(h.request({ isolated: false }));
    expect((await h.reviews.close(review.id)).note).toMatch(/was not on a branch before/);
  });

  it("still closes when the branch to restore is gone, and says so", async () => {
    // A local-only branch: once deleted, git cannot recreate it from the remote.
    git(h.fx.repo, "checkout", "--quiet", "-b", "mine");
    const review = await h.reviews.create(h.request({ isolated: false }));
    git(h.fx.repo, "branch", "--quiet", "-D", "mine");
    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/could not be switched back/);
    expect(h.reviews.list()).toEqual([]);
  });

  it("still closes when the project folder has moved, and says what was left behind", async () => {
    const review = await h.reviews.create(h.request());
    await rename(h.fx.repo, `${h.fx.repo}-moved`);
    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/worktree could not be removed/);
    expect(h.reviews.list()).toEqual([]);
  });

  it("closes cleanly when the worktree folder was already deleted by hand", async () => {
    const review = await h.reviews.create(h.request());
    await rm(review.workdir, { recursive: true, force: true });
    expect(await h.reviews.close(review.id)).toEqual({ note: null });
    expect(git(h.fx.repo, "worktree", "list")).not.toContain(review.id);
  });

  it("never deletes a folder that is not the review's own worktree", async () => {
    const review = await h.reviews.create(h.request());
    h.db.prepare("UPDATE reviews SET workdir = ? WHERE id = ?").run(h.fx.repo, review.id);
    const { note } = await h.reviews.close(review.id);
    expect(note).toMatch(/is not a PRoblem worktree/);
    expect(existsSync(join(h.fx.repo, "a.txt"))).toBe(true);
  });

  it("cleans up only once when the same review is closed twice at the same time", async () => {
    const review = await h.reviews.create(h.request({ isolated: false }));
    const results = await Promise.allSettled([
      h.reviews.close(review.id),
      h.reviews.close(review.id),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });
});
