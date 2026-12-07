/** jsdom has no ResizeObserver; Fluent's MessageBar uses one to reflow its actions. */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

if (!("ResizeObserver" in globalThis)) {
  // Writable: Fluent's positioning code assigns its own fallback when it opens a popup.
  Object.defineProperty(globalThis, "ResizeObserver", {
    value: ResizeObserverStub,
    writable: true,
    configurable: true,
  });
}

// App.tsx and MainPane.tsx load these with React.lazy. Importing them here moves the
// transform and load cost into setup, which does not count toward testTimeout, so a
// test's first render no longer pays for it.
await Promise.all([
  import("../../src/renderer/src/features/projects/ProjectsPane.tsx"),
  import("../../src/renderer/src/features/projects/ProjectDetail.tsx"),
  import("../../src/renderer/src/features/activity/ActivityPane.tsx"),
  import("../../src/renderer/src/features/settings/SettingsPage.tsx"),
  import("../../src/renderer/src/features/changes/ChangesTab.tsx"),
  import("../../src/renderer/src/features/github/CommentsTab.tsx"),
  import("../../src/renderer/src/features/security/SecurityTab.tsx"),
]);

export {};
