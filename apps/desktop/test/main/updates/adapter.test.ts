import { describe, expect, it, vi } from "vitest";
import { adaptUpdater, type RawUpdater } from "../../../src/main/updates/adapter.ts";

describe("updater adapter", () => {
  it("writes its settings to the wrapped updater and forwards the calls", () => {
    const raw: RawUpdater = {
      autoInstallOnAppQuit: true,
      allowDowngrade: true,
      on: vi.fn(),
      checkForUpdates: vi.fn(async () => null),
      quitAndInstall: vi.fn(),
    };
    const updater = adaptUpdater(raw);
    expect(updater.allowDowngrade).toBe(true);

    updater.autoInstallOnAppQuit = false;
    updater.allowDowngrade = false;
    expect(raw.autoInstallOnAppQuit).toBe(false);
    expect(raw.allowDowngrade).toBe(false);

    const listener = vi.fn();
    updater.on("error", listener);
    expect(raw.on).toHaveBeenCalledWith("error", listener);

    void updater.checkForUpdates();
    updater.quitAndInstall();
    expect(raw.checkForUpdates).toHaveBeenCalledOnce();
    expect(raw.quitAndInstall).toHaveBeenCalledOnce();
  });
});
