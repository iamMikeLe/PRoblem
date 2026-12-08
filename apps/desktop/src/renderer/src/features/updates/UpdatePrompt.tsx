import { Button, Caption1, makeStyles, Spinner, Tooltip, tokens } from "@fluentui/react-components";
import { ArrowSyncRegular, ErrorCircleRegular } from "@fluentui/react-icons";
import { useEffect } from "react";
import { SLOW_RESTART, useInstallUpdate, useUpdateInfo } from "./queries.ts";

const SLOW_SHORT = "Restart is slow";

const useStyles = makeStyles({
  root: {
    position: "relative",
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
  },
  // One width for both labels, so the search box does not jump when the label changes.
  button: { whiteSpace: "nowrap", flexShrink: 0, minWidth: "210px", WebkitAppRegion: "no-drag" },
  error: {
    color: tokens.colorStatusDangerForeground1,
    minWidth: 0,
    flexShrink: 1,
    maxWidth: "160px",
    // The title bar drags the window; a tooltip needs the pointer.
    WebkitAppRegion: "no-drag",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  slow: {
    color: tokens.colorNeutralForeground2,
    minWidth: 0,
    flexShrink: 1,
    maxWidth: "160px",
    WebkitAppRegion: "no-drag",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  icon: { verticalAlign: "middle", marginRight: tokens.spacingHorizontalXS },
  // Read out by screen readers, not shown: the button itself appears without a focus change.
  announce: {
    position: "absolute",
    width: "1px",
    height: "1px",
    overflow: "hidden",
    clip: "rect(0 0 0 0)",
    whiteSpace: "nowrap",
  },
});

/**
 * "Update ready – restart" in the title bar once an update is downloaded. The app restarts only
 * on this click, and not while a review is running (the main process refuses and says so here).
 */
export function UpdatePrompt() {
  const styles = useStyles();
  const state = useUpdateInfo().data?.state;
  const install = useInstallUpdate();
  const version =
    state?.status === "downloaded" || state?.status === "installing" ? state.version : "";
  const restarting = state?.status === "installing";
  const slow = state?.status === "installing" && state.slow === true;
  const { reset } = install;
  const status = state?.status;
  // A refusal belongs to the state it was shown in: drop it when the update state moves on.
  useEffect(() => {
    if (status) reset();
  }, [status, reset]);
  // While the restart is slow, the visible caption below is the status element.
  const announcement = slow
    ? ""
    : restarting
      ? "Restarting…"
      : state?.status === "downloaded"
        ? `Update ready: PRoblem ${version} is downloaded.`
        : "";

  return (
    <div className={styles.root}>
      <span className={styles.announce} role="status">
        {announcement}
      </span>
      {install.error && (
        <Tooltip content={install.error.message} relationship="description">
          <Caption1 className={styles.error} role="alert" tabIndex={0}>
            <ErrorCircleRegular className={styles.icon} aria-hidden />
            {install.error.message}
          </Caption1>
        </Tooltip>
      )}
      {slow && (
        <Tooltip content={SLOW_RESTART} relationship="description">
          <Caption1 className={styles.slow} role="status" tabIndex={0}>
            {SLOW_SHORT}
          </Caption1>
        </Tooltip>
      )}
      {version && (
        <Tooltip content={`PRoblem ${version} is downloaded`} relationship="description">
          <Button
            className={styles.button}
            appearance="primary"
            icon={restarting ? <Spinner size="tiny" aria-hidden /> : <ArrowSyncRegular />}
            disabledFocusable={restarting || install.isPending}
            onClick={() => install.mutate()}
          >
            {restarting ? "Restarting…" : "Update ready – restart"}
          </Button>
        </Tooltip>
      )}
    </div>
  );
}
