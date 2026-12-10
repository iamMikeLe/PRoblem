import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { dialogClosed, findDialog } from "../../dialogs.ts";
import { renderApp } from "../../renderApp.tsx";
import { makeProject, removeBridge, stubBridge } from "../../stubBridge.ts";

const TRUST = "Trust this project's git again";
const PAUSED = "Reviews in this project are paused";

async function openProjects() {
  renderApp();
  fireEvent.click(screen.getByRole("button", { name: "Projects" }));
  return screen.findByRole("complementary", { name: "Projects" });
}

async function openConfirmation() {
  fireEvent.click(await screen.findByRole("button", { name: TRUST }));
  return findDialog(undefined, "alertdialog");
}

describe("a project whose git is paused", () => {
  afterEach(() => {
    cleanup();
    removeBridge();
  });

  it("shows no warning for a normal project", async () => {
    stubBridge([makeProject("p1", "payments-api")]);
    await openProjects();
    await screen.findByRole("heading", { level: 2, name: "payments-api" });
    expect(screen.queryByRole("button", { name: TRUST })).toBeNull();
    expect(screen.queryByRole("group", { name: PAUSED })).toBeNull();
  });

  it("warns and offers the button, whatever paused the project (a changed .git, or a folder that no longer matches)", async () => {
    stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    await openProjects();
    const notice = await screen.findByRole("group", { name: PAUSED });
    expect(within(notice).getByText(/no longer matches what PRoblem recorded/)).toBeTruthy();
    expect(within(notice).getByRole("button", { name: TRUST })).toBeTruthy();
  });

  it("asks what to look for and shows the dirs it would record, then trusts and drops the warning", async () => {
    stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    await openProjects();
    const dialog = await openConfirmation();

    expect(within(dialog).getByText("/repos/payments-api")).toBeTruthy();
    expect(within(dialog).getByText(/core\.sshCommand/)).toBeTruthy();
    expect(within(dialog).getByText(/hooks\//)).toBeTruthy();
    expect(await within(dialog).findByText("Git dir: /repos/payments-api/.git")).toBeTruthy();
    expect(within(dialog).getAllByText("same as recorded")).toHaveLength(2);

    fireEvent.click(within(dialog).getByRole("button", { name: "Trust git again" }));
    await dialogClosed("alertdialog");
    await waitFor(() => expect(screen.queryByRole("group", { name: PAUSED })).toBeNull());
    // Focus stays on the page instead of falling to the body.
    expect(document.activeElement).toBe(
      screen.getByRole("main", { name: "payments-api settings" }),
    );
  });

  it("says when the dirs differ from the recorded ones, and refuses when the folder looks wrong", async () => {
    const api = stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    api.trustPreview = {
      recorded: { gitDir: "/repos/old/.git", commonDir: "/repos/old/.git" },
      found: { gitDir: "/repos/payments-api/.git", commonDir: "/repos/payments-api/.git" },
      problem: null,
      pause: null,
    };
    await openProjects();
    const dialog = await openConfirmation();
    expect(
      await within(dialog).findAllByText("differs from the recorded /repos/old/.git"),
    ).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await dialogClosed("alertdialog");

    api.trustPreview = {
      recorded: null,
      found: null,
      problem: "Close the review that runs in the project folder first",
      pause: null,
    };
    const again = await openConfirmation();
    expect(await within(again).findByRole("alert")).toBeTruthy();
    expect(
      within(again).getByText("Close the review that runs in the project folder first"),
    ).toBeTruthy();
    expect(
      within(again).getByRole("button", { name: "Trust git again" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("closes with Escape and returns focus to the button that opened it", async () => {
    stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    await openProjects();
    const trigger = await screen.findByRole("button", { name: TRUST });
    const dialog = await openConfirmation();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await dialogClosed("alertdialog");
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(screen.getByRole("group", { name: PAUSED })).toBeTruthy();
  });

  it("disables both buttons while trusting", async () => {
    const api = stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    let release: () => void = () => {};
    api.holds = {
      "projects:trustGit": new Promise<void>((resolve) => {
        release = resolve;
      }),
    };
    await openProjects();
    const dialog = await openConfirmation();
    await within(dialog).findByText("Git dir: /repos/payments-api/.git");
    fireEvent.click(within(dialog).getByRole("button", { name: "Trust git again" }));

    const pending = await within(dialog).findByRole("button", { name: "Trusting…" });
    expect(pending.getAttribute("aria-disabled")).toBe("true");
    expect(within(dialog).getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(
      true,
    );
    release();
    await dialogClosed("alertdialog");
  });

  it("keeps the dialog open with the reason as an alert when trusting fails", async () => {
    const api = stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    api.trustError = {
      code: "project_has_reviews",
      message: "Close the review that runs in the project folder first",
    };
    await openProjects();
    const dialog = await openConfirmation();
    await within(dialog).findByText("Git dir: /repos/payments-api/.git");
    fireEvent.click(within(dialog).getByRole("button", { name: "Trust git again" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toBe("Close the review that runs in the project folder first");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await dialogClosed("alertdialog");
    expect(screen.getByRole("group", { name: PAUSED })).toBeTruthy();
  });

  it("reopening shows nothing from the last time and blocks Trust until the new answer is in", async () => {
    const api = stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    api.trustPreview = {
      recorded: null,
      found: null,
      problem: "Close the review that runs in the project folder first",
      pause: null,
    };
    await openProjects();
    const first = await openConfirmation();
    await within(first).findByText("Close the review that runs in the project folder first");
    fireEvent.click(within(first).getByRole("button", { name: "Cancel" }));
    await dialogClosed("alertdialog");

    // The folder is fine now, but the answer takes a moment.
    const dirs = { gitDir: "/repos/payments-api/.git", commonDir: "/repos/payments-api/.git" };
    api.trustPreview = { recorded: dirs, found: dirs, problem: null, pause: null };
    let release: () => void = () => {};
    api.holds = {
      "projects:trustPreview": new Promise<void>((resolve) => {
        release = resolve;
      }),
    };
    const again = await openConfirmation();
    expect(await within(again).findByRole("progressbar")).toBeTruthy();
    expect(
      within(again).queryByText("Close the review that runs in the project folder first"),
    ).toBeNull();
    const trust = within(again).getByRole("button", { name: "Trust git again" });
    expect(trust.hasAttribute("disabled")).toBe(true);

    release();
    await within(again).findByText("Git dir: /repos/payments-api/.git");
    expect(trust.hasAttribute("disabled")).toBe(false);
  });

  it("keeps Trust disabled when the preview cannot be read", async () => {
    const api = stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    api.trustPreviewError = { code: "internal", message: "Could not read the folder" };
    await openProjects();
    const dialog = await openConfirmation();
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Could not read the folder",
    );
    expect(
      within(dialog).getByRole("button", { name: "Trust git again" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("keeps Trust disabled when the preview is empty: no problem, and nothing found", async () => {
    const api = stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    api.trustPreview = { recorded: null, found: null, problem: null, pause: null };
    await openProjects();
    const dialog = await openConfirmation();
    expect(await within(dialog).findByText(/nothing to trust/)).toBeTruthy();
    expect(
      within(dialog).getByRole("button", { name: "Trust git again" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("says why the project was paused, or that no reason was kept, and that the system asks again", async () => {
    const api = stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    const dirs = { gitDir: "/repos/payments-api/.git", commonDir: "/repos/payments-api/.git" };
    api.trustPreview = {
      recorded: dirs,
      found: dirs,
      problem: null,
      pause: { reason: "hooks/post-checkout added", at: "2026-12-09T10:00:00.000Z" },
    };
    await openProjects();
    const dialog = await openConfirmation();
    expect(await within(dialog).findByText("Why it was paused")).toBeTruthy();
    expect(within(dialog).getByText("hooks/post-checkout added")).toBeTruthy();
    expect(within(dialog).getByText(/A system dialog will ask you to confirm/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await dialogClosed("alertdialog");

    api.trustPreview = { recorded: dirs, found: dirs, problem: null, pause: null };
    const again = await openConfirmation();
    expect(
      await within(again).findByText(
        "No reason was recorded. This project was paused by an earlier version of PRoblem.",
      ),
    ).toBeTruthy();
  });

  it("closes quietly when the system dialog was cancelled: no alert, focus back, still paused", async () => {
    const api = stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    api.trustError = { code: "trust_cancelled", message: "Nothing was trusted." };
    await openProjects();
    const trigger = await screen.findByRole("button", { name: TRUST });
    const dialog = await openConfirmation();
    await within(dialog).findByText("Git dir: /repos/payments-api/.git");
    fireEvent.click(within(dialog).getByRole("button", { name: "Trust git again" }));

    await dialogClosed("alertdialog");
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(screen.getByRole("group", { name: PAUSED })).toBeTruthy();
  });

  it("shows a very long reason with a path and a newline as text, in a scrollable block, and Trust stays reachable", async () => {
    const api = stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    const dirs = { gitDir: "/repos/payments-api/.git", commonDir: "/repos/payments-api/.git" };
    const reason = `/repos/payments-api/.git/hooks/post-checkout <b>added</b>\n${"long ".repeat(380)}`;
    api.trustPreview = { recorded: dirs, found: dirs, problem: null, pause: { reason, at: null } };
    await openProjects();
    const dialog = await openConfirmation();
    const block = await within(dialog).findByRole("region", { name: "Why it was paused" });
    expect(block.textContent).toBe(reason);
    expect(block.querySelector("b")).toBeNull();
    expect(block.getAttribute("tabindex")).toBe("0");
    const trust = within(dialog).getByRole("button", { name: "Trust git again" });
    expect(trust.hasAttribute("disabled")).toBe(false);
    expect(
      within(dialog).getByRole("heading", { level: 3, name: "Why it was paused" }),
    ).toBeTruthy();
  });

  it("hides the confirmation line while Trust is blocked", async () => {
    const api = stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    api.trustPreview = {
      recorded: null,
      found: null,
      problem: "Close the review first",
      pause: null,
    };
    await openProjects();
    const dialog = await openConfirmation();
    await within(dialog).findByText("Close the review first");
    expect(within(dialog).queryByText(/A system dialog will ask you/)).toBeNull();
  });

  it("shows no stale error when reopened after the system dialog was cancelled", async () => {
    const api = stubBridge([makeProject("p1", "payments-api", { gitQuarantined: true })]);
    api.trustError = { code: "trust_cancelled", message: "Nothing was trusted." };
    await openProjects();
    const first = await openConfirmation();
    await within(first).findByText("Git dir: /repos/payments-api/.git");
    fireEvent.click(within(first).getByRole("button", { name: "Trust git again" }));
    await dialogClosed("alertdialog");

    const again = await openConfirmation();
    await within(again).findByText("Git dir: /repos/payments-api/.git");
    expect(within(again).queryByRole("alert")).toBeNull();
    expect(within(again).queryByText("Nothing was trusted.")).toBeNull();
  });
});
