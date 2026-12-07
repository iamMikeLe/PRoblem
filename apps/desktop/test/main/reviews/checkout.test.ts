import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { git } from "../gitFixture.ts";
import { failureCode, PR_URL, useReviewHarness } from "./reviewHarness.ts";

describe("in-place reviews", () => {
  const harness = useReviewHarness();

  it("checks out the head detached, allows one per project, and restores the branch on close", async () => {
    const { fx, reviews, request } = harness;
    const review = await reviews.create(request({ isolated: false }));
    expect(review.workdir).toBe(fx.repo);
    expect(git(fx.repo, "rev-parse", "HEAD")).toBe(fx.featureSha);
    expect(git(fx.repo, "status", "--porcelain=v2", "--branch")).toContain(
      "# branch.head (detached)",
    );

    expect(await failureCode(() => reviews.create(request({ isolated: false })))).toBe(
      "checkout_busy",
    );
    // Isolated reviews still work next to it.
    await reviews.create(request());

    expect(await reviews.close(review.id)).toEqual({
      note: "Switched the project folder back to main.",
    });
    expect(git(fx.repo, "symbolic-ref", "--short", "HEAD")).toBe("main");
  });

  it("refuses to start over uncommitted changes", async () => {
    await writeFile(join(harness.fx.repo, "a.txt"), "edited\n");
    expect(
      await failureCode(() => harness.reviews.create(harness.request({ isolated: false }))),
    ).toBe("local_changes");
    expect(git(harness.fx.repo, "symbolic-ref", "--short", "HEAD")).toBe("main");
  });

  it("serializes parallel in-place starts so only one wins", async () => {
    const results = await Promise.allSettled([
      harness.reviews.create(harness.request({ isolated: false })),
      harness.reviews.create(harness.request({ isolated: false, source: PR_URL })),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(harness.reviews.list()).toHaveLength(1);
  });

  it("refuses an in-place checkout that would overwrite an ignored local file", async () => {
    const { fx, reviews, request } = harness;
    await writeFile(join(fx.repo, ".gitignore"), ".env\nbuild/\n");
    git(fx.repo, "add", ".gitignore");
    git(fx.repo, "commit", "--quiet", "-m", "ignore .env");
    git(fx.repo, "push", "--quiet", "origin", "main");
    // The PR force-adds a file that is ignored (and present) in the user's checkout.
    git(fx.repo, "checkout", "--quiet", "-b", "leak");
    await writeFile(join(fx.repo, ".env"), "FROM_PR=1\n");
    git(fx.repo, "add", "--force", ".env");
    git(fx.repo, "commit", "--quiet", "-m", "leak");
    git(fx.repo, "push", "--quiet", "origin", "leak");
    git(fx.repo, "checkout", "--quiet", "main");
    await writeFile(join(fx.repo, ".env"), "SECRET=mine\n");

    expect(
      await failureCode(() => reviews.create(request({ source: "leak", isolated: false }))),
    ).toBe("ignored_files_at_risk");
    expect(await readFile(join(fx.repo, ".env"), "utf8")).toBe("SECRET=mine\n");
    // An isolated worktree is unaffected.
    await reviews.create(request({ source: "leak" }));
  });
});
