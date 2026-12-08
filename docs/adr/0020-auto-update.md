# 0020. Auto-update with electron-updater and GitHub Releases

- Status: accepted
- Date: 2026-12-07

## Context
The app has no way to update itself. The macOS build is signed and notarized (`release:mac`) and
released as a `.dmg` on GitHub. Constraints:
- **Single user, no server.** Updates must come from GitHub Releases.
- **macOS updates need a signed app** and a `zip`: the updater unpacks the zip, it cannot use the dmg.
- **Never surprise the user.** A running review must not be interrupted by a restart.
- **Development and end-to-end runs must never contact GitHub.**

## Options
1. **electron-updater 6.8.11** (MIT): reads `latest-mac.yml` from the release, downloads and
   verifies the zip, installs on `quitAndInstall`. Built to pair with electron-builder, which
   already builds the app. Con: a new dependency; it is listed in `dependencies` and, like the
   other packages, bundled into `out/main` by electron-vite (to be confirmed on a real release).
2. **Electron's built-in `autoUpdater`** (Squirrel.Mac): no dependency, but needs an update server
   speaking its JSON format; GitHub Releases does not.
3. **A "new version available" link** to the release page: nothing to sign or verify, but the user
   downloads and replaces the app by hand.

## Decision
- electron-updater, publishing to GitHub Releases from `release:mac` with `--publish always` as a
  **draft** release (the maintainer publishes it after checking the files). The mac targets are
  `dmg` and `zip`; `latest-mac.yml` is uploaded with them. `release:mac` needs `GH_TOKEN`.
- `main/updates/service.ts` is Electron-free: the updater is passed in (a small interface), and
  only `index.ts` imports `electron-updater`. It tracks one state (`idle`, `checking`,
  `available`, `downloaded`, `installing`, `error`), broadcasts every change as the `app.update` event, checks at
  start and every 4 hours, and never throws: a failed check is the `error` state.
- Channels `updates:get` (version, enabled, state), `updates:check` and `updates:install`.
  `install` fails unless an update is downloaded.
- The service is enabled only when `app.isPackaged` and not in the end-to-end test, so `pnpm dev`
  and `pnpm e2e` never check.
- The UI shows "Update ready - restart" in the title bar once downloaded; the app restarts only on
  that click. Settings shows the version and a "Check for updates" button.

## Consequences
- Updates download in the background and install only on the click: `autoInstallOnAppQuit` is
  turned off, so a normal quit never installs. The click is refused while a review is running
  (`review_busy`), because a restart would cut it off.
- Checks are at least a minute apart and skipped while a download runs.
- The updater verifies the zip's hash from `latest-mac.yml`, and macOS accepts only an app signed
  by the same developer, so a leaked `GH_TOKEN` cannot ship a new malicious binary. It can still
  downgrade every copy: a `latest-mac.yml` that claims a *higher* version but points at an older
  signed zip passes both checks. (An honestly older yml is ignored, because `allowDowngrade` is
  false.) Use a fine-grained, repo-only, short-lived token. Immutable releases do not stop a new
  release, only edits to old ones. The service sets `allowDowngrade = false` explicitly, through
  the adapter, and the code must **never set `autoUpdater.channel`**, which would turn downgrades
  on.
- After the click the service is `installing`: it refuses a second install and new review turns
  (`review_busy`) until the app quits, because Squirrel fetches the zip for a few seconds first.
  A review being created, refreshed, closed or posted also holds the restart back. The title bar
  shows "Restarting…". If the restart throws or fires the `error` event, the state becomes
  `error`.
- If the app has not quit after 60 seconds the state stays `installing` with `slow: true`, and the
  title bar shows "Restart is slow" (full text on hover: quit PRoblem and reopen it to finish
  updating). New turns stay refused: if Squirrel has already fetched the zip, it installs it on
  the next normal quit, which would cut a turn off; otherwise the update is offered again after
  the next start.
- A download that stays `available` without an error no longer blocks checks for good: after one
  check interval a new check may run.
- **Open:** that the `zip` from `release:mac` keeps the notarization ticket must be checked once
  on a real release (see the PR).
- Windows and Linux builds are not published, so they do not update.
