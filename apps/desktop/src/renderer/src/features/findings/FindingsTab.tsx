import {
  Button,
  MessageBar,
  MessageBarBody,
  makeStyles,
  Tab,
  TabList,
  Text,
  tokens,
} from "@fluentui/react-components";
import { SendRegular } from "@fluentui/react-icons";
import type { Finding, Verdict } from "@problem/shared";
import { useState } from "react";
import { LoadingRows } from "../../app/LoadingRows.tsx";
import { usePanel } from "../../lib/panel.ts";
import { ResizeHandle } from "../../lib/ResizeHandle.tsx";
import { useShortcuts } from "../../lib/shortcuts.ts";
import { FindingDetail } from "./FindingDetail.tsx";
import { FindingsList } from "./FindingsList.tsx";
import {
  DETAIL_LIMITS,
  FILTERS,
  type FindingFilter,
  isFilter,
  matchesFilter,
  SEVERITY_ORDER,
} from "./model.ts";
import { useFindings, useOpenInEditor, useSetVerdict } from "./queries.ts";

// Other modules import these from here; they live in model.ts and Parts.tsx.
export {
  DETAIL_LIMITS,
  type FindingFilter,
  matchesFilter,
  SEVERITY_ORDER,
  stepsRequest,
} from "./model.ts";
export { Part, SeverityBadge } from "./Parts.tsx";

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    minWidth: 0,
  },
  post: { marginInlineStart: "auto" },
  toolbar: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalM,
    padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalL}`,
    borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  // The list keeps room for a few rows however tall the detail is.
  list: { overflowY: "auto", flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: "120px" },
  empty: {
    display: "grid",
    placeItems: "center",
    padding: tokens.spacingVerticalXXL,
    color: tokens.colorNeutralForeground3,
  },
});

interface Props {
  reviewId: string;
  /**
   * "Ask about #N": prefill the composer and switch to the conversation. With `request`, the
   * composer starts with that text instead of "About #N (title): ".
   */
  onAsk: (finding: Finding, request?: string) => void;
  /** Open with this finding selected (from the Changes tab). */
  initialSelected?: number | undefined;
  /** Opens the "post to GitHub" preview. */
  onPost: () => void;
}

/** Findings Claude reported for a review, with the user's verdicts. */
export function FindingsTab({ reviewId, onAsk, initialSelected, onPost }: Props) {
  const styles = useStyles();
  const findings = useFindings(reviewId);
  const setVerdict = useSetVerdict();
  const openEditor = useOpenInEditor();
  // A finding chosen elsewhere may be accepted or dismissed: show all findings then.
  const [filter, setFilter] = useState<FindingFilter>(
    initialSelected === undefined ? "open" : "all",
  );
  const [selected, setSelected] = useState<number | undefined>(initialSelected);
  const detailPanel = usePanel("findings.detail", DETAIL_LIMITS);

  // Security findings have their own tab.
  const all = (findings.data ?? []).filter((finding) => finding.securityCategory === null);
  const shown = all
    .filter((finding) => matchesFilter(finding, filter))
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.number - b.number);
  // The detail stays open after a verdict moves the finding out of the current filter.
  const current = all.find((finding) => finding.number === selected);
  // J/K walk the list as shown; from nothing selected, either key starts at the top.
  const step = (by: 1 | -1) => {
    const index = shown.findIndex((finding) => finding.number === selected);
    const next =
      index === -1 ? shown[0] : shown[Math.min(Math.max(index + by, 0), shown.length - 1)];
    if (next) setSelected(next.number);
  };
  useShortcuts({ j: () => step(1), k: () => step(-1) });
  const count = (value: FindingFilter) =>
    all.filter((finding) => matchesFilter(finding, value)).length;

  const open = (finding: Finding) => {
    if (finding.file === null) return;
    openEditor.mutate({ id: reviewId, file: finding.file, line: finding.line });
  };
  const decide = (finding: Finding, verdict: Verdict) =>
    setVerdict.mutate({ id: reviewId, number: finding.number, verdict });

  const error = findings.error ?? setVerdict.error ?? openEditor.error;

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        <TabList
          size="small"
          selectedValue={filter}
          aria-label="Show findings"
          onTabSelect={(_, data) => {
            if (isFilter(data.value)) setFilter(data.value);
          }}
        >
          {FILTERS.map(({ value, label }) => (
            <Tab key={value} value={value}>
              {label} ({count(value)})
            </Tab>
          ))}
        </TabList>
        <Button className={styles.post} size="small" icon={<SendRegular />} onClick={onPost}>
          Post to GitHub…
        </Button>
      </div>

      <div className={styles.list}>
        {error && (
          <MessageBar intent="error">
            <MessageBarBody>{error.message}</MessageBarBody>
          </MessageBar>
        )}
        {findings.isLoading ? (
          <LoadingRows label="Loading findings" />
        ) : shown.length === 0 ? (
          <div className={styles.empty}>
            <Text>
              {all.length === 0
                ? "No findings yet. Claude reports them here as it reviews."
                : "No findings in this view."}
            </Text>
          </div>
        ) : (
          <FindingsList findings={shown} selected={selected} onSelect={setSelected} onOpen={open} />
        )}
      </div>

      {current && (
        <>
          <ResizeHandle
            label="Resize the finding details"
            orientation="horizontal"
            width={detailPanel.width}
            limits={DETAIL_LIMITS}
            onWidth={detailPanel.setWidth}
          />
          <FindingDetail
            finding={current}
            height={detailPanel.width}
            onOpen={open}
            onDecide={decide}
            onAsk={onAsk}
          />
        </>
      )}
    </div>
  );
}
