import { cpSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Project } from "@problem/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../../src/main/db/database.ts";
import { AppFailure, silentLogger } from "../../../src/main/errors.ts";
import { createHandlers, type HandlerDeps } from "../../../src/main/ipc/handlers.ts";
import {
  createProjectService,
  type ProjectService,
  TRUST_COOLDOWN_MS,
} from "../../../src/main/projects/service.ts";
import type { TrustRequest } from "../../../src/main/projects/trustDialog.ts";
import { getProjectGit, quarantineProject } from "../../../src/main/reviews/gitRecord.ts";
import { initRepo, makeTempDir } from "../gitFixture.ts";

/** "Trust this project's git again" through the handler, with a real project service and repository. */
describe("projects:trustGit", () => {
  let cleanup: () => Promise<void>;
  let db: DatabaseSync;
  let repo: string;
  let projects: ProjectService;
  let project: Project;
  let clock = 1_000_000;
  let confirmTrust: ReturnType<typeof vi.fn<(request: TrustRequest) => Promise<boolean>>>;

  const trust = (projectId = project.id) => {
    // Only the service this handler calls is present.
    const handlers = createHandlers({ projects, log: silentLogger } as unknown as HandlerDeps);
    return handlers["projects:trustGit"]({ projectId });
  };
  const failure = async (action: () => unknown) => {
    try {
      await action();
    } catch (error) {
      if (error instanceof AppFailure) return error;
      throw error;
    }
    throw new Error("expected an AppFailure");
  };
  const paused = () => projects.list().find((p) => p.id === project.id)?.gitQuarantined;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = await makeTempDir());
    repo = join(dir, "repo");
    db = openDatabase(":memory:");
    mkdirSync(repo);
    initRepo(repo);
    clock = 1_000_000;
    confirmTrust = vi.fn(async () => true);
    projects = createProjectService({
      db,
      home: dir,
      log: silentLogger,
      confirmTrust: (request) => confirmTrust(request),
      now: () => clock,
    });
    project = await projects.create({ path: repo });
    quarantineProject(db, project.id, "hooks/post-checkout added");
  });
  afterEach(async () => {
    db.close();
    await cleanup();
  });

  it("lifts the pause after a confirmation, which was shown the reason and the dirs", async () => {
    const recorded = getProjectGit(db, project.id);
    await expect(trust()).resolves.toMatchObject({ id: project.id, gitQuarantined: false });
    expect(paused()).toBe(false);
    expect(confirmTrust).toHaveBeenCalledTimes(1);
    const request = confirmTrust.mock.calls[0]?.[0];
    expect(request).toMatchObject({
      projectName: project.name,
      path: project.path,
      reason: "hooks/post-checkout added",
      recorded: { gitDir: recorded?.gitDir, commonDir: recorded?.commonDir },
      found: { gitDir: recorded?.gitDir, commonDir: recorded?.commonDir },
    });
  });

  it("keeps the pause and the record when the user cancels", async () => {
    const before = getProjectGit(db, project.id);
    confirmTrust.mockResolvedValue(false);
    const error = await failure(trust);
    expect(error.code).toBe("trust_cancelled");
    expect(paused()).toBe(true);
    expect(getProjectGit(db, project.id)).toEqual(before);
    // Nothing is stuck: after the cooldown the user can be asked again.
    clock += TRUST_COOLDOWN_MS;
    confirmTrust.mockResolvedValue(true);
    await expect(trust()).resolves.toMatchObject({ gitQuarantined: false });
  });

  it("refuses when the .git was swapped while the dialog was open, and stays paused", async () => {
    const before = getProjectGit(db, project.id);
    confirmTrust.mockImplementation(async () => {
      const git = join(repo, ".git");
      cpSync(git, `${git}-copy`, { recursive: true });
      rmSync(git, { recursive: true });
      renameSync(`${git}-copy`, git);
      return true;
    });
    const error = await failure(trust);
    expect(error.code).toBe("checkout_failed");
    expect(error.message).toMatch(/changed while you were deciding/);
    expect(paused()).toBe(true);
    expect(getProjectGit(db, project.id)).toEqual(before);
  });

  it("refuses a second call while the confirmation is open, and allows one after it", async () => {
    let answer: (value: boolean) => void = () => {};
    confirmTrust.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const first = trust();
    // Let the first call reach its dialog.
    await vi.waitFor(() => expect(confirmTrust).toHaveBeenCalledTimes(1));
    const second = await failure(trust);
    expect(second.code).toBe("checkout_busy");
    expect(confirmTrust).toHaveBeenCalledTimes(1);

    answer(true);
    await expect(first).resolves.toMatchObject({ gitQuarantined: false });
    // Lifted: nothing is paused any more, so there is nothing to ask about.
    expect((await failure(trust)).code).toBe("invalid_request");
  });

  it("does not ask again for 60 seconds after a cancel, and then does", async () => {
    confirmTrust.mockResolvedValue(false);
    expect((await failure(trust)).code).toBe("trust_cancelled");
    clock += TRUST_COOLDOWN_MS - 1000;
    const refused = await failure(trust);
    expect(refused.code).toBe("checkout_busy");
    expect(refused.message).toMatch(/in 1 seconds/);
    expect(confirmTrust).toHaveBeenCalledTimes(1);
    clock += 1000;
    confirmTrust.mockResolvedValue(true);
    await expect(trust()).resolves.toMatchObject({ gitQuarantined: false });
  });

  it("allows one confirmation at a time in the whole app, not one per project", async () => {
    const other = join(dirname(repo), "other");
    mkdirSync(other);
    initRepo(other);
    const second = await projects.create({ path: other });
    quarantineProject(db, second.id, "x");
    let answer: (value: boolean) => void = () => {};
    confirmTrust.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const first = trust();
    await vi.waitFor(() => expect(confirmTrust).toHaveBeenCalledTimes(1));
    expect((await failure(() => trust(second.id))).code).toBe("checkout_busy");
    answer(true);
    await first;
  });

  it("does not ask about a project that is not paused", async () => {
    const other = join(dirname(repo), "fine");
    mkdirSync(other);
    initRepo(other);
    const fine = await projects.create({ path: other });
    const error = await failure(() => trust(fine.id));
    expect(error.code).toBe("invalid_request");
    expect(error.message).toMatch(/not paused/);
    expect(confirmTrust).not.toHaveBeenCalled();
  });

  it("a cancel on one project holds back the dialog for every project", async () => {
    const other = join(dirname(repo), "second");
    mkdirSync(other);
    initRepo(other);
    const second = await projects.create({ path: other });
    quarantineProject(db, second.id, "x");
    confirmTrust.mockResolvedValue(false);
    expect((await failure(trust)).code).toBe("trust_cancelled");
    clock += 30_000;
    const refused = await failure(() => trust(second.id));
    expect(refused.code).toBe("checkout_busy");
    expect(confirmTrust).toHaveBeenCalledTimes(1);
  });

  it("a .git that changed while the dialog was open also starts the cooldown", async () => {
    confirmTrust.mockImplementation(async () => {
      const gitDir = join(repo, ".git");
      cpSync(gitDir, `${gitDir}-copy`, { recursive: true });
      rmSync(gitDir, { recursive: true });
      renameSync(`${gitDir}-copy`, gitDir);
      return true;
    });
    expect((await failure(trust)).message).toMatch(/while you were deciding/);
    expect((await failure(trust)).code).toBe("checkout_busy");
    expect(confirmTrust).toHaveBeenCalledTimes(1);
  });

  it("does not ask when the project is unknown", async () => {
    expect((await failure(() => trust("nope"))).code).toBe("project_not_found");
    expect(confirmTrust).not.toHaveBeenCalled();
  });
});
