// Builds the signed and notarized macOS .dmg and .zip and uploads them, with latest-mac.yml, to a
// draft GitHub release (README, "Releasing"; ADR 0020). The installed app updates from the zip.
// The identity is always named, never auto-discovered, and notarization is required: a release
// that skipped either would not open with a double-click on other Macs.
import { execFileSync } from "node:child_process";

const identity = process.env.CSC_NAME?.trim();
const profile = process.env.APPLE_KEYCHAIN_PROFILE?.trim();
if (!identity || !profile) {
  console.error(
    'Set CSC_NAME (the Developer ID Application identity, e.g. "Jane Doe (TEAMID1234)") and ' +
      "APPLE_KEYCHAIN_PROFILE (a profile saved with `xcrun notarytool store-credentials`).",
  );
  process.exit(1);
}

if (!process.env.GH_TOKEN?.trim()) {
  console.error("Set GH_TOKEN (a GitHub token that can write releases of this repository).");
  process.exit(1);
}

const run = (command, args) => execFileSync(command, args, { stdio: "inherit" });
run("pnpm", ["exec", "electron-vite", "build"]);
run("pnpm", [
  "exec",
  "electron-builder",
  "--config",
  "electron-builder.yml",
  "--mac",
  "--publish",
  "always",
  `-c.mac.identity=${identity}`,
]);
