import type { AppEvent } from "@problem/shared";
import { describe, expect, it, vi } from "vitest";
import { AppFailure, silentLogger } from "../../../src/main/errors.ts";
import { createUpdateService, type Updater } from "../../../src/main/updates/service.ts";

type Payload = { version: string } | Error | undefined;

function fakeUpdater(check: () => Promise<unknown>) {
  const listeners = new Map<string, (payload?: Payload) => void>();
  const updater: Updater = {
    autoInstallOnAppQuit: true,
    allowDowngrade: true,
    on: (event, listener) => void listeners.set(event, listener),
    checkForUpdates: vi.fn(check),
    quitAndInstall: vi.fn(),
  };
  return { updater, fire: (event: string, payload?: Payload) => listeners.get(event)?.(payload) };
}

function setup(
  options: { enabled?: boolean; busy?: boolean; check?: () => Promise<unknown> } = {},
) {
  const fake = fakeUpdater(options.check ?? (async () => null));
  const events: AppEvent[] = [];
  const service = createUpdateService({
    updater: fake.updater,
    broadcast: (event) => events.push(event),
    log: silentLogger,
    version: "0.1.0",
    enabled: options.enabled ?? true,
    busy: () => options.busy ?? false,
  });
  const states = () => events.map((e) => (e.type === "app.update" ? e.state.status : e.type));
  return { ...fake, service, states };
}

describe("update service", () => {
  it("reports checking, available and downloaded, and installs on request", async () => {
    const { service, fire, states, updater } = setup();
    expect(service.info()).toEqual({ version: "0.1.0", enabled: true, state: { status: "idle" } });

    await service.check();
    fire("update-available", { version: "0.2.0" });
    fire("update-downloaded", { version: "0.2.0" });

    expect(states()).toEqual(["checking", "available", "downloaded"]);
    expect(service.info().state).toEqual({ status: "downloaded", version: "0.2.0" });
    service.install();
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
  });

  it("goes back to idle when there is no newer version", () => {
    const { service, fire } = setup();
    fire("checking-for-update");
    fire("update-not-available");
    expect(service.info().state).toEqual({ status: "idle" });
  });

  it("reports an error without throwing, from the event and from a failed check", async () => {
    const { service, fire } = setup({ check: async () => Promise.reject(new Error("offline")) });
    expect(() => fire("error", new Error("signature mismatch"))).not.toThrow();
    expect(service.info().state).toEqual({ status: "error", message: "signature mismatch" });
    await expect(service.check()).resolves.toEqual({ status: "error", message: "offline" });
  });

  it("does not install before an update is downloaded", () => {
    const { service, updater } = setup();
    expect(() => service.install()).toThrow(AppFailure);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("never checks when disabled (development builds, end-to-end tests)", async () => {
    const { service, updater } = setup({ enabled: false });
    service.start();
    expect(await service.check()).toEqual({ status: "idle" });
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    expect(service.info().enabled).toBe(false);
  });

  it("installs only on request, never when the app quits", () => {
    const { updater } = setup();
    expect(updater.autoInstallOnAppQuit).toBe(false);
  });

  it("does not restart while a review is running", () => {
    const { service, fire, updater } = setup({ busy: true });
    fire("update-downloaded", { version: "0.2.0" });
    expect(() => service.install()).toThrow(/review is still running/);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("refuses a second install and new review turns once it is restarting", () => {
    const { service, fire, updater, states } = setup();
    fire("update-downloaded", { version: "0.2.0" });
    expect(() => service.assertNotInstalling()).not.toThrow();
    service.install();
    expect(service.info().state).toEqual({ status: "installing", version: "0.2.0" });
    expect(() => service.install()).toThrow(AppFailure);
    expect(() => service.assertNotInstalling()).toThrow(/restarting/);
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
    expect(states().at(-1)).toBe("installing");
  });

  it("goes back to the error state when the restart fails", () => {
    const { service, fire } = setup();
    fire("update-downloaded", { version: "0.2.0" });
    service.install();
    fire("error", new Error("zip missing"));
    expect(service.info().state).toEqual({ status: "error", message: "zip missing" });
    expect(() => service.assertNotInstalling()).not.toThrow();
  });

  it("never allows a downgrade", () => {
    expect(setup().updater.allowDowngrade).toBe(false);
  });

  it("lets a check run again when a download has stalled for a whole interval", async () => {
    vi.useFakeTimers();
    try {
      const { service, fire, updater } = setup();
      await service.check();
      fire("update-available", { version: "0.2.0" });
      vi.setSystemTime(Date.now() + 4 * 60 * 60 * 1000 - 61 * 1000);
      await service.check();
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.now() + 2000);
      await service.check();
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses an install while a review is being created, and creating once restarting", async () => {
    const { service, fire, updater } = setup();
    fire("update-downloaded", { version: "0.2.0" });
    let finish: () => void = () => {};
    const creating = service.guardWork(
      "create",
      () => new Promise<string>((r) => (finish = () => r("ok"))),
    );
    expect(() => service.install()).toThrow(/still being set up/);
    finish();
    await expect(creating).resolves.toBe("ok");
    service.install();
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
    await expect(service.guardWork("create", async () => "x")).rejects.toThrow(/restarting/);
  });

  it("releases the guard when creating fails", async () => {
    const { service, fire } = setup();
    fire("update-downloaded", { version: "0.2.0" });
    await expect(
      service.guardWork("create", async () => Promise.reject(new Error("boom"))),
    ).rejects.toThrow("boom");
    expect(() => service.install()).not.toThrow();
  });

  it("goes to the error state when quitAndInstall throws", () => {
    const { service, fire, updater } = setup();
    fire("update-downloaded", { version: "0.2.0" });
    vi.mocked(updater.quitAndInstall).mockImplementation(() => {
      throw new Error("no quit");
    });
    expect(() => service.install()).not.toThrow();
    expect(service.info().state).toEqual({ status: "error", message: "no quit" });
  });

  it("refuses an install while a refresh or close is running", async () => {
    const { service, fire } = setup();
    fire("update-downloaded", { version: "0.2.0" });
    let finish: () => void = () => {};
    const running = service.guardWork(
      "change",
      () => new Promise<null>((r) => (finish = () => r(null))),
    );
    expect(() => service.install()).toThrow(/refreshed or closed/);
    finish();
    await running;
    expect(() => service.install()).not.toThrow();
  });

  it("says a post is in flight when it holds the restart back", async () => {
    const { service, fire } = setup();
    fire("update-downloaded", { version: "0.2.0" });
    let finish: () => void = () => {};
    const posting = service.guardWork(
      "post",
      () => new Promise<null>((r) => (finish = () => r(null))),
    );
    expect(() => service.install()).toThrow(/posted to GitHub/);
    finish();
    await posting;
    expect(() => service.install()).not.toThrow();
  });

  it("keeps refusing new turns after a slow restart, and says so", () => {
    vi.useFakeTimers();
    try {
      const first = setup();
      first.fire("update-downloaded", { version: "0.2.0" });
      first.service.install();
      vi.advanceTimersByTime(59_000);
      expect(first.service.info().state).toEqual({ status: "installing", version: "0.2.0" });
      vi.advanceTimersByTime(2_000);
      expect(first.service.info().state).toEqual({
        status: "installing",
        version: "0.2.0",
        slow: true,
      });
      expect(() => first.service.assertNotInstalling()).toThrow(AppFailure);
      expect(() => first.service.install()).toThrow(AppFailure);

      const second = setup();
      second.fire("update-downloaded", { version: "0.2.0" });
      second.service.install();
      second.service.stop();
      vi.advanceTimersByTime(120_000);
      expect(second.service.info().state).toEqual({ status: "installing", version: "0.2.0" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("skips a check right after another and while a download is running", async () => {
    const { service, fire, updater } = setup();
    await service.check();
    await service.check();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    fire("update-available", { version: "0.2.0" });
    expect((await service.check()).status).toBe("available");
  });
});
