import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useReviewHarness } from "./reviewHarness.ts";

// A review that started before migration 12 has no git dirs recorded; the project's own calls
// record it on the way (`recordLegacyIsolated`). Only a refusal of its folder is set aside there.
describe("recording an isolated review from before migration 12", () => {
  const h = useReviewHarness();
  const forgetRecord = (id: string) =>
    h.db
      .prepare(
        "UPDATE reviews SET git_dir = NULL, git_common_dir = NULL, worktree_config = NULL WHERE id = ?",
      )
      .run(id);

  it("lets the project work when the review's .git points elsewhere (it refuses on its own use)", async () => {
    const review = await h.reviews.create(h.request());
    forgetRecord(review.id);
    writeFileSync(join(review.workdir, ".git"), `gitdir: ${join(h.dir, "elsewhere")}\n`);
    await expect(h.reviews.branches(h.project.id)).resolves.toContain("main");
    await expect(h.reviews.repo(review.id)).rejects.toThrow(/Refusing to run git/);
  });

  it("does not hide a database error: a failure that is not a refusal reaches the caller", async () => {
    const review = await h.reviews.create(h.request());
    forgetRecord(review.id);
    h.db.exec("PRAGMA query_only = 1");
    await expect(h.reviews.branches(h.project.id)).rejects.toThrow(/readonly/i);
  });

  it("records it on the project's next call", async () => {
    const review = await h.reviews.create(h.request());
    forgetRecord(review.id);
    await h.reviews.branches(h.project.id);
    const row = h.db.prepare("SELECT git_dir FROM reviews WHERE id = ?").get(review.id);
    expect(row?.git_dir).toContain(`worktrees/${review.id}`);
  });
});
