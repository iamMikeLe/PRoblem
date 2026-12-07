import { ipcContract } from "@problem/shared";
import { makeReview } from "./factories.ts";
import { fail, ok, type StubHandlers } from "./types.ts";

const reviewNotFound = () => fail({ code: "review_not_found", message: "Review not found" });

export const reviewsHandlers = {
  "reviews:list": ({ state }) => ok([...state.reviews]),
  "reviews:create": (ctx, raw) => {
    const { state } = ctx;
    if (state.createReviewError) return fail(state.createReviewError);
    const input = ipcContract["reviews:create"].input.parse(raw);
    const project = state.projects.find((p) => p.id === input.projectId);
    if (!project) return fail({ code: "project_not_found", message: "Project not found" });
    const review = makeReview(`r${ctx.nextId()}`, project, {
      title: input.source,
      headBranch: input.source,
      source: { kind: "branch", branch: input.source },
      baseBranch: input.base ?? "main",
      isolated: input.isolated,
      prompt: input.prompt,
      createdAt: new Date().toISOString(),
    });
    state.reviews.unshift(review);
    return ok(review);
  },
  "reviews:close": ({ state }, raw) => {
    const { id } = ipcContract["reviews:close"].input.parse(raw);
    const index = state.reviews.findIndex((r) => r.id === id);
    if (index < 0) return reviewNotFound();
    if (state.closeReviewError) return fail(state.closeReviewError);
    state.reviews.splice(index, 1);
    return ok({ note: state.closeNote });
  },
  "reviews:events": ({ state }, raw) => {
    const { id } = ipcContract["reviews:events"].input.parse(raw);
    return ok(state.entries[id] ?? []);
  },
  "reviews:send": ({ state }, raw) => {
    const { id, model } = ipcContract["reviews:send"].input.parse(raw);
    if (state.sendError) return fail(state.sendError);
    state.reviews = state.reviews.map((r) => (r.id === id ? { ...r, model } : r));
    return ok(null);
  },
  "reviews:stop": (_ctx, raw) => {
    ipcContract["reviews:stop"].input.parse(raw);
    return ok(null);
  },
  "claude:catalog": ({ state }) => ok(state.catalog),
  "reviews:checkUpdate": ({ state }, raw) => {
    const { id } = ipcContract["reviews:checkUpdate"].input.parse(raw);
    const review = state.reviews.find((r) => r.id === id);
    if (!review) return reviewNotFound();
    return ok(
      state.updateCheck ?? {
        headSha: review.headSha,
        latestSha: review.headSha,
        newCommits: 0,
        commits: [],
        rewritten: false,
      },
    );
  },
  "reviews:refresh": ({ state }, raw) => {
    const { id } = ipcContract["reviews:refresh"].input.parse(raw);
    if (state.refreshError) return fail(state.refreshError);
    const latest = state.updateCheck?.latestSha;
    state.reviews = state.reviews.map((r) =>
      r.id === id && latest ? { ...r, headSha: latest } : r,
    );
    state.updateCheck = undefined;
    const review = state.reviews.find((r) => r.id === id);
    return review ? ok(review) : reviewNotFound();
  },
  "reviews:setFixMode": ({ state }, raw) => {
    const { id, fixMode } = ipcContract["reviews:setFixMode"].input.parse(raw);
    const current = state.reviews.find((r) => r.id === id);
    if (!current) return reviewNotFound();
    const updated = { ...current, fixMode };
    state.reviews = state.reviews.map((r) => (r.id === id ? updated : r));
    return ok(updated);
  },
  "approvals:list": ({ state }) => ok(state.approvals),
  "approvals:decide": ({ state }, raw) => {
    const { id } = ipcContract["approvals:decide"].input.parse(raw);
    if (!state.approvals.some((a) => a.id === id)) {
      return fail({
        code: "approval_not_found",
        message: "This request was already answered or has ended.",
      });
    }
    state.approvals = state.approvals.filter((a) => a.id !== id);
    return ok(null);
  },
} satisfies StubHandlers;
