import {
  Button,
  Caption1,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  makeStyles,
  Spinner,
  tokens,
} from "@fluentui/react-components";
import { ArrowSyncRegular } from "@fluentui/react-icons";
import type { Review } from "@problem/shared";
import { useIsBusy } from "../conversation/store.ts";
import { shortSha } from "../reviews/describe.ts";
import { useRefreshReview, useUpdateCheck } from "./queries.ts";

const useStyles = makeStyles({
  status: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
    color: tokens.colorNeutralForeground3,
  },
});

/** Whether the branch moved since this review, with the refresh action. */
export function UpdateBanner({ review }: { review: Review }) {
  const styles = useStyles();
  const check = useUpdateCheck(review.id);
  const refresh = useRefreshReview();
  const busy = useIsBusy(review);
  const branch =
    review.source.kind === "pull-request"
      ? `pull request #${review.source.number}`
      : review.headBranch;

  if (check.isFetching && !check.data) {
    return (
      <div className={styles.status} role="status">
        <Spinner size="extra-tiny" /> <Caption1>Checking {branch} for new commits…</Caption1>
      </div>
    );
  }
  const checkNow = (
    <Button
      size="small"
      icon={<ArrowSyncRegular />}
      disabled={check.isFetching}
      onClick={() => void check.refetch()}
    >
      Check now
    </Button>
  );
  if (check.error) {
    return (
      <MessageBar intent="warning">
        <MessageBarBody>Could not check for new commits: {check.error.message}</MessageBarBody>
        <MessageBarActions>{checkNow}</MessageBarActions>
      </MessageBar>
    );
  }
  const data = check.data;
  const moved =
    data !== undefined && data.headSha === review.headSha && data.latestSha !== review.headSha;
  if (!moved) {
    return (
      <div className={styles.status}>
        <Caption1>
          Up to date at {shortSha(review.headSha)}
          {check.dataUpdatedAt > 0 &&
            ` · checked ${new Date(check.dataUpdatedAt).toLocaleTimeString()}`}
        </Caption1>
        {checkNow}
      </div>
    );
  }
  const subjects = data.commits.slice(0, 3).map((c) => c.subject);
  return (
    <MessageBar intent={data.rewritten ? "warning" : "info"} layout="multiline">
      <MessageBarBody>
        <MessageBarTitle>
          {data.rewritten
            ? `The history of ${branch} was rewritten`
            : `${data.newCommits} new ${data.newCommits === 1 ? "commit" : "commits"} on ${branch}`}
        </MessageBarTitle>
        {subjects.join(" · ")}
        {data.commits.length > subjects.length && " · …"}
        {refresh.error && <div>{refresh.error.message}</div>}
        {busy && <div>Claude is working on this review; refresh when it is done.</div>}
      </MessageBarBody>
      <MessageBarActions>
        <Button
          size="small"
          appearance="primary"
          disabled={busy || refresh.isPending}
          onClick={() => refresh.mutate(review.id)}
        >
          {refresh.isPending ? "Refreshing…" : `Refresh to ${shortSha(data.latestSha)}`}
        </Button>
        {checkNow}
      </MessageBarActions>
    </MessageBar>
  );
}
