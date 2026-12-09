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
  readonly db: DatabaseSync;
  readonly dir: string;
  readonly fx: GitHubFixture;
  readonly project: Project;
  readonly projects: ProjectService;
  readonly reviews: ReviewService;
  readonly gh: GhClient;
  request(overrides?: Partial<CreateReviewRequest>): CreateReviewRequest;
}

/** A review service over a temporary GitHub-like fixture, rebuilt before each test. */
export function useReviewHarness(): ReviewHarness {
  let cleanup: () => Promise<void>;
  let db: DatabaseSync;
  let dir: string;
  let fx: GitHubFixture;
  let project: Project;
  let projects: ProjectService;
  let reviews: ReviewService;
  let gh: GhClient;

  beforeEach(async () => {
    ({ dir, cleanup } = await makeTempDir());
    fx = makeGitHubFixture(dir);
    db = openDatabase(":memory:");
    projects = createProjectService({
      db,
      home: dir,
      log: silentLogger,
      confirmTrust: async () => true,
    });
    project = await projects.create({ path: fx.repo });
    gh = {
      viewPullRequest: vi.fn(async () => ({
        number: 7,
        title: "Retry idempotent webhooks",
        url: PR_URL,
        headRefName: "feature",
        headRefOid: fx.featureSha,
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
    reviews = createReviewService({
      db,
      worktreesDir: join(dir, "worktrees"),
      gh,
      log: silentLogger,
    });
  });

  afterEach(async () => {
    db.close();
    await cleanup();
  });

  return {
    get db() {
      return db;
    },
    get dir() {
      return dir;
    },
    get fx() {
      return fx;
    },
    get project() {
      return project;
    },
    get projects() {
      return projects;
    },
    get reviews() {
      return reviews;
    },
    get gh() {
      return gh;
    },
    request: (overrides = {}) => ({
      projectId: project.id,
      source: "feature",
      isolated: true,
      prompt: DEFAULT_REVIEW_PROMPT,
      ...overrides,
    }),
  };
}
