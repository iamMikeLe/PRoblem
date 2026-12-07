import type { AppEvent, UpdateInfo, UpdateState } from "@problem/shared";
import { AppFailure, type Logger } from "../errors.ts";

/** What the service needs from `electron-updater`'s `autoUpdater`; `index.ts` adapts it. */
export interface Updater {
  on(
    event:
      | "checking-for-update"
      | "update-available"
      | "update-not-available"
      | "update-downloaded"
      | "error",
    listener: (payload?: { version: string } | Error) => void,
  ): void;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(): void;
}

export interface UpdateServiceDeps {
  updater: Updater;
  broadcast: (event: AppEvent) => void;
  log: Logger;
  /** The running version. */
  version: string;
  /** False in development builds and end-to-end tests: the service then never checks. */
  enabled: boolean;
  /** How often to look again after the first check; default 4 hours. */
  intervalMs?: number;
}

export interface UpdateService {
  info(): UpdateInfo;
  /** Checks now. Never throws: a failure becomes the `error` state. */
  check(): Promise<UpdateState>;
  /** Quits and installs; only when an update is downloaded. */
  install(): void;
  /** Checks once and then every `intervalMs`, when enabled. */
  start(): void;
  stop(): void;
}

const FOUR_HOURS = 4 * 60 * 60 * 1000;

export function createUpdateService({
  updater,
  broadcast,
  log,
  version,
  enabled,
  intervalMs = FOUR_HOURS,
}: UpdateServiceDeps): UpdateService {
  let state: UpdateState = { status: "idle" };
  let timer: NodeJS.Timeout | undefined;

  function set(next: UpdateState): void {
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    broadcast({ type: "app.update", state });
  }

  const versionOf = (payload: unknown): string =>
    typeof payload === "object" && payload !== null && "version" in payload
      ? String(payload.version)
      : "";
  const fail = (error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error);
    log.error("update failed", { message });
    set({ status: "error", message });
  };

  if (enabled) {
    updater.on("checking-for-update", () => set({ status: "checking" }));
    updater.on("update-available", (info) =>
      set({ status: "available", version: versionOf(info) }),
    );
    updater.on("update-not-available", () => set({ status: "idle" }));
    updater.on("update-downloaded", (info) =>
      set({ status: "downloaded", version: versionOf(info) }),
    );
    updater.on("error", fail);
  }

  async function check(): Promise<UpdateState> {
    // Never replace a finished download with a new check: the restart prompt stays.
    if (!enabled || state.status === "downloaded") return state;
    set({ status: "checking" });
    try {
      await updater.checkForUpdates();
    } catch (error) {
      fail(error);
    }
    return state;
  }

  return {
    info: () => ({ version, enabled, state }),
    check,
    install() {
      if (state.status !== "downloaded") {
        throw new AppFailure("invalid_request", "No update has been downloaded yet.");
      }
      updater.quitAndInstall();
    },
    start() {
      if (!enabled || timer) return;
      void check();
      timer = setInterval(() => void check(), intervalMs);
      timer.unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
}
