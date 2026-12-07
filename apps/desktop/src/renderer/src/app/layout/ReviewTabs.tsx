import { Badge, makeStyles, Tab, TabList, tokens } from "@fluentui/react-components";
import { useFindings } from "../../features/findings/queries.ts";

export type ReviewTab = "conversation" | "findings" | "security" | "changes" | "comments";
/** In shortcut order (1, 2, ...); Security came last, so the older shortcuts keep their keys. */
export const TABS: readonly ReviewTab[] = [
  "conversation",
  "findings",
  "changes",
  "comments",
  "security",
];
const isReviewTab = (value: unknown): value is ReviewTab =>
  typeof value === "string" && (TABS as readonly string[]).includes(value);

const useStyles = makeStyles({
  tabs: { flexGrow: 1, flexShrink: 0 },
  count: { marginInlineStart: tokens.spacingHorizontalXS },
});

/**
 * Open findings on a tab (no verdict yet, not withdrawn), like the list pane counts them: split
 * between Findings and Security.
 */
function TabCount({ reviewId, kind }: { reviewId: string; kind: "findings" | "security" }) {
  const styles = useStyles();
  const findings = useFindings(reviewId);
  const count = (findings.data ?? []).filter(
    (finding) =>
      (kind === "security") === (finding.securityCategory !== null) &&
      finding.verdict === "open" &&
      finding.withdrawnReason === null,
  ).length;
  if (count === 0) return null;
  return (
    <Badge
      className={styles.count}
      size="small"
      appearance="tint"
      color={kind === "security" ? "danger" : "brand"}
    >
      {count}
    </Badge>
  );
}

export function ReviewTabList({
  reviewId,
  selected,
  onSelect,
}: {
  reviewId: string;
  selected: ReviewTab;
  onSelect: (tab: ReviewTab) => void;
}) {
  const styles = useStyles();
  return (
    <TabList
      className={styles.tabs}
      selectedValue={selected}
      onTabSelect={(_, data) => {
        if (isReviewTab(data.value)) onSelect(data.value);
      }}
    >
      <Tab value="conversation">Conversation</Tab>
      <Tab value="findings">
        Findings
        <TabCount reviewId={reviewId} kind="findings" />
      </Tab>
      <Tab value="security">
        Security
        <TabCount reviewId={reviewId} kind="security" />
      </Tab>
      <Tab value="changes">Changes</Tab>
      <Tab value="comments">PR comments</Tab>
    </TabList>
  );
}
