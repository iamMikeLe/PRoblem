import { Button, Caption1, makeStyles, Spinner, Tooltip, tokens } from "@fluentui/react-components";
import { ArrowSyncRegular } from "@fluentui/react-icons";
import { useInstallUpdate, useUpdateInfo } from "./queries.ts";

const useStyles = makeStyles({
  root: {
    position: "relative",
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
  },
  button: { whiteSpace: "nowrap", flexShrink: 0, WebkitAppRegion: "no-drag" },
  error: {
    color: tokens.colorPaletteRedForeground1,
    minWidth: 0,
    flexShrink: 1,
    maxWidth: "240px",
    // The title bar drags the window; a tooltip needs the pointer.
    WebkitAppRegion: "no-drag",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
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
 * "Update ready - restart" in the title bar once an update is downloaded. The app restarts only
 * on this click, and not while a review is running (the main process refuses and says so here).
 */
export function UpdatePrompt() {
  const styles = useStyles();
  const state = useUpdateInfo().data?.state;
  const install = useInstallUpdate();
  const downloaded = state?.status === "downloaded" ? state : undefined;
  const restarting = state?.status === "installing";

  return (
    <div className={styles.root}>
      <span className={styles.announce} role="status">
        {downloaded ? `Update ready: PRoblem ${downloaded.version} is downloaded.` : ""}
      </span>
      {install.error && (
        <Tooltip content={install.error.message} relationship="description">
          <Caption1 className={styles.error} role="alert">
            {install.error.message}
          </Caption1>
        </Tooltip>
      )}
      {restarting && (
        <Button
          className={styles.button}
          appearance="primary"
          icon={<Spinner size="tiny" />}
          disabledFocusable
        >
          Restarting...
        </Button>
      )}
      {downloaded && (
        <Tooltip content={`PRoblem ${downloaded.version} is downloaded`} relationship="description">
          <Button
            className={styles.button}
            appearance="primary"
            icon={<ArrowSyncRegular />}
            disabledFocusable={install.isPending}
            onClick={() => install.mutate()}
          >
            Update ready - restart
          </Button>
        </Tooltip>
      )}
    </div>
  );
}
