import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  makeStyles,
  Spinner,
  Text,
  tokens,
} from "@fluentui/react-components";
import type { Project, TrustPreview } from "@problem/shared";
import { useEffect, useId, useRef, useState } from "react";
import { AppRequestError } from "../../lib/api.ts";
import { useTrustPreview, useTrustProjectGit } from "./queries.ts";

const useStyles = makeStyles({
  notice: { marginBottom: tokens.spacingVerticalL },
  dialogContent: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM },
  list: { margin: 0, paddingLeft: tokens.spacingHorizontalXL },
  mono: {
    fontFamily: tokens.fontFamilyMonospace,
    overflowWrap: "anywhere",
  },
  dirs: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS },
  muted: { color: tokens.colorNeutralForeground3, overflowWrap: "anywhere" },
  reason: {
    maxHeight: "12em",
    overflowY: "auto",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    fontFamily: tokens.fontFamilyMonospace,
    backgroundColor: tokens.colorNeutralBackground3,
    borderRadius: tokens.borderRadiusMedium,
    padding: tokens.spacingVerticalS,
  },
  differs: {
    color: tokens.colorStatusWarningForeground1,
    fontWeight: tokens.fontWeightSemibold,
    overflowWrap: "anywhere",
  },
});

/** Whether a found dir is what is recorded; a difference is worth a second look. */
function SameAs({ found, recorded }: { found: string; recorded: string | undefined }) {
  const styles = useStyles();
  if (recorded === undefined) return <Text className={styles.muted}>nothing is recorded yet</Text>;
  if (found === recorded) return <Text className={styles.muted}>same as recorded</Text>;
  return <Text className={styles.differs}>differs from the recorded {recorded}</Text>;
}

/** Why PRoblem paused the project, from what it recorded at the time. */
function WhyPaused({ pause }: { pause: TrustPreview["pause"] }) {
  const styles = useStyles();
  const headingId = useId();
  return (
    <div className={styles.dirs}>
      <Text as="h3" weight="semibold" id={headingId}>
        Why it was paused
      </Text>
      {pause?.reason ? (
        // Scrollable, so a long reason can be read; focusable so the keyboard can scroll it.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be focusable
        <section className={styles.reason} tabIndex={0} aria-labelledby={headingId}>
          {pause.reason}
        </section>
      ) : (
        <Text className={styles.muted}>
          No reason was recorded. This project was paused by an earlier version of PRoblem.
        </Text>
      )}
    </div>
  );
}

/** The git dirs Trust will record, and whether they differ from what is recorded now. */
function Preview({ preview }: { preview: TrustPreview }) {
  const styles = useStyles();
  if (preview.problem !== null) {
    return (
      <MessageBar intent="warning" role="alert">
        <MessageBarBody>{preview.problem}</MessageBarBody>
      </MessageBar>
    );
  }
  const { found, recorded } = preview;
  if (!found) {
    return (
      <MessageBar intent="warning" role="alert">
        <MessageBarBody>
          The folder's git dirs could not be found, so there is nothing to trust.
        </MessageBarBody>
      </MessageBar>
    );
  }
  return (
    <div className={styles.dirs}>
      <Text>Trusting will record:</Text>
      <Text className={styles.mono}>Git dir: {found.gitDir}</Text>
      <SameAs found={found.gitDir} recorded={recorded?.gitDir} />
      <Text className={styles.mono}>Common dir: {found.commonDir}</Text>
      <SameAs found={found.commonDir} recorded={recorded?.commonDir} />
    </div>
  );
}

const cancelled = (error: unknown): boolean =>
  error instanceof AppRequestError && error.code === "trust_cancelled";

/**
 * Shown when PRoblem has paused git in the project: an in-place review's close found the folder's
 * `.git` changed, or the folder no longer matches what was recorded (ADR 0021). The user checks
 * the folder first, then trusts it again, which records what is there now.
 */
export function TrustGitNotice({
  project,
  onTrusted,
}: {
  project: Project;
  onTrusted: () => void;
}) {
  const styles = useStyles();
  const trust = useTrustProjectGit();
  const [confirming, setConfirming] = useState(false);
  const preview = useTrustPreview(project.id, confirming);
  const introId = useId();
  const trigger = useRef<HTMLElement | null>(null);
  const trusted = useRef(false);
  const wasOpen = useRef(false);

  // Once the dialog has closed: after trusting the notice goes away, so focus moves to the page;
  // otherwise it goes back to the button that opened the dialog.
  useEffect(() => {
    if (wasOpen.current && !confirming) {
      if (trusted.current) onTrusted();
      else trigger.current?.focus();
    }
    wasOpen.current = confirming;
  }, [confirming, onTrusted]);

  if (!project.gitQuarantined) return null;

  const confirm = () => {
    if (trust.isPending) return;
    trust.mutate(project.id, {
      onSuccess: () => {
        trusted.current = true;
        setConfirming(false);
      },
      // The user chose Cancel in the system dialog: nothing went wrong, so nothing is shown.
      onError: (error) => {
        if (cancelled(error)) setConfirming(false);
      },
    });
  };
  // The answer of an earlier opening is stale: nothing is shown or trusted until this one is in.
  const loading = preview.isFetching;
  const answer = loading ? undefined : preview.data;
  const blocked = loading || preview.isError || !answer || answer.problem !== null || !answer.found;

  return (
    <>
      <MessageBar
        intent="warning"
        layout="multiline"
        className={styles.notice}
        aria-label="Reviews in this project are paused"
      >
        <MessageBarBody>
          <MessageBarTitle>Reviews in this project are paused</MessageBarTitle>
          The folder's .git changed while a review was open there, or no longer matches what PRoblem
          recorded. Check it yourself, then trust it again.
        </MessageBarBody>
        <MessageBarActions>
          <Button
            onClick={(event) => {
              trigger.current = event.currentTarget;
              trust.reset();
              trusted.current = false;
              setConfirming(true);
            }}
          >
            Trust this project's git again
          </Button>
        </MessageBarActions>
      </MessageBar>
      <Dialog
        modalType="alert"
        open={confirming}
        onOpenChange={(_, data) => {
          if (!trust.isPending) setConfirming(data.open);
        }}
      >
        <DialogSurface aria-describedby={introId}>
          <DialogBody>
            <DialogTitle>Trust {project.name}'s git again?</DialogTitle>
            <DialogContent className={styles.dialogContent}>
              <Text id={introId}>
                PRoblem will read the folder's .git as it is now and run git on it from then on,
                including programs named in its config. Look in this folder first:
              </Text>
              <Text className={styles.mono}>{project.path}</Text>
              <ul className={styles.list}>
                <li>
                  <Text>
                    <code>config</code> entries such as <code>core.fsmonitor</code>,{" "}
                    <code>core.sshCommand</code>, <code>core.hooksPath</code>, aliases, filters and{" "}
                    <code>[include]</code>
                  </Text>
                </li>
                <li>
                  <Text>
                    anything in <code>hooks/</code> (not run by PRoblem's git, but run by yours)
                  </Text>
                </li>
                <li>
                  <Text>
                    a <code>commondir</code> or a <code>.git</code> file that points elsewhere
                  </Text>
                </li>
              </ul>
              {loading && <Spinner size="tiny" label="Reading the folder's git dirs" />}
              {!loading && preview.isError && (
                <MessageBar intent="error" role="alert">
                  <MessageBarBody>{preview.error.message}</MessageBarBody>
                </MessageBar>
              )}
              {answer && <WhyPaused pause={answer.pause} />}
              {answer && <Preview preview={answer} />}
              {!blocked && (
                <Text className={styles.muted}>
                  A system dialog will ask you to confirm before anything is trusted.
                </Text>
              )}
              {trust.isError && !cancelled(trust.error) && (
                <MessageBar intent="error" role="alert">
                  <MessageBarBody>{trust.error.message}</MessageBarBody>
                </MessageBar>
              )}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                onClick={() => setConfirming(false)}
                disabled={trust.isPending}
              >
                Cancel
              </Button>
              <Button
                appearance="primary"
                onClick={confirm}
                disabled={blocked}
                disabledFocusable={trust.isPending}
              >
                {trust.isPending ? "Trusting…" : "Trust git again"}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}
