import { describe, expect, it } from "vitest";
import { isDotGitName } from "../../../src/main/git/dotGit.ts";

describe("isDotGitName", () => {
  it.each([
    ".git",
    ".GIT",
    ".Git",
    ".git.",
    ".git ",
    ".git. .",
    "GIT~1",
    "git~12",
    ".git::$INDEX_ALLOCATION",
    ".git:stream",
  ])("is %j", (name) => {
    expect(isDotGitName(name)).toBe(true);
  });

  it.each([
    ".github",
    ".gitignore",
    "git~x",
    "git~",
    "git",
    ".gitmodules",
    "x.git",
    "",
    "...",
    ":.git",
  ])("is not %j", (name) => {
    expect(isDotGitName(name)).toBe(false);
  });
});
