import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppFailure } from "../../../src/main/errors.ts";
import { insertFinding, setVerdict } from "../../../src/main/findings/repository.ts";
import {
  answer,
  comment,
  createGitHubContext,
  type GitHubContext,
  PR_URL,
  prInfo,
  prSource,
  SHA,
} from "./fixture.ts";

describe("GitHub review posting", () => {
  let context: GitHubContext;
  let db: GitHubContext["db"];
  let gh: GitHubContext["gh"];
  let github: GitHubContext["github"];
  let activity: GitHubContext["activity"];

  beforeEach(async () => {
    context = await createGitHubContext();
    ({ db, gh, github, activity } = context);
    seedFindings();
  });

  afterEach(async () => {
    await context.close();
  });

  const at = new Date("2026-11-18T10:00:00.000Z");
  const add = (
    title: string,
    file: string | null,
    line: number | null,
    problem = "p",
    reproduction = "",
  ) =>
    insertFinding(
      db,
      "r1",
      { severity: "major", title, file, line, problem, suggestion: "s", reproduction },
      at,
    );

  function seedFindings() {
    context.addReview("r1", prSource);
    add("On a changed line", "src/app.ts", 11, "Ping @alice and @org/team please");
    add("Outside the diff", "src/app.ts", 90);
    add("Whole change", null, null);
    add("Dismissed", "src/app.ts", 12);
    add("Other file", "README.md", 3);
    setVerdict(db, "r1", 1, "accepted", at);
    setVerdict(db, "r1", 3, "accepted", at);
    setVerdict(db, "r1", 4, "dismissed", at);
  }

  it("does not pre-select an accepted security finding: posting it makes it public", async () => {
    const number = insertFinding(
      db,
      "r1",
      {
        severity: "blocker",
        securityCategory: "secrets",
        title: "Key in .env.example",
        file: "src/app.ts",
        line: 11,
        problem: "p",
        suggestion: "s",
        reproduction: "",
      },
      at,
    );
    setVerdict(db, "r1", number, "accepted", at);
    const preview = await github.preview("r1");
    if (preview.status !== "ok") throw new Error(preview.status);
    const item = preview.items.find((i) => i.number === number);
    expect(item).toMatchObject({ placement: "inline", selected: false });
    // Other accepted findings are still pre-selected.
    expect(preview.items.find((i) => i.number === 1)?.selected).toBe(true);
  });

  it("previews each finding's exact text and place, pre-selecting accepted ones", async () => {
    const preview = await github.preview("r1");
    if (preview.status !== "ok") throw new Error(preview.status);
    expect(preview.upToDate).toBe(true);
    expect(preview.items.map((i) => [i.number, i.placement, i.reason, i.selected])).toEqual([
      [1, "inline", null, true],
      [2, "summary", "line 90 is not part of the diff", false],
      [3, "summary", "it is about the change as a whole", true],
      [5, "summary", "README.md is not changed in the pull request", false],
    ]);
    expect(preview.items[0]?.text).toBe(
      "**Major: On a changed line**\n\nPing @​alice and @​org/team please\n\n**Suggestion:** s",
    );
    expect(preview.items[1]?.text).toContain("**Major: Outside the diff** (`src/app.ts:90`)");
  });

  /** The findings with the preview's text, as the dialog sends them when nothing was edited. */
  async function unedited(...numbers: number[]) {
    const preview = await github.preview("r1");
    if (preview.status !== "ok") throw new Error(preview.status);
    return numbers.map((number) => {
      const item = preview.items.find((i) => i.number === number);
      if (!item) throw new Error(`#${number} is not offered`);
      return { number, text: item.text };
    });
  }

  it("posts inline comments and the summary at the review's head, then marks them posted", async () => {
    const result = await github.post({
      id: "r1",
      event: "REQUEST_CHANGES",
      body: "Two things.",
      findings: await unedited(1, 3),
    });
    expect(result).toEqual({ url: `${PR_URL}#pullrequestreview-1` });
    expect(activity.list().map((item) => item.detail)).toEqual([
      { kind: "posted", findings: 2, url: `${PR_URL}#pullrequestreview-1`, submittedAt: null },
    ]);

    expect(gh.postReview).toHaveBeenCalledWith("acme/payments", 7, {
      commit_id: SHA("a"),
      event: "REQUEST_CHANGES",
      body: "Two things.\n\n---\n\n**Major: Whole change**\n\np\n\n**Suggestion:** s",
      comments: [
        {
          path: "src/app.ts",
          line: 11,
          side: "RIGHT",
          body: "**Major: On a changed line**\n\nPing @​alice and @​org/team please\n\n**Suggestion:** s",
        },
      ],
    });
    const preview = await github.preview("r1");
    if (preview.status !== "ok") throw new Error(preview.status);
    expect(preview.items.find((i) => i.number === 1)).toMatchObject({
      postedUrl: `${PR_URL}#pullrequestreview-1`,
      selected: false,
    });
  });

  it("posts the text the user edited, as written, at the place the preview decides", async () => {
    const [inline, summary] = await unedited(1, 3);
    if (!inline || !summary) throw new Error("not offered");
    const edited = "**Major: Retries never stop**\n\ncc @alice, see `retry()`.";
    await github.post({
      id: "r1",
      event: "COMMENT",
      body: "",
      findings: [{ number: 1, text: edited }, summary],
    });
    expect(gh.postReview).toHaveBeenCalledWith("acme/payments", 7, {
      commit_id: SHA("a"),
      event: "COMMENT",
      // Unedited: Claude's text, mentions neutralized.
      body: "**Major: Whole change**\n\np\n\n**Suggestion:** s",
      comments: [
        // Edited: the user's own words, a mention they typed included.
        { path: "src/app.ts", line: 11, side: "RIGHT", body: edited },
      ],
    });
    expect(inline.text).toContain("@\u200Balice");
  });

  it("never lists the user's own post as new comments, even when GitHub's clock is ahead", async () => {
    await github.conversation("r1");
    gh.postReview.mockResolvedValue({
      html_url: `${PR_URL}#pullrequestreview-2`,
      submitted_at: "2099-01-01T00:00:00Z",
    });
    await github.post({
      id: "r1",
      event: "COMMENT",
      body: "",
      findings: [{ number: 1, text: "t" }],
    });
    context.setGraphqlAnswer(
      answer({
        comments: [comment("MINE", "me", "My finding", "2099-01-01T00:00:00Z")],
      }),
    );
    await github.conversation("r1");
    expect(activity.list().map((item) => item.detail.kind)).toEqual(["posted"]);
  });

  it("never posts a finding twice, and marks a post GitHub did not confirm as posted", async () => {
    await github.post({
      id: "r1",
      event: "COMMENT",
      body: "",
      findings: [{ number: 1, text: "t" }],
    });
    await expect(
      github.post({ id: "r1", event: "COMMENT", body: "", findings: [{ number: 1, text: "t" }] }),
    ).rejects.toMatchObject({
      code: "already_posted",
    });
    gh.postReview.mockRejectedValueOnce(new AppFailure("post_uncertain", "?"));
    await expect(
      github.post({ id: "r1", event: "COMMENT", body: "", findings: [{ number: 3, text: "t" }] }),
    ).rejects.toMatchObject({
      code: "post_uncertain",
    });
    const preview = await github.preview("r1");
    if (preview.status !== "ok") throw new Error(preview.status);
    expect(preview.items.find((i) => i.number === 3)?.postedUrl).toBe(PR_URL);
    expect(gh.postReview).toHaveBeenCalledTimes(2);
  });

  it("puts everything in the summary when the pull request targets another base", async () => {
    gh.viewPullRequest.mockResolvedValue({ ...prInfo(SHA("a")), baseRefName: "develop" });
    const preview = await github.preview("r1");
    if (preview.status !== "ok") throw new Error(preview.status);
    expect(preview.items.every((i) => i.placement === "summary")).toBe(true);
    expect(preview.items[0]?.reason).toBe(
      "the pull request targets develop, this review compares with main",
    );
  });

  it("refuses a summary longer than GitHub accepts, counting the edited texts", async () => {
    await expect(
      github.post({
        id: "r1",
        event: "COMMENT",
        body: "y".repeat(59_000),
        findings: [{ number: 3, text: "x".repeat(9_000) }],
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(gh.postReview).not.toHaveBeenCalled();
  });

  it("refuses when the pull request moved on, or a finding cannot be posted", async () => {
    gh.viewPullRequest.mockResolvedValue(prInfo(SHA("f")));
    await expect(
      github.post({
        id: "r1",
        event: "COMMENT",
        body: "x",
        findings: [{ number: 1, text: "t" }],
      }),
    ).rejects.toMatchObject({
      code: "pr_moved",
    });
    gh.viewPullRequest.mockResolvedValue(prInfo(SHA("a")));
    await expect(
      github.post({
        id: "r1",
        event: "COMMENT",
        body: "x",
        findings: [{ number: 4, text: "t" }],
      }),
    ).rejects.toMatchObject({
      code: "finding_not_found",
    });
    // A number the review does not have, even next to a postable one.
    await expect(
      github.post({
        id: "r1",
        event: "COMMENT",
        body: "x",
        findings: [
          { number: 1, text: "t" },
          { number: 99, text: "t" },
        ],
      }),
    ).rejects.toMatchObject({ code: "finding_not_found" });
    expect(gh.postReview).not.toHaveBeenCalled();
  });
});
