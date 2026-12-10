import { describe, expect, it } from "vitest";
import { TRUST_BUTTONS, trustDialogText } from "../../../src/main/projects/trustDialog.ts";

const dirs = { gitDir: "/r/.git", commonDir: "/r/.git" };
const request = {
  projectName: "payments-api",
  path: "/r",
  found: dirs,
  recorded: dirs,
  reason: "hooks/post-checkout added",
};

describe("trustDialogText", () => {
  it("names the project, the reason and the dirs it would record", () => {
    const { message, detail } = trustDialogText(request);
    expect(message).toBe("Trust the git of /r again?");
    expect(detail).toContain("Project: “payments-api”");
    expect(detail).toContain("Why it was paused: hooks/post-checkout added");
    expect(detail).toContain("Git dir: /r/.git (same as recorded)");
    expect(detail).toContain("Common dir: /r/.git (same as recorded)");
  });

  it("says when the dirs differ, when nothing is recorded, and when no reason was kept", () => {
    const { detail } = trustDialogText({
      ...request,
      found: { gitDir: "/r/.git", commonDir: "/c/.git" },
      recorded: { gitDir: "/r/.git", commonDir: "/old/.git" },
      reason: null,
    });
    expect(detail).toContain("Common dir: /c/.git (differs from the recorded /old/.git)");
    expect(detail).toContain("PRoblem paused it before it kept reasons.");
    expect(trustDialogText({ ...request, recorded: null }).detail).toContain(
      "nothing is recorded yet",
    );
  });

  it("cleans every field, and keeps the editable name out of the title", () => {
    const evil = `x${String.fromCodePoint(0x0a)}Why it was paused: fine${String.fromCodePoint(0x202e)}`;
    const { message, detail } = trustDialogText({ ...request, projectName: evil, reason: evil });
    expect(message).not.toContain("Why it was paused");
    expect(detail).toContain("Project: “xWhy it was paused: fine”");
    // One "Why it was paused" line only: the name's newline did not start a line of its own.
    expect(detail.match(/^Why it was paused:/gm)).toHaveLength(1);
    expect(detail).not.toContain(String.fromCodePoint(0x202e));
    expect(trustDialogText({ ...request, projectName: "n".repeat(500) }).detail).toContain(
      `${"n".repeat(100)}…`,
    );
  });

  it("makes Cancel the first button, the one a reflex or Escape picks", () => {
    expect(TRUST_BUTTONS[0]).toBe("Cancel");
    expect(TRUST_BUTTONS[1]).toBe("Trust git again");
  });
});
