import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { renderApp } from "../../renderApp.tsx";
import { makeProject, removeBridge, stubBridge } from "../../stubBridge.ts";

describe("Updates", () => {
  afterEach(() => {
    cleanup();
    removeBridge();
  });

  it("shows a restart prompt when an update is downloaded, and restarts on a click", async () => {
    const api = stubBridge([makeProject("p1", "payments-api")]);
    renderApp();
    await screen.findByRole("button", { name: /Keyboard shortcuts/ });
    expect(screen.queryByRole("button", { name: /Update ready/ })).toBeNull();

    act(() => api.emit({ type: "app.update", state: { status: "downloaded", version: "0.2.0" } }));
    fireEvent.click(await screen.findByRole("button", { name: /Update ready – restart/ }));

    await waitFor(() => expect(api.calls.map((c) => c.channel)).toContain("updates:install"));
  });

  it("shows the version in Settings and checks for updates on a click", async () => {
    const api = stubBridge([makeProject("p1", "payments-api")]);
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    expect(await screen.findByText(/Version 0\.1\.0/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await waitFor(() => expect(api.calls.map((c) => c.channel)).toContain("updates:check"));
  });

  it("announces the update and shows why a restart was refused", async () => {
    const api = stubBridge([makeProject("p1", "payments-api")]);
    api.installError = { code: "review_busy", message: "A review is still running." };
    renderApp();
    await screen.findByRole("button", { name: /Keyboard shortcuts/ });

    act(() => api.emit({ type: "app.update", state: { status: "downloaded", version: "0.2.0" } }));
    expect(await screen.findByText(/Update ready: PRoblem 0\.2\.0/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Update ready – restart/ }));

    expect((await screen.findByRole("alert")).textContent).toBe("A review is still running.");
  });

  it("shows the full install error as a description of the caption", async () => {
    const message = "A review is still running. Restart when it has finished, or stop it first.";
    const api = stubBridge([makeProject("p1", "payments-api")]);
    api.installError = { code: "review_busy", message };
    renderApp();
    await screen.findByRole("button", { name: /Keyboard shortcuts/ });
    act(() => api.emit({ type: "app.update", state: { status: "downloaded", version: "0.2.0" } }));
    fireEvent.click(await screen.findByRole("button", { name: /Update ready – restart/ }));

    const caption = await screen.findByRole("alert");
    fireEvent.pointerEnter(caption);
    fireEvent.mouseEnter(caption);
    expect((await screen.findByRole("tooltip")).textContent).toBe(message);
  });

  it("shows Restarting… while the app waits to restart", async () => {
    const api = stubBridge([makeProject("p1", "payments-api")]);
    renderApp();
    await screen.findByRole("button", { name: /Keyboard shortcuts/ });
    act(() => api.emit({ type: "app.update", state: { status: "installing", version: "0.2.0" } }));
    expect(await screen.findByRole("button", { name: /Restarting/ })).toBeTruthy();
    expect((await screen.findAllByRole("status")).map((e) => e.textContent)).toContain(
      "Restarting…",
    );
  });

  it("lets keyboard users reach the install error", async () => {
    const api = stubBridge([makeProject("p1", "payments-api")]);
    api.installError = { code: "review_busy", message: "A review is still running." };
    renderApp();
    await screen.findByRole("button", { name: /Keyboard shortcuts/ });
    act(() => api.emit({ type: "app.update", state: { status: "downloaded", version: "0.2.0" } }));
    fireEvent.click(await screen.findByRole("button", { name: /Update ready – restart/ }));
    expect((await screen.findByRole("alert")).getAttribute("tabindex")).toBe("0");
  });

  it("shows a slow restart as a short status with the full instruction", async () => {
    const api = stubBridge([makeProject("p1", "payments-api")]);
    renderApp();
    await screen.findByRole("button", { name: /Keyboard shortcuts/ });
    act(() =>
      api.emit({
        type: "app.update",
        state: { status: "installing", version: "0.2.0", slow: true },
      }),
    );
    const status = await screen.findByText("Restart is slow");
    expect(status.getAttribute("tabindex")).toBe("0");
    // The always-mounted live region carries the announcement.
    expect((await screen.findAllByRole("status")).map((e) => e.textContent)).toContain(
      "Restart is taking long; quit PRoblem and reopen it to finish updating.",
    );

    fireEvent.pointerEnter(status);
    fireEvent.mouseEnter(status);
    expect((await screen.findByRole("tooltip")).textContent).toBe(
      "Restart is taking long; quit PRoblem and reopen it to finish updating.",
    );
  });

  it("repeats the instruction in Settings when the restart is slow", async () => {
    const api = stubBridge([makeProject("p1", "payments-api")]);
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    await screen.findByText(/Version 0\.1\.0/);
    act(() =>
      api.emit({
        type: "app.update",
        state: { status: "installing", version: "0.2.0", slow: true },
      }),
    );
    expect(
      await screen.findByText(
        "Restart is taking long; quit PRoblem and reopen it to finish updating.",
      ),
    ).toBeTruthy();
  });

  it("drops an old install error when the update state changes", async () => {
    const api = stubBridge([makeProject("p1", "payments-api")]);
    api.installError = { code: "review_busy", message: "A review is still running." };
    renderApp();
    await screen.findByRole("button", { name: /Keyboard shortcuts/ });
    act(() => api.emit({ type: "app.update", state: { status: "downloaded", version: "0.2.0" } }));
    fireEvent.click(await screen.findByRole("button", { name: /Update ready – restart/ }));
    await screen.findByRole("alert");
    act(() => api.emit({ type: "app.update", state: { status: "idle" } }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("does not say the app is up to date next to a later error", async () => {
    const api = stubBridge([makeProject("p1", "payments-api")]);
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check for updates" }));
    expect(await screen.findByText("You are up to date.")).toBeTruthy();

    act(() => api.emit({ type: "app.update", state: { status: "error", message: "offline" } }));
    expect(await screen.findByText(/Could not update: offline/)).toBeTruthy();
    expect(screen.queryByText("You are up to date.")).toBeNull();

    act(() => api.emit({ type: "app.update", state: { status: "idle" } }));
    await waitFor(() => expect(screen.queryByText(/Could not update/)).toBeNull());
    expect(screen.queryByText("You are up to date.")).toBeNull();
  });

  it("uses the same dash and ellipsis as the button in Settings", async () => {
    const api = stubBridge([makeProject("p1", "payments-api")]);
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    await screen.findByText(/Version 0\.1\.0/);
    act(() => api.emit({ type: "app.update", state: { status: "checking" } }));
    expect(await screen.findByText("Checking for updates…")).toBeTruthy();
    act(() => api.emit({ type: "app.update", state: { status: "downloaded", version: "0.2.0" } }));
    expect(await screen.findByText(/"Update ready – restart"/)).toBeTruthy();
  });
});
