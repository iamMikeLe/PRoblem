import { describe, expect, it } from "vitest";
import {
  CreateProjectRequestSchema,
  DEFAULT_CHANGE_FILTERS,
  DEFAULT_REVIEW_PROMPT,
  ipcContract,
  ReviewPromptSchema,
  UpdateProjectRequestSchema,
} from "../src/index.ts";

const project = {
  id: "p1",
  name: "payments-api",
  path: "/repos/payments-api",
  reviewPrompt: DEFAULT_REVIEW_PROMPT,
  changeFilters: DEFAULT_CHANGE_FILTERS,
  gitQuarantined: false,
  createdAt: "2026-11-17T10:00:00.000Z",
  updatedAt: "2026-11-17T10:00:00.000Z",
};

describe("project contracts", () => {
  it("accepts a create request with and without a name, trimming input", () => {
    expect(CreateProjectRequestSchema.parse({ path: " /repos/a/ " })).toEqual({
      path: "/repos/a/",
    });
    expect(CreateProjectRequestSchema.parse({ path: "/repos/a", name: "A" }).name).toBe("A");
  });

  it("rejects a create request without a path, with an empty name or unknown keys", () => {
    expect(CreateProjectRequestSchema.safeParse({}).success).toBe(false);
    expect(CreateProjectRequestSchema.safeParse({ path: "   " }).success).toBe(false);
    expect(CreateProjectRequestSchema.safeParse({ path: "/a", name: " " }).success).toBe(false);
    expect(CreateProjectRequestSchema.safeParse({ path: "/a", id: "x" }).success).toBe(false);
  });

  it("accepts an update of the name or the prompt", () => {
    expect(UpdateProjectRequestSchema.parse({ name: "B" })).toEqual({ name: "B" });
    expect(UpdateProjectRequestSchema.parse({ reviewPrompt: "Check it" }).reviewPrompt).toBe(
      "Check it",
    );
  });

  it("rejects an empty update, a path change, an empty or oversized prompt", () => {
    expect(UpdateProjectRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateProjectRequestSchema.safeParse({ path: "/b" }).success).toBe(false);
    expect(UpdateProjectRequestSchema.safeParse({ reviewPrompt: "  " }).success).toBe(false);
    expect(ReviewPromptSchema.safeParse("x".repeat(20_001)).success).toBe(false);
  });

  it("parses a project list and requires updatedAt", () => {
    const listOutput = ipcContract["projects:list"].output;
    expect(listOutput.parse([project])).toHaveLength(1);
    const { updatedAt: _omitted, ...withoutUpdatedAt } = project;
    expect(listOutput.safeParse([withoutUpdatedAt]).success).toBe(false);
  });

  it("ships a default prompt that passes its own validation", () => {
    expect(ReviewPromptSchema.safeParse(DEFAULT_REVIEW_PROMPT).success).toBe(true);
  });

  it("carries the quarantine in the project and takes only a project id to lift it", () => {
    const { input, output } = ipcContract["projects:trustGit"];
    expect(input.parse({ projectId: "p1" })).toEqual({ projectId: "p1" });
    expect(input.safeParse({}).success).toBe(false);
    expect(input.safeParse({ projectId: "p1", path: "/x" }).success).toBe(false);
    expect(output.parse({ ...project, gitQuarantined: true }).gitQuarantined).toBe(true);
    expect(output.safeParse({ ...project, gitQuarantined: undefined }).success).toBe(false);
  });

  it("answers a trust preview with the recorded and the found git dirs, or a problem", () => {
    const { input, output } = ipcContract["projects:trustPreview"];
    expect(input.parse({ projectId: "p1" })).toEqual({ projectId: "p1" });
    const dirs = { gitDir: "/r/.git", commonDir: "/r/.git" };
    expect(output.parse({ recorded: dirs, found: dirs, problem: null, pause: null }).found).toEqual(
      dirs,
    );
    expect(
      output.parse({ recorded: null, found: null, problem: "Close it first", pause: null }).problem,
    ).toBe("Close it first");
    expect(output.safeParse({ recorded: dirs, found: dirs, problem: null }).success).toBe(false);
    expect(output.safeParse({ recorded: dirs, found: dirs, pause: null }).success).toBe(false);
    expect(
      output.safeParse({ recorded: { gitDir: "/x" }, found: null, problem: null, pause: null })
        .success,
    ).toBe(false);
  });

  it("carries why a project was paused, or null when it is not paused", () => {
    const { output } = ipcContract["projects:trustPreview"];
    const base = { recorded: null, found: null, problem: null };
    const pause = { reason: "its .git was replaced", at: "2026-12-09T10:00:00.000Z" };
    expect(output.parse({ ...base, pause }).pause).toEqual(pause);
    expect(output.parse({ ...base, pause: { reason: null, at: null } }).pause?.reason).toBeNull();
    expect(
      output.safeParse({ ...base, pause: { reason: "x".repeat(2001), at: null } }).success,
    ).toBe(false);
    expect(output.safeParse({ ...base, pause: { reason: "x", at: null, extra: 1 } }).success).toBe(
      false,
    );
    expect(output.safeParse(base).success).toBe(false);
  });
});
