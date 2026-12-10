import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizeFindingPath } from "../../../src/main/findings/paths.ts";

describe("normalizeFindingPath", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "problem-findings-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("stores paths relative to the repository root", () => {
    const root = realpathSync(dir);
    expect(normalizeFindingPath("src/a.ts", dir)).toBe("src/a.ts");
    expect(normalizeFindingPath("./src/../src/a.ts", dir)).toBe("src/a.ts");
    expect(normalizeFindingPath(join(dir, "src/a.ts"), dir)).toBe("src/a.ts");
    expect(normalizeFindingPath(join(root, "src/a.ts"), dir)).toBe("src/a.ts");
    for (const bad of [
      "../x",
      "/etc/passwd",
      "~/x",
      ".git/config",
      ".GIT/config",
      "sub/.git/HEAD",
      ".",
      `${dir}-other/a.ts`,
    ]) {
      expect(normalizeFindingPath(bad, dir), bad).toBeUndefined();
    }
  });

  it("refuses a path through a symlink only when opening it (reporting stores the text)", () => {
    // Reporting is about text; the editor checks the real path (test/main/editor).
    mkdirSync(join(dir, "src"));
    symlinkSync("/etc", join(dir, "link"));
    expect(normalizeFindingPath("link/passwd", dir)).toBe("link/passwd");
  });
});
