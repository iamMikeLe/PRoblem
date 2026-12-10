import {
  type ActivityItem,
  DEFAULT_CHANGE_FILTERS,
  DEFAULT_REVIEW_PROMPT,
  type Finding,
  type Project,
  type Review,
} from "@problem/shared";

/** A project as the main process would return it, for seeding the stub. */
export function makeProject(id: string, name: string, overrides: Partial<Project> = {}): Project {
  return {
    id,
    name,
    path: `/repos/${name}`,
    reviewPrompt: DEFAULT_REVIEW_PROMPT,
    changeFilters: DEFAULT_CHANGE_FILTERS,
    gitQuarantined: false,
    createdAt: "2026-11-17T10:00:00.000Z",
    updatedAt: "2026-11-17T10:00:00.000Z",
    ...overrides,
  };
}

const SHA = (c: string) => c.repeat(40);

/** A finding as the main process would return it, for seeding the stub. */
export function makeFinding(
  reviewId: string,
  number: number,
  overrides: Partial<Finding> = {},
): Finding {
  return {
    reviewId,
    number,
    severity: "major",
    securityCategory: null,
    title: `Finding ${number}`,
    file: "src/app.ts",
    line: 10 * number,
    problem: `Problem of finding ${number}.`,
    suggestion: `Fix finding ${number}.`,
    reproduction: "",
    verdict: "open",
    changedSinceVerdict: false,
    withdrawnReason: null,
    postedUrl: null,
    createdAt: "2026-11-18T10:00:00.000Z",
    updatedAt: "2026-11-18T10:00:00.000Z",
    ...overrides,
  };
}

/** An Activity row as the main process would return it, for seeding the stub. */
export function makeActivity(
  id: string,
  review: Review,
  detail: ActivityItem["detail"],
  overrides: Partial<ActivityItem> = {},
): ActivityItem {
  return {
    id,
    reviewId: review.id,
    reviewTitle: review.title,
    projectName: "shop",
    at: "2026-11-19T10:00:00.000Z",
    read: false,
    detail,
    ...overrides,
  };
}

/** A review as the main process would return it, for seeding the stub. */
export function makeReview(id: string, project: Project, overrides: Partial<Review> = {}): Review {
  return {
    id,
    projectId: project.id,
    title: `feature/${id}`,
    source: { kind: "branch", branch: `feature/${id}` },
    headBranch: `feature/${id}`,
    headSha: SHA("a"),
    baseBranch: "main",
    baseSha: SHA("b"),
    mergeBaseSha: SHA("c"),
    workdir: `/home/me/.problem/worktrees/${project.id}/${id}`,
    isolated: true,
    prompt: project.reviewPrompt,
    status: "idle",
    sessionId: null,
    model: null,
    fixMode: false,
    createdAt: "2026-11-17T10:00:00.000Z",
    updatedAt: "2026-11-17T10:00:00.000Z",
    ...overrides,
  };
}
