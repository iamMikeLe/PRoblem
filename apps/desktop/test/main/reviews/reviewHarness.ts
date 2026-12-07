import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { type CreateReviewRequest, DEFAULT_REVIEW_PROMPT, type Project } from "@problem/shared";
import { afterEach, beforeEach, vi } from "vitest";
import { openDatabase } from "../../../src/main/db/database.ts";
import { AppFailure, silentLogger } from "../../../src/main/errors.ts";
import type { GhClient } from "../../../src/main/git/gh.ts";
import { createProjectService, type ProjectService } from "../../../src/main/projects/service.ts";
import { createReviewService, type ReviewService } from "../../../src/main/reviews/service.ts";
import { type GitHubFixture, makeGitHubFixture, makeTempDir } from "../gitFixture.ts";

export const PR_URL = "https://github.com/acme/payments/pull/7";

export async function failureCode(action: () => unknown): Promise<string> {
  try {
    await action();
  } catch (error) {
    if (error instanceof AppFailure) return error.code;
    throw error;
  }
  throw new Error("expected an AppFailure");
}

export interface ReviewHarness {
  db: DatabaseSync;
  dir: string;
  fx: GitHubFixture;
  project: Project;
  projects: ProjectService;
  reviews: ReviewService;
  gh: GhClient;
  request(overrides?: Partial<CreateReviewRequest>): CreateReviewRequest;
}

/** A review service over a temporary GitHub-like fixture, rebuilt before each test. */
export function useReviewHarness(): ReviewHarness {
  let cleanup: () => Promise<void>;
  const h = {
    request: (overrides: Partial<CreateReviewRequest> = {}): CreateReviewRequest => ({
      projectId: h.project.id,
      source: "feature",
      isolated: true,
      prompt: DEFAULT_REVIEW_PROMPT,
      ...overrides,
    }),
  } as ReviewHarness;

  beforeEach(async () => {
    ({ dir: h.dir, cleanup } = await makeTempDir());
    h.fx = makeGitHubFixture(h.dir);
    h.db = openDatabase(":memory:");
    h.projects = createProjectService({ db: h.db, home: h.dir, log: silentLogger });
    h.project = await h.projects.create({ path: h.fx.repo });
    h.gh = {
      viewPullRequest: vi.fn(async () => ({
        number: 7,
        title: "Retry idempotent webhooks",
        url: PR_URL,
        headRefName: "feature",
        headRefOid: h.fx.featureSha,
        baseRefName: "main",
      })),
      pullRequestsForBranch: vi.fn(async () => []),
      graphql: vi.fn(async () => {
        throw new Error("not used");
      }),
      postReview: vi.fn(async () => {
        throw new Error("not used");
      }),
    };
    h.reviews = createReviewService({
      db: h.db,
      worktreesDir: join(h.dir, "worktrees"),
      gh: h.gh,
      log: silentLogger,
    });
  });

  afterEach(async () => {
    h.db.close();
    await cleanup();
  });

  return h;
}
