import { Button, Caption1, makeStyles, Tooltip, tokens } from "@fluentui/react-components";
import { ArrowSyncRegular } from "@fluentui/react-icons";
import { useInstallUpdate, useUpdateInfo } from "./queries.ts";

const useStyles = makeStyles({
  root: { display: "flex", alignItems: "center", gap: tokens.spacingHorizontalS, flexShrink: 0 },
  button: { whiteSpace: "nowrap", flexShrink: 0, WebkitAppRegion: "no-drag" },
  error: {
    color: tokens.colorPaletteRedForeground1,
    maxWidth: "240px",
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

  return (
    <div className={styles.root}>
      <span className={styles.announce} role="status">
        {downloaded ? `Update ready: PRoblem ${downloaded.version} is downloaded.` : ""}
      </span>
      {install.error && (
        <Caption1 className={styles.error} role="alert" title={install.error.message}>
          {install.error.message}
        </Caption1>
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
