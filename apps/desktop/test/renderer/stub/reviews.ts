import { ipcContract } from "@problem/shared";
import { makeReview } from "./factories.ts";
import { fail, ok, type StubHandler } from "./types.ts";

export const handleReviews: StubHandler = (ctx, channel, raw) => {
  const { state } = ctx;
  switch (channel) {
    case "reviews:list":
      return ok([...state.reviews]);
    case "reviews:create": {
      if (state.createReviewError) return fail(state.createReviewError);
      const input = ipcContract[channel].input.parse(raw);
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
    }
    case "reviews:close": {
      const { id } = ipcContract[channel].input.parse(raw);
      const index = state.reviews.findIndex((r) => r.id === id);
      if (index < 0) return fail({ code: "review_not_found", message: "Review not found" });
      if (state.closeReviewError) return fail(state.closeReviewError);
      state.reviews.splice(index, 1);
      return ok({ note: state.closeNote });
    }
    case "reviews:events": {
      const { id } = ipcContract[channel].input.parse(raw);
      return ok(state.entries[id] ?? []);
    }
    case "reviews:send": {
      const { id, model } = ipcContract[channel].input.parse(raw);
      if (state.sendError) return fail(state.sendError);
      state.reviews = state.reviews.map((r) => (r.id === id ? { ...r, model } : r));
      return ok(null);
    }
    case "reviews:stop":
      ipcContract[channel].input.parse(raw);
      return ok(null);
    case "claude:catalog":
      return ok(state.catalog);
    case "reviews:checkUpdate": {
      const { id } = ipcContract[channel].input.parse(raw);
      const review = state.reviews.find((r) => r.id === id);
      if (!review) return fail({ code: "review_not_found", message: "Review not found" });
      return ok(
        state.updateCheck ?? {
          headSha: review.headSha,
          latestSha: review.headSha,
          newCommits: 0,
          commits: [],
          rewritten: false,
        },
      );
    }
    case "reviews:refresh": {
      const { id } = ipcContract[channel].input.parse(raw);
      if (state.refreshError) return fail(state.refreshError);
      const latest = state.updateCheck?.latestSha;
      state.reviews = state.reviews.map((r) =>
        r.id === id && latest ? { ...r, headSha: latest } : r,
      );
      state.updateCheck = undefined;
      const review = state.reviews.find((r) => r.id === id);
      return review ? ok(review) : fail({ code: "review_not_found", message: "Review not found" });
    }
    case "reviews:setFixMode": {
      const { id, fixMode } = ipcContract[channel].input.parse(raw);
      const current = state.reviews.find((r) => r.id === id);
      if (!current) return fail({ code: "review_not_found", message: "Review not found" });
      const updated = { ...current, fixMode };
      state.reviews = state.reviews.map((r) => (r.id === id ? updated : r));
      return ok(updated);
    }
    case "approvals:list":
      return ok(state.approvals);
    case "approvals:decide": {
      const { id } = ipcContract[channel].input.parse(raw);
      if (!state.approvals.some((a) => a.id === id)) {
        return fail({
          code: "approval_not_found",
          message: "This request was already answered or has ended.",
        });
      }
      state.approvals = state.approvals.filter((a) => a.id !== id);
      return ok(null);
    }
    default:
      return undefined;
  }
};
