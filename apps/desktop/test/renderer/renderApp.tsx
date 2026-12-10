import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { App } from "../../src/renderer/src/app/App.tsx";
import { ThemedProvider } from "../../src/renderer/src/app/ThemedProvider.tsx";

// App.tsx and MainPane.tsx load these with React.lazy. Importing them when a test file
// loads (collection does not count toward testTimeout) keeps their transform and load cost
// out of the file's first test. Only files that render the app pay for it.
await Promise.all([
  import("../../src/renderer/src/features/projects/ProjectsPane.tsx"),
  import("../../src/renderer/src/features/projects/ProjectDetail.tsx"),
  import("../../src/renderer/src/features/activity/ActivityPane.tsx"),
  import("../../src/renderer/src/features/settings/SettingsPage.tsx"),
  import("../../src/renderer/src/features/changes/ChangesTab.tsx"),
  import("../../src/renderer/src/features/github/CommentsTab.tsx"),
  import("../../src/renderer/src/features/security/SecurityTab.tsx"),
]);

export function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ThemedProvider>
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>
    </ThemedProvider>,
  );
}
