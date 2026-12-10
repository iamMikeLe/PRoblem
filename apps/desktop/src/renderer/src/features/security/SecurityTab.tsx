import {
  Button,
  MessageBar,
  MessageBarBody,
  makeStyles,
  Subtitle2,
  Text,
  tokens,
} from "@fluentui/react-components";
import type { Finding } from "@problem/shared";
import { useId, useState } from "react";
import { LoadingRows } from "../../app/LoadingRows.tsx";
import { SEVERITY_ORDER } from "../findings/model.ts";
import { useFindings, useOpenInEditor, useSetVerdict } from "../findings/queries.ts";
import { isActive } from "./model.ts";
import { useSecurityScan } from "./queries.ts";
import { ScanSummary } from "./ScanSummary.tsx";
import { SecurityFindingCard } from "./SecurityFindingCard.tsx";

const useStyles = makeStyles({
  column: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalXXL,
    maxWidth: "960px",
    padding: `${tokens.spacingVerticalL} ${tokens.spacingHorizontalXL} ${tokens.spacingVerticalXXL}`,
  },
  findings: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL },
  muted: { color: tokens.colorNeutralForeground3 },
  outcome: { display: "flex", alignItems: "center", gap: tokens.spacingHorizontalM },
  root: { overflowY: "auto", minHeight: 0, minWidth: 0 },
  sectionHeading: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
    margin: 0,
  },
});

interface Props {
  reviewId: string;
  /** "Ask about #N": prefill the composer and switch to the conversation. */
  onAsk: (finding: Finding) => void;
  /** Open with this finding shown (it is scrolled to and focused). */
  initialFinding?: number | undefined;
}

/** The security scan of a review: what was checked, and the security findings. */
export function SecurityTab({ reviewId, onAsk, initialFinding }: Props) {
  const styles = useStyles();
  const findings = useFindings(reviewId);
  const scan = useSecurityScan(reviewId);
  const setVerdict = useSetVerdict();
  const openEditor = useOpenInEditor();
  // A dismissed or withdrawn finding chosen elsewhere must be visible.
  const [showClosed, setShowClosed] = useState(initialFinding !== undefined);
  const headingId = useId();

  const security = (findings.data ?? [])
    .filter((finding) => finding.securityCategory !== null)
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.number - b.number);
  const active = security.filter(isActive);
  const closed = security.filter((finding) => !isActive(finding));
  const shown = showClosed ? [...active, ...closed] : active;

  const error = findings.error ?? scan.error ?? setVerdict.error ?? openEditor.error;

  return (
    <div className={styles.root}>
      <div className={styles.column}>
        {error && (
          <MessageBar intent="error">
            <MessageBarBody>{error.message}</MessageBarBody>
          </MessageBar>
        )}
        {findings.isLoading || scan.isLoading ? (
          <LoadingRows label="Loading security scan" />
        ) : (
          <>
            <ScanSummary scan={scan.data} findings={security} />
            <section className={styles.findings} aria-labelledby={headingId}>
              <div className={styles.outcome}>
                <Subtitle2 as="h3" id={headingId} className={styles.sectionHeading}>
                  Security findings ({active.length})
                </Subtitle2>
                {closed.length > 0 && (
                  <Button
                    size="small"
                    appearance="subtle"
                    aria-pressed={showClosed}
                    onClick={() => setShowClosed(!showClosed)}
                  >
                    {showClosed
                      ? "Hide dismissed and withdrawn"
                      : `Show dismissed and withdrawn (${closed.length})`}
                  </Button>
                )}
              </div>
              {shown.length === 0 ? (
                <Text className={styles.muted}>
                  {scan.data
                    ? "No open security findings."
                    : "No security findings yet. Claude reports them here as it reviews."}
                </Text>
              ) : (
                shown.map((finding) => (
                  <SecurityFindingCard
                    key={finding.number}
                    finding={finding}
                    focused={finding.number === initialFinding}
                    onAsk={onAsk}
                    onOpen={(target) => {
                      if (target.file === null) return;
                      openEditor.mutate({ id: reviewId, file: target.file, line: target.line });
                    }}
                    onDecide={(target, verdict) =>
                      setVerdict.mutate({ id: reviewId, number: target.number, verdict })
                    }
                  />
                ))
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
