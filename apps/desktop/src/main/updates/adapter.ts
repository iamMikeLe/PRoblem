import type { Updater } from "./service.ts";

/** The part of electron-updater's `autoUpdater` the app uses. */
export type RawUpdater = Updater;

/**
 * Wraps `autoUpdater` for the service. The settings are accessors, so a write reaches the shared
 * `autoUpdater` instance, not a copy; `index.ts` is the only file that imports electron-updater.
 */
export function adaptUpdater(raw: RawUpdater): Updater {
  return {
    get autoInstallOnAppQuit() {
      return raw.autoInstallOnAppQuit;
    },
    set autoInstallOnAppQuit(value: boolean) {
      raw.autoInstallOnAppQuit = value;
    },
    get allowDowngrade() {
      return raw.allowDowngrade;
    },
    set allowDowngrade(value: boolean) {
      raw.allowDowngrade = value;
    },
    on: (event, listener) => raw.on(event, listener),
    checkForUpdates: () => raw.checkForUpdates(),
    quitAndInstall: () => raw.quitAndInstall(),
  };
}
