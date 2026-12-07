import {
  Badge,
  Button,
  Caption1,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  makeStyles,
  Tooltip,
  tokens,
} from "@fluentui/react-components";
import { DismissRegular } from "@fluentui/react-icons";
import type { Review } from "@problem/shared";
import { useOpenGitHub } from "../../features/github/queries.ts";
import { describeReview, shortSha } from "../../features/reviews/describe.ts";

const useStyles = makeStyles({
  details: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: tokens.spacingHorizontalL,
    rowGap: tokens.spacingVerticalXS,
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalL}`,
    color: tokens.colorNeutralForeground3,
    borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  posted: { flexBasis: "100%" },
  path: {
    fontFamily: tokens.fontFamilyMonospace,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "100%",
  },
});

/** The line under the header: what is reviewed, where, and the link of a review just posted. */
export function ReviewDetails({
  review,
  postedUrl,
  onDismissPosted,
}: {
  review: Review;
  /** The link of the review posted to GitHub, for this review only. */
  postedUrl: string | undefined;
  onDismissPosted: () => void;
}) {
  const styles = useStyles();
  const openGitHub = useOpenGitHub();
  return (
    <div className={styles.details}>
      <Caption1>{describeReview(review)}</Caption1>
      <Caption1>
        head <span className={styles.mono}>{shortSha(review.headSha)}</span> · merge base{" "}
        <span className={styles.mono}>
          {review.mergeBaseSha ? shortSha(review.mergeBaseSha) : "none"}
        </span>
      </Caption1>
      <Badge appearance="tint" color={review.isolated ? "brand" : "warning"}>
        {review.isolated ? "Isolated worktree" : "In project folder"}
      </Badge>
      <Tooltip content={review.workdir} relationship="description">
        <Caption1 className={styles.path}>{review.workdir}</Caption1>
      </Tooltip>
      {postedUrl !== undefined && (
        <MessageBar intent="success" className={styles.posted}>
          <MessageBarBody>Posted to GitHub.</MessageBarBody>
          <MessageBarActions
            containerAction={
              <Button
                aria-label="Dismiss"
                appearance="transparent"
                icon={<DismissRegular />}
                onClick={onDismissPosted}
              />
            }
          >
            <Button size="small" onClick={() => openGitHub.mutate(postedUrl)}>
              Open on GitHub
            </Button>
          </MessageBarActions>
        </MessageBar>
      )}
    </div>
  );
}
