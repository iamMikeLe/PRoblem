import {
  Button,
  MessageBar,
  MessageBarBody,
  makeStyles,
  Spinner,
  Subtitle2,
  Text,
  tokens,
} from "@fluentui/react-components";
import type { UpdateState } from "@problem/shared";
import { useEffect } from "react";
import { SLOW_RESTART, useCheckForUpdates, useUpdateInfo } from "../updates/queries.ts";

const useStyles = makeStyles({
  section: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM },
  muted: { color: tokens.colorNeutralForeground3 },
  actions: { display: "flex", gap: tokens.spacingHorizontalS, alignItems: "center" },
});

function describeState(state: UpdateState): string {
  switch (state.status) {
    case "checking":
      return "Checking for updates…";
    case "available":
      return `Version ${state.version} is downloading.`;
    case "downloaded":
      return `Version ${state.version} is ready: use "Update ready – restart" in the title bar.`;
    case "installing":
      return state.slow ? SLOW_RESTART : "Restarting…";
    case "idle":
    case "error":
      return "";
  }
}

/** The running version, and a button to look for a newer one. */
export function UpdateSettings() {
  const styles = useStyles();
  const info = useUpdateInfo();
  const check = useCheckForUpdates();
  const data = info.data;
  const status = data?.state.status;
  const { reset } = check;
  // An old "up to date" must not outlive a later download, restart or error.
  useEffect(() => {
    if (status && status !== "idle" && status !== "checking") reset();
  }, [status, reset]);
  const busy = check.isPending || status === "checking" || status === "available";

  return (
    <section className={styles.section} aria-labelledby="updates-heading">
      <Subtitle2 as="h3" id="updates-heading">
        Updates
      </Subtitle2>
      {data && <Text>Version {data.version}</Text>}
      {data && !data.enabled && (
        <Text id="updates-disabled" className={styles.muted}>
          This build does not update itself. Installed releases check GitHub Releases every few
          hours.
        </Text>
      )}
      {data?.state.status === "error" && (
        <MessageBar intent="error">
          <MessageBarBody>Could not update: {data.state.message}</MessageBarBody>
        </MessageBar>
      )}
      {check.error && (
        <MessageBar intent="error">
          <MessageBarBody>{check.error.message}</MessageBarBody>
        </MessageBar>
      )}
      <div className={styles.actions}>
        <Button
          disabledFocusable={!data?.enabled || busy}
          aria-describedby={data && !data.enabled ? "updates-disabled" : undefined}
          onClick={() => check.mutate()}
        >
          Check for updates
        </Button>
        {busy && <Spinner size="tiny" aria-hidden />}
        {data && (
          <Text className={styles.muted} role="status">
            {describeState(data.state) ||
              (!busy && status === "idle" && check.data?.status === "idle"
                ? "You are up to date."
                : "")}
          </Text>
        )}
      </div>
    </section>
  );
}
