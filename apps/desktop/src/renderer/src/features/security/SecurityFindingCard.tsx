import {
  Badge,
  Body1,
  Button,
  Caption1,
  MessageBar,
  MessageBarBody,
  makeStyles,
  mergeClasses,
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
  TextNumberListLtrRegular,
} from "@fluentui/react-icons";
import { type Finding, SECURITY_CATEGORIES, type Verdict } from "@problem/shared";
import { useEffect, useRef } from "react";
import { Markdown } from "../conversation/Markdown.tsx";
import { location } from "../findings/model.ts";
import { Part, SeverityBadge } from "../findings/Parts.tsx";
import { isActive } from "./model.ts";

const useStyles = makeStyles({
  actions: { display: "flex", gap: tokens.spacingHorizontalS, flexWrap: "wrap" },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalM,
    padding: `${tokens.spacingVerticalL} ${tokens.spacingHorizontalL}`,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    minWidth: 0,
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
  // Dismissed or withdrawn: a dashed border, no blending (keeps contrast in every theme).
  closed: { border: `${tokens.strokeWidthThin} dashed ${tokens.colorNeutralStroke1}` },
  findingHeader: {
    display: "flex",
    alignItems: "flex-start",
    flexWrap: "wrap",
    columnGap: tokens.spacingHorizontalL,
    rowGap: tokens.spacingVerticalS,
  },
  findingSummary: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalS,
    flexGrow: 1,
    flexBasis: "320px",
    minWidth: 0,
  },
  heading: { margin: 0, display: "flex", alignItems: "baseline", gap: tokens.spacingHorizontalS },
  headline: { display: "flex", alignItems: "center", gap: tokens.spacingHorizontalS, minWidth: 0 },
  meta: { display: "flex", alignItems: "center", gap: tokens.spacingHorizontalS, flexWrap: "wrap" },
  muted: { color: tokens.colorNeutralForeground3 },
  number: {
    fontFamily: tokens.fontFamilyMonospace,
    color: tokens.colorNeutralForeground3,
    fontWeight: tokens.fontWeightRegular,
  },
  parts: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL },
});

function verdictLabel(finding: Finding): string | null {
  if (finding.withdrawnReason !== null) return "Withdrawn";
  if (finding.verdict === "accepted") return "Accepted";
  if (finding.verdict === "dismissed") return "Dismissed";
  return null;
}

interface CardProps {
  finding: Finding;
  /** Scroll to this card once (the finding was chosen in search, Activity or Changes). */
  focused: boolean;
  onOpen: (finding: Finding) => void;
  onDecide: (finding: Finding, verdict: Verdict) => void;
  onAsk: (finding: Finding) => void;
}

/** One security finding: what, where, why it is risky and the fix. */
export function SecurityFindingCard({ finding, focused, onOpen, onDecide, onAsk }: CardProps) {
  const styles = useStyles();
  const where = location(finding);
  const verdict = verdictLabel(finding);
  const category = finding.securityCategory;
  const card = useRef<HTMLElement>(null);
  // Once, when the card appears: later renders (verdicts, new reports) must not pull focus back.
  useEffect(() => {
    if (!focused) return;
    card.current?.focus({ preventScroll: true });
    card.current?.scrollIntoView?.({ block: "start" });
  }, [focused]);
  return (
    <article
      className={mergeClasses(styles.card, !isActive(finding) && styles.closed)}
      aria-label={`Security finding #${finding.number}`}
      tabIndex={focused ? -1 : undefined}
      ref={card}
    >
      <header className={styles.findingHeader}>
        <div className={styles.findingSummary}>
          <div className={styles.headline}>
            <SeverityBadge severity={finding.severity} />
            <Subtitle2 as="h4" className={styles.heading}>
              <span className={styles.number}>#{finding.number}</span>
              <span>{finding.title}</span>
            </Subtitle2>
          </div>
          <div className={styles.meta}>
            {category !== null && (
              <Badge appearance="outline" shape="rounded" color="danger">
                {SECURITY_CATEGORIES[category].label}
              </Badge>
            )}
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
            {verdict && (
              <Badge appearance="outline" shape="rounded" color="informative">
                {verdict}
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
          <Button icon={<ChatRegular />} onClick={() => onAsk(finding)}>
            Ask about #{finding.number}
          </Button>
        </div>
      </header>
      {finding.withdrawnReason !== null && (
        <MessageBar intent="info">
          <MessageBarBody>Withdrawn by Claude: {finding.withdrawnReason}</MessageBarBody>
        </MessageBar>
      )}
      <div className={styles.parts}>
        <Part icon={<BugRegular />} title="Why it is risky">
          <Markdown text={finding.problem} />
        </Part>
        {finding.reproduction.trim() !== "" && (
          <Part icon={<TextNumberListLtrRegular />} title="How to reproduce">
            <Markdown text={finding.reproduction} />
          </Part>
        )}
        <Part icon={<LightbulbRegular />} title="Suggested fix">
          {finding.suggestion.trim() !== "" ? (
            <Markdown text={finding.suggestion} />
          ) : (
            <Body1 className={styles.muted}>No fix suggested yet.</Body1>
          )}
        </Part>
      </div>
    </article>
  );
}
