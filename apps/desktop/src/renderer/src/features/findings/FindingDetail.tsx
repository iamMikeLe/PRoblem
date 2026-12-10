import {
  Badge,
  Body1,
  Button,
  Caption1,
  MessageBar,
  MessageBarBody,
  makeStyles,
  Subtitle2,
  Tooltip,
  tokens,
} from "@fluentui/react-components";
import {
  ArrowUndoRegular,
  BugRegular,
  ChatRegular,
  CheckmarkRegular,
  DismissCircleRegular,
  DocumentRegular,
  LightbulbRegular,
  SparkleRegular,
  TextNumberListLtrRegular,
} from "@fluentui/react-icons";
import type { Finding, Verdict } from "@problem/shared";
import { Markdown } from "../conversation/Markdown.tsx";
import { location, stepsRequest, VERDICT_COLOR, verdictText } from "./model.ts";
import { Part, SeverityBadge } from "./Parts.tsx";

const useStyles = makeStyles({
  // Its height comes from the resize handle (flex-basis); it gives way before the list does.
  detail: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 0,
    flexShrink: 1,
    minHeight: "160px",
    borderTop: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke1}`,
    // The body sits on the main background, like the conversation, so markdown reads the same.
    backgroundColor: tokens.colorNeutralBackground1,
  },
  // Header: what it is (left) and what to do with it (right). It stays put while the body
  // scrolls; the actions wrap below the title when the pane is narrow.
  detailHeader: {
    display: "flex",
    alignItems: "flex-start",
    flexWrap: "wrap",
    columnGap: tokens.spacingHorizontalL,
    rowGap: tokens.spacingVerticalS,
    padding: `${tokens.spacingVerticalM} ${tokens.spacingHorizontalXL}`,
    backgroundColor: tokens.colorNeutralBackground2,
    borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  summary: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalS,
    flexGrow: 1,
    flexBasis: "320px",
    minWidth: 0,
  },
  headline: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
    minWidth: 0,
  },
  heading: {
    minWidth: 0,
    margin: 0,
    display: "flex",
    alignItems: "baseline",
    gap: tokens.spacingHorizontalS,
  },
  headingNumber: {
    fontFamily: tokens.fontFamilyMonospace,
    color: tokens.colorNeutralForeground3,
    fontWeight: tokens.fontWeightRegular,
  },
  meta: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
    flexWrap: "wrap",
  },
  chip: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightRegular,
    minWidth: 0,
    maxWidth: "100%",
    paddingInline: tokens.spacingHorizontalS,
    backgroundColor: tokens.colorNeutralBackground3,
    borderRadius: tokens.borderRadiusMedium,
  },
  chipText: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  actions: {
    display: "flex",
    gap: tokens.spacingHorizontalS,
    flexWrap: "wrap",
  },
  body: {
    flexGrow: 1,
    minHeight: 0,
    overflowY: "auto",
    padding: `${tokens.spacingVerticalL} ${tokens.spacingHorizontalXL} ${tokens.spacingVerticalXXL}`,
  },
  // A comfortable line length for prose; code blocks scroll inside it.
  column: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalXXL,
    maxWidth: "860px",
  },
  noSteps: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalM,
    flexWrap: "wrap",
  },
  muted: { color: tokens.colorNeutralForeground3 },
});

interface Props {
  finding: Finding;
  /** The panel's height in pixels (from the resize handle). */
  height: number;
  onOpen: (finding: Finding) => void;
  onDecide: (finding: Finding, verdict: Verdict) => void;
  onAsk: (finding: Finding, request?: string) => void;
}

/** One finding in full: what it is, what to do with it, and its problem, steps and suggestion. */
export function FindingDetail({ finding, height, onOpen, onDecide, onAsk }: Props) {
  const styles = useStyles();
  const where = location(finding);
  return (
    <section
      className={styles.detail}
      style={{ flexBasis: `${height}px` }}
      aria-label={`Finding #${finding.number}`}
    >
      <header className={styles.detailHeader}>
        <div className={styles.summary}>
          <div className={styles.headline}>
            <SeverityBadge severity={finding.severity} />
            <Subtitle2 as="h3" className={styles.heading}>
              <span className={styles.headingNumber}>#{finding.number}</span>
              <span>{finding.title}</span>
            </Subtitle2>
          </div>
          <div className={styles.meta}>
            {where === null ? (
              <Caption1 className={styles.muted}>Whole change</Caption1>
            ) : (
              <Tooltip content="Open in your editor" relationship="description">
                <Button
                  className={styles.chip}
                  size="small"
                  appearance="subtle"
                  icon={<DocumentRegular />}
                  onClick={() => onOpen(finding)}
                >
                  <span className={styles.chipText}>{where}</span>
                </Button>
              </Tooltip>
            )}
            <Badge
              appearance="outline"
              shape="rounded"
              color={
                VERDICT_COLOR[finding.withdrawnReason !== null ? "withdrawn" : finding.verdict]
              }
            >
              {verdictText(finding)}
            </Badge>
            {finding.postedUrl && (
              <Badge appearance="tint" shape="rounded" color="informative">
                Posted
              </Badge>
            )}
          </div>
        </div>
        <div className={styles.actions}>
          {finding.verdict !== "accepted" && (
            <Button icon={<CheckmarkRegular />} onClick={() => onDecide(finding, "accepted")}>
              Accept
            </Button>
          )}
          {finding.verdict !== "dismissed" && (
            <Button icon={<DismissCircleRegular />} onClick={() => onDecide(finding, "dismissed")}>
              Dismiss
            </Button>
          )}
          {finding.verdict !== "open" && (
            <Button icon={<ArrowUndoRegular />} onClick={() => onDecide(finding, "open")}>
              Reopen
            </Button>
          )}
          <Button appearance="primary" icon={<ChatRegular />} onClick={() => onAsk(finding)}>
            Ask about #{finding.number}
          </Button>
        </div>
      </header>
      <div className={styles.body}>
        <div className={styles.column}>
          {finding.changedSinceVerdict && (
            <MessageBar intent="warning">
              <MessageBarBody>Claude changed this finding after your verdict.</MessageBarBody>
            </MessageBar>
          )}
          {finding.withdrawnReason !== null && (
            <MessageBar intent="info">
              <MessageBarBody>Withdrawn by Claude: {finding.withdrawnReason}</MessageBarBody>
            </MessageBar>
          )}
          <Part icon={<BugRegular />} title="Problem">
            <Markdown text={finding.problem} />
          </Part>
          <Part icon={<TextNumberListLtrRegular />} title="How to reproduce">
            {finding.reproduction.trim() !== "" ? (
              <Markdown text={finding.reproduction} />
            ) : (
              <div className={styles.noSteps}>
                <Body1 className={styles.muted}>No steps yet.</Body1>
                <Button
                  size="small"
                  icon={<SparkleRegular />}
                  onClick={() => onAsk(finding, stepsRequest(finding))}
                >
                  Ask Claude for steps
                </Button>
              </div>
            )}
          </Part>
          {finding.suggestion.trim() !== "" && (
            <Part icon={<LightbulbRegular />} title="Suggestion">
              <Markdown text={finding.suggestion} />
            </Part>
          )}
        </div>
      </div>
    </section>
  );
}
