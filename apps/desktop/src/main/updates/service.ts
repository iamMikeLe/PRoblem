import type { AppEvent, UpdateInfo, UpdateState } from "@problem/shared";
import { AppFailure, type Logger } from "../errors.ts";

/** What the service needs from `electron-updater`'s `autoUpdater`; `updates/adapter.ts` adapts it. */
export interface Updater {
  /** Installing happens only on the user's click, never when the app quits. */
  autoInstallOnAppQuit: boolean;
  /**
   * Always false: a feed whose version is lower than the running one is ignored. It does not
   * stop a higher-version yml pointing at an older build (ADR 0020).
   */
  allowDowngrade: boolean;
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
  /** True while a review is running: restarting then would cut it off. */
  busy?: () => boolean;
}

export interface UpdateService {
  info(): UpdateInfo;
  /** Checks now. Never throws: a failure becomes the `error` state. */
  check(): Promise<UpdateState>;
  /** Quits and installs; only when an update is downloaded, and once. */
  install(): void;
  /** Throws `review_busy` while the app waits to restart: a new review turn would be cut off. */
  assertNotInstalling(): void;
  /**
   * Runs `task` (creating a review) unless the app is restarting; while it runs, `install()` is
   * refused, because the new review's first turn would start during the quit.
   */
  guardStart<T>(task: () => Promise<T>): Promise<T>;
  /** Checks once and then every `intervalMs`, when enabled. */
  start(): void;
  stop(): void;
}

const FOUR_HOURS = 4 * 60 * 60 * 1000;
const MIN_GAP_MS = 60 * 1000;
/** How long `installing` may last before the restart counts as failed. */
const RESTART_TIMEOUT_MS = 60 * 1000;

export function createUpdateService({
  updater,
  broadcast,
  log,
  version,
  enabled,
  intervalMs = FOUR_HOURS,
  busy = () => false,
}: UpdateServiceDeps): UpdateService {
  let state: UpdateState = { status: "idle" };
  let timer: NodeJS.Timeout | undefined;
  let checking = false;
  let lastCheck = 0;
  let availableSince = 0;
  let starting = 0;
  let restartTimer: NodeJS.Timeout | undefined;

  function set(next: UpdateState): void {
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    if (next.status === "available" && state.status !== "available") availableSince = Date.now();
    state = next;
    if (next.status !== "installing") clearTimeout(restartTimer);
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
    updater.autoInstallOnAppQuit = false;
    updater.allowDowngrade = false;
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
    // Never replace a finished or running download with a new check, and keep a minute between
    // checks (the button, the timer and a burst of clicks share this).
    // A download that makes no progress (no `error`, no `downloaded`) must not block checks for
    // good: after a whole interval, look again.
    const stalled =
      state.status === "available" && Date.now() - availableSince >= intervalMs - MIN_GAP_MS;
    const waiting =
      state.status === "downloaded" ||
      state.status === "installing" ||
      (state.status === "available" && !stalled);
    if (!enabled || waiting || checking || Date.now() - lastCheck < MIN_GAP_MS) return state;
    checking = true;
    lastCheck = Date.now();
    set({ status: "checking" });
    try {
      await updater.checkForUpdates();
    } catch (error) {
      fail(error);
    } finally {
      checking = false;
    }
    return state;
  }

  function assertNotInstalling(): void {
    if (state.status === "installing") {
      throw new AppFailure("review_busy", "PRoblem is restarting to update. Try again after.");
    }
  }

  return {
    info: () => ({ version, enabled, state }),
    check,
    install() {
      if (state.status !== "downloaded") {
        throw new AppFailure("invalid_request", "No update has been downloaded yet.");
      }
      if (busy() || starting > 0) {
        throw new AppFailure(
          "review_busy",
          "A review is still running. Restart when it has finished, or stop it first.",
        );
      }
      // Squirrel may take a few seconds to fetch the zip before the app quits.
      set({ status: "installing", version: state.version });
      try {
        updater.quitAndInstall();
      } catch (error) {
        fail(error);
        return;
      }
      // If the app never quits, do not stay "Restarting" for good.
      restartTimer = setTimeout(() => {
        if (state.status === "installing") fail(new Error("Restart did not happen"));
      }, RESTART_TIMEOUT_MS);
      restartTimer.unref();
    },
    async guardStart(task) {
      assertNotInstalling();
      starting += 1;
      try {
        return await task();
      } finally {
        starting -= 1;
      }
    },
    assertNotInstalling,
    start() {
      if (!enabled || timer) return;
      void check();
      timer = setInterval(() => void check(), intervalMs);
      timer.unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      clearTimeout(restartTimer);
    },
  };
}
