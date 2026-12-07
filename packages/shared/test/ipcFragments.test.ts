import { describe, expect, it } from "vitest";
import { appContract } from "../src/ipc/app.ts";
import { changesContract } from "../src/ipc/changes.ts";
import { findingsContract } from "../src/ipc/findings.ts";
import { githubContract } from "../src/ipc/github.ts";
import { projectsContract } from "../src/ipc/projects.ts";
import { reviewsContract } from "../src/ipc/reviews.ts";
import { updatesContract } from "../src/ipc/updates.ts";

describe("per-feature ipc contracts", () => {
  it("declare each channel in exactly one file, so a spread never replaces a schema", () => {
    const keys = [
      projectsContract,
      reviewsContract,
      changesContract,
      githubContract,
      findingsContract,
      appContract,
      updatesContract,
    ].flatMap((fragment) => Object.keys(fragment));
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
  });
});
