import { describe, expect, it, vi } from "vitest";
import { AppFailure, silentLogger } from "../../../src/main/errors.ts";
import { createHandlers, type HandlerDeps } from "../../../src/main/ipc/handlers.ts";
import { createUpdateService } from "../../../src/main/updates/service.ts";

/** Handlers for an app that has been told to restart; every other service fails the test. */
function restartingHandlers() {
  const never = vi.fn();
  const listeners = new Map<string, (payload?: { version: string }) => void>();
  const updates = createUpdateService({
    updater: {
      autoInstallOnAppQuit: true,
      allowDowngrade: true,
      on: (event, listener) => void listeners.set(event, listener),
      checkForUpdates: async () => null,
      quitAndInstall: () => {},
    },
    broadcast: () => {},
    log: silentLogger,
    version: "0.1.0",
    enabled: true,
  });
  listeners.get("update-downloaded")?.({ version: "0.2.0" });
  updates.install();
  const reviews = { create: never, close: never, refresh: never, get: never };
  const github = { post: never };
  const sessions = { send: never, start: never, cancel: never, withoutTurns: never };
  // Only the members these handlers touch are present: the rest of the services is not needed.
  const deps = { updates, reviews, sessions, github, log: silentLogger } as unknown as HandlerDeps;
  return { handlers: createHandlers(deps), never };
}

describe("handlers while a refresh is running", () => {
  it("holds the restart back until the refresh has finished", async () => {
    let finish: () => void = () => {};
    const withoutTurns = vi.fn(
      (_id: string, task: () => unknown) =>
        new Promise((resolve) => {
          finish = () => resolve(task());
        }),
    );
    const listeners = new Map<string, (payload?: { version: string }) => void>();
    const updates = createUpdateService({
      updater: {
        autoInstallOnAppQuit: true,
        allowDowngrade: true,
        on: (event, listener) => void listeners.set(event, listener),
        checkForUpdates: async () => null,
        quitAndInstall: () => {},
      },
      broadcast: () => {},
      log: silentLogger,
      version: "0.1.0",
      enabled: true,
    });
    listeners.get("update-downloaded")?.({ version: "0.2.0" });
    const deps = {
      updates,
      reviews: { refresh: async () => null },
      sessions: { withoutTurns },
      log: silentLogger,
    } as unknown as HandlerDeps;
    const refreshing = createHandlers(deps)["reviews:refresh"]({ id: "r1" });
    expect(() => updates.install()).toThrow(AppFailure);
    finish();
    await refreshing;
    expect(() => updates.install()).not.toThrow();
  });
});

describe("handlers while a post is in flight", () => {
  it("holds the restart back until the post has finished", async () => {
    let finish: () => void = () => {};
    const post = vi.fn(() => new Promise((resolve) => (finish = () => resolve(null))));
    const listeners = new Map<string, (payload?: { version: string }) => void>();
    const updates = createUpdateService({
      updater: {
        autoInstallOnAppQuit: true,
        allowDowngrade: true,
        on: (event, listener) => void listeners.set(event, listener),
        checkForUpdates: async () => null,
        quitAndInstall: () => {},
      },
      broadcast: () => {},
      log: silentLogger,
      version: "0.1.0",
      enabled: true,
    });
    listeners.get("update-downloaded")?.({ version: "0.2.0" });
    const deps = { updates, github: { post }, log: silentLogger } as unknown as HandlerDeps;
    const posting = createHandlers(deps)["github:post"]({ id: "r1" } as never);
    expect(() => updates.install()).toThrow(/posted to GitHub/);
    finish();
    await posting;
    expect(() => updates.install()).not.toThrow();
  });
});

describe("handlers while the app restarts to update", () => {
  it.each([
    ["reviews:create", { projectId: "p1", kind: "branch", branch: "main" }],
    ["reviews:send", { id: "r1", text: "hi" }],
    ["reviews:refresh", { id: "r1" }],
    ["reviews:close", { id: "r1" }],
    ["github:post", { id: "r1" }],
  ] as const)("%s is refused with review_busy and reaches no service", async (channel, input) => {
    const { handlers, never } = restartingHandlers();
    const handler = handlers[channel] as (input: unknown) => unknown;
    const error = await Promise.resolve()
      .then(() => handler(input))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppFailure);
    expect(error).toMatchObject({ code: "review_busy" });
    expect(never).not.toHaveBeenCalled();
  });
});
