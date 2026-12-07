import {
  Body1Strong,
  Caption1,
  makeStyles,
  mergeClasses,
  Subtitle2,
  tokens,
} from "@fluentui/react-components";
import {
  CheckmarkCircleFilled,
  CheckmarkCircleRegular,
  CircleRegular,
  DismissCircleFilled,
  ShieldCheckmarkRegular,
  ShieldErrorRegular,
  ShieldRegular,
  SubtractCircleRegular,
} from "@fluentui/react-icons";
import {
  type Finding,
  SECURITY_CATEGORIES,
  SECURITY_CATEGORY_ORDER,
  type SecurityScan,
} from "@problem/shared";
import { type ReactNode, useId } from "react";
import { Markdown } from "../conversation/Markdown.tsx";
import { type CheckDisplay, checkStatus, isActive } from "./model.ts";

const useStyles = makeStyles({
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
  check: {
    display: "grid",
    gridTemplateColumns: "auto 1fr auto",
    columnGap: tokens.spacingHorizontalM,
    rowGap: tokens.spacingVerticalXXS,
    alignItems: "start",
    padding: `${tokens.spacingVerticalS} 0`,
    borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  checkBody: { display: "flex", flexDirection: "column", minWidth: 0 },
  checkIcon: { fontSize: tokens.fontSizeBase400, display: "flex", paddingTop: "2px" },
  checks: {
    listStyleType: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    borderTop: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  fail: { color: tokens.colorStatusDangerForeground1 },
  muted: { color: tokens.colorNeutralForeground3 },
  outcome: { display: "flex", alignItems: "center", gap: tokens.spacingHorizontalM },
  outcomeIcon: { fontSize: tokens.fontSizeBase600, display: "flex" },
  outcomeText: { display: "flex", flexDirection: "column", minWidth: 0 },
  pass: { color: tokens.colorStatusSuccessForeground1 },
  sectionHeading: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
    margin: 0,
  },
});

const STATUS: Record<
  CheckDisplay,
  { label: string; icon: ReactNode; tone: "pass" | "fail" | "muted" }
> = {
  pass: { label: "Passed", icon: <CheckmarkCircleFilled />, tone: "pass" },
  fail: { label: "Issues found", icon: <DismissCircleFilled />, tone: "fail" },
  resolved: { label: "Resolved", icon: <CheckmarkCircleRegular />, tone: "muted" },
  "not-applicable": { label: "Not applicable", icon: <SubtractCircleRegular />, tone: "muted" },
  "not-scanned": { label: "Not scanned yet", icon: <CircleRegular />, tone: "muted" },
};

/** The scan's outcome, its summary and the checklist of every category. Always shown. */
export function ScanSummary({
  scan,
  findings,
}: {
  scan: SecurityScan | null | undefined;
  findings: readonly Finding[];
}) {
  const styles = useStyles();
  const headingId = useId();
  const active = findings.filter(isActive).length;
  const statuses = new Map(
    SECURITY_CATEGORY_ORDER.map((category) => [category, checkStatus(category, scan, findings)]),
  );
  // The header never contradicts the rows: any failing row makes it a failed scan.
  const failing = [...statuses.values()].includes("fail");
  const outcome =
    active > 0
      ? {
          icon: <ShieldErrorRegular />,
          tone: styles.fail,
          text: `${active} security ${active === 1 ? "issue" : "issues"} found`,
        }
      : failing
        ? { icon: <ShieldErrorRegular />, tone: styles.fail, text: "Issues reported" }
        : scan
          ? {
              icon: <ShieldCheckmarkRegular />,
              tone: styles.pass,
              text: "No security issues found",
            }
          : { icon: <ShieldRegular />, tone: styles.muted, text: "Not scanned yet" };

  return (
    <section className={styles.card} aria-labelledby={headingId}>
      <div className={styles.outcome}>
        <span className={mergeClasses(styles.outcomeIcon, outcome.tone)} aria-hidden>
          {outcome.icon}
        </span>
        <div className={styles.outcomeText}>
          <Subtitle2 as="h3" id={headingId} className={styles.sectionHeading}>
            Security scan: {outcome.text}
          </Subtitle2>
          <Caption1 className={styles.muted}>
            {scan
              ? `Last scanned ${new Date(scan.updatedAt).toLocaleString()}`
              : "Claude scans every review for the categories below and reports the result here."}
          </Caption1>
        </div>
      </div>
      {scan && <Markdown text={scan.summary} />}
      <ul className={styles.checks} aria-label="Security checks">
        {SECURITY_CATEGORY_ORDER.map((category) => {
          const status = statuses.get(category) ?? "not-scanned";
          const { label, icon, tone } = STATUS[status];
          const count = findings.filter(
            (finding) => isActive(finding) && finding.securityCategory === category,
          ).length;
          const note = scan?.checks.find((check) => check.category === category)?.note;
          return (
            <li key={category} className={styles.check}>
              <span className={mergeClasses(styles.checkIcon, styles[tone])} aria-hidden>
                {icon}
              </span>
              <div className={styles.checkBody}>
                <Body1Strong>{SECURITY_CATEGORIES[category].label}</Body1Strong>
                <Caption1 className={styles.muted}>
                  {note ?? `Checks for ${SECURITY_CATEGORIES[category].covers}.`}
                </Caption1>
              </div>
              <Caption1 className={styles[tone]}>
                {label}
                {count > 0 && ` (${count})`}
              </Caption1>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
