import { Button, makeStyles, Subtitle1, Text, tokens } from "@fluentui/react-components";
import { ComposeRegular } from "@fluentui/react-icons";

const useStyles = makeStyles({
  welcome: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: tokens.spacingVerticalM,
    textAlign: "center",
    maxWidth: "420px",
  },
  body: {
    display: "grid",
    placeItems: "center",
    overflowY: "auto",
    color: tokens.colorNeutralForeground3,
  },
});

/** The rows of the main pane while no review is selected (inside MainPane's own `<main>`). */
export function NoReview({ onNewReview }: { onNewReview?: (() => void) | undefined }) {
  const styles = useStyles();
  return (
    <>
      <div />
      <div />
      <div className={styles.body}>
        <div className={styles.welcome}>
          <Subtitle1 as="h2">No review selected</Subtitle1>
          <Text>
            {onNewReview
              ? "Pick a review on the left, or start one for a branch or a pull request."
              : "Add a project first: a Git repository on this machine."}
          </Text>
          {onNewReview && (
            <Button appearance="primary" icon={<ComposeRegular />} onClick={onNewReview}>
              New review
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
