import { cleanText } from "../git/safeRead.ts";

/** What the native confirmation of "Trust this project's git again" shows (ADR 0022). */
export interface TrustRequest {
  projectName: string;
  path: string;
  /** What trusting would record now. */
  found: { gitDir: string; commonDir: string };
  /** What is recorded now; `null` if nothing is. */
  recorded: { gitDir: string; commonDir: string } | null;
  /** Why PRoblem paused the project; `null` when it kept no reason. */
  reason: string | null;
}

export const TRUST_BUTTONS = ["Cancel", "Trust git again"] as const;

function sameAsRecorded(found: string, recorded: string | undefined): string {
  if (recorded === undefined) return "nothing is recorded yet";
  return found === recorded ? "same as recorded" : `differs from the recorded ${recorded}`;
}

/**
 * The text of the system dialog. It is built here, in the main process, from what the main process
 * read itself: nothing in it comes from the renderer.
 */
export function trustDialogText(request: TrustRequest): { message: string; detail: string } {
  // Every field can come from the renderer (the project's name) or from a folder a review could
  // write (reason, paths): cleaned, so none can add lines or controls of its own.
  const clean = (text: string) => cleanText(text, 300);
  const found = { gitDir: clean(request.found.gitDir), commonDir: clean(request.found.commonDir) };
  const recorded = request.recorded && {
    gitDir: clean(request.recorded.gitDir),
    commonDir: clean(request.recorded.commonDir),
  };
  const reason = request.reason === null ? null : cleanText(request.reason, 500);
  return {
    // The path, not the name: the name is editable from the renderer.
    message: `Trust the git of ${clean(request.path)} again?`,
    detail: [
      `Project: “${cleanText(request.projectName, 100)}”`,
      "PRoblem will read the folder's .git as it is now and run git on it from then on, including programs named in its config.",
      `Why it was paused: ${reason ?? "PRoblem paused it before it kept reasons."}`,
      `Git dir: ${found.gitDir} (${sameAsRecorded(found.gitDir, recorded?.gitDir)})`,
      `Common dir: ${found.commonDir} (${sameAsRecorded(found.commonDir, recorded?.commonDir)})`,
    ].join("\n\n"),
  };
}
