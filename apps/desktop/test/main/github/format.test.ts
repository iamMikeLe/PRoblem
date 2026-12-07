import { neutralizeMentions } from "@problem/shared";
import { describe, expect, it } from "vitest";
import { formatFinding } from "../../../src/main/github/format.ts";
import { isGitHubUrl } from "../../../src/main/ipc/handlers.ts";
import { PR_URL } from "./fixture.ts";

describe("GitHub text", () => {
  it("puts the steps to reproduce between the problem and the suggestion", () => {
    const finding = {
      reviewId: "r1",
      number: 1,
      severity: "minor",
      securityCategory: null,
      title: "Crash on empty cart",
      file: "src/cart.ts",
      line: 4,
      problem: "It throws.",
      suggestion: "Guard it.",
      reproduction: "1. Ask @bob to run `total([])`.",
      verdict: "accepted",
      changedSinceVerdict: false,
      withdrawnReason: null,
      postedUrl: null,
      createdAt: "2026-11-18T10:00:00.000Z",
      updatedAt: "2026-11-18T10:00:00.000Z",
    } as const;
    expect(formatFinding(finding, false)).toBe(
      "**Minor: Crash on empty cart**\n\nIt throws.\n\n**How to reproduce:**\n\n" +
        "1. Ask @\u200Bbob to run `total([])`.\n\n**Suggestion:** Guard it.",
    );
    expect(formatFinding({ ...finding, reproduction: " " }, false)).not.toContain("reproduce");
  });

  it("neutralizes every mention, whatever surrounds it", () => {
    const z = "\u200B";
    expect(neutralizeMentions("@bob")).toBe(`@${z}bob`);
    expect(neutralizeMentions("_@octo_")).toBe(`_@${z}octo_`);
    expect(neutralizeMentions("`x`@octo")).toBe(`\`x\`@${z}octo`);
    expect(neutralizeMentions("@org/team")).toBe(`@${z}org/team`);
    expect(neutralizeMentions("a@b.c")).toBe(`a@${z}b.c`);
    expect(neutralizeMentions("@ alone")).toBe("@ alone");
  });

  it("opens only github.com links", () => {
    expect(isGitHubUrl(PR_URL)).toBe(true);
    for (const bad of [
      "http://github.com/a",
      "https://github.com.evil.io/a",
      "https://gist.github.com/a",
      "https://x@github.com/a",
      "file:///etc/passwd",
      "nope",
    ]) {
      expect(isGitHubUrl(bad), bad).toBe(false);
    }
  });
});
