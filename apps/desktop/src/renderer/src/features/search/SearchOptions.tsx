import { Caption1, makeStyles, mergeClasses, Text, tokens } from "@fluentui/react-components";
import { ChatRegular, DocumentRegular } from "@fluentui/react-icons";
import type { SearchResults } from "@problem/shared";
import type { ReactNode } from "react";
import { SeverityBadge } from "../findings/FindingsTab.tsx";

/** Where to take the user in a review: from search, or from an Activity row (`tab`). */
export type SearchTarget =
  | { kind: "review"; reviewId: string }
  | { kind: "finding"; reviewId: string; number: number }
  | { kind: "file"; reviewId: string; path: string }
  | { kind: "tab"; reviewId: string; tab: "conversation" | "changes" | "comments" };

export interface Option {
  key: string;
  group: "Reviews" | "Findings" | "Files";
  target: SearchTarget;
  /** What a screen reader announces for the option. */
  label: string;
  render: (terms: readonly string[]) => ReactNode;
}

const useStyles = makeStyles({
  lines: { display: "flex", flexDirection: "column", minWidth: 0 },
  line: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  muted: { color: tokens.colorNeutralForeground3 },
  mark: {
    backgroundColor: "transparent",
    color: tokens.colorBrandForeground1,
    fontWeight: tokens.fontWeightSemibold,
  },
});

const escapeRegExp = (term: string) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `text` with the search words emphasized. */
function Highlight({ text, terms }: { text: string; terms: readonly string[] }) {
  const styles = useStyles();
  if (terms.length === 0) return <>{text}</>;
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  const lower = new Set(terms);
  return (
    <>
      {text.split(pattern).map((part, index) =>
        lower.has(part.toLowerCase()) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one string never reorder
          <mark key={index} className={styles.mark}>
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

export function useOptions(results: SearchResults | undefined): Option[] {
  const styles = useStyles();
  if (!results) return [];
  return [
    ...results.reviews.map(
      (hit): Option => ({
        key: `review:${hit.reviewId}`,
        group: "Reviews",
        target: { kind: "review", reviewId: hit.reviewId },
        label: `Review ${hit.title}`,
        render: (terms) => (
          <>
            <ChatRegular aria-hidden />
            <span className={styles.lines}>
              <Text className={styles.line}>
                <Highlight text={hit.title} terms={terms} />
              </Text>
              <Caption1 className={mergeClasses(styles.line, styles.muted)}>
                <Highlight text={hit.detail} terms={terms} />
              </Caption1>
            </span>
          </>
        ),
      }),
    ),
    ...results.findings.map(
      (hit): Option => ({
        key: `finding:${hit.reviewId}:${hit.number}`,
        group: "Findings",
        target: { kind: "finding", reviewId: hit.reviewId, number: hit.number },
        label: `Finding #${hit.number} ${hit.title} in ${hit.reviewTitle}`,
        render: (terms) => (
          <>
            <SeverityBadge severity={hit.severity} />
            <span className={styles.lines}>
              <Text className={styles.line}>
                #{hit.number} <Highlight text={hit.title} terms={terms} />
              </Text>
              <Caption1 className={mergeClasses(styles.line, styles.muted)}>
                {hit.reviewTitle}
                {hit.excerpt !== null && (
                  <>
                    {" · "}
                    <Highlight text={hit.excerpt} terms={terms} />
                  </>
                )}
              </Caption1>
            </span>
          </>
        ),
      }),
    ),
    ...results.files.map(
      (hit): Option => ({
        key: `file:${hit.reviewId}:${hit.path}`,
        group: "Files",
        target: { kind: "file", reviewId: hit.reviewId, path: hit.path },
        label: `File ${hit.path} in ${hit.reviewTitle}`,
        render: (terms) => (
          <>
            <DocumentRegular aria-hidden />
            <span className={styles.lines}>
              <Text className={mergeClasses(styles.line, styles.mono)}>
                <Highlight text={hit.path} terms={terms} />
              </Text>
              <Caption1 className={mergeClasses(styles.line, styles.muted)}>
                {hit.reviewTitle}
              </Caption1>
            </span>
          </>
        ),
      }),
    ),
  ];
}
