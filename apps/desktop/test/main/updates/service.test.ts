import type { AppEvent } from "@problem/shared";
import { describe, expect, it, vi } from "vitest";
import { AppFailure, silentLogger } from "../../../src/main/errors.ts";
import { createUpdateService, type Updater } from "../../../src/main/updates/service.ts";

type Payload = { version: string } | Error | undefined;

function fakeUpdater(check: () => Promise<unknown>) {
  const listeners = new Map<string, (payload?: Payload) => void>();
  const updater: Updater = {
    on: (event, listener) => void listeners.set(event, listener),
    checkForUpdates: vi.fn(check),
    quitAndInstall: vi.fn(),
  };
  return { updater, fire: (event: string, payload?: Payload) => listeners.get(event)?.(payload) };
}

function setup(options: { enabled?: boolean; check?: () => Promise<unknown> } = {}) {
  const fake = fakeUpdater(options.check ?? (async () => null));
  const events: AppEvent[] = [];
  const service = createUpdateService({
    updater: fake.updater,
    broadcast: (event) => events.push(event),
    log: silentLogger,
    version: "0.1.0",
    enabled: options.enabled ?? true,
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
});
