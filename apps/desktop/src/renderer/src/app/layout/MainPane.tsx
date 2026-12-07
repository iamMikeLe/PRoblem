import { Button, makeStyles, Subtitle1, tokens } from "@fluentui/react-components";
import { DismissRegular } from "@fluentui/react-icons";
import type { Finding, Review } from "@problem/shared";
import { lazy, Suspense, useState } from "react";
import { useDrafts } from "../../features/conversation/drafts.ts";
import { FindingsTab } from "../../features/findings/FindingsTab.tsx";
import { useFindings } from "../../features/findings/queries.ts";
import { PostReviewDialog } from "../../features/github/PostReviewDialog.tsx";
import { useProjects } from "../../features/projects/queries.ts";
import { CloseReviewDialog } from "../../features/reviews/CloseReviewDialog.tsx";
import { StatusDot } from "../../features/reviews/StatusDot.tsx";
import type { SearchTarget } from "../../features/search/GlobalSearch.tsx";
import { useShortcuts } from "../../lib/shortcuts.ts";
import { ErrorBoundary } from "../ErrorBoundary.tsx";
import { LoadingRows } from "../LoadingRows.tsx";
import { ConversationTab } from "./ConversationTab.tsx";
import { NoReview } from "./NoReview.tsx";
import { ReviewDetails } from "./ReviewDetails.tsx";
import { ReviewTabList } from "./ReviewTabs.tsx";
import { type ReviewTab, TABS } from "./tabs.ts";

// The diff viewer and the PR discussion load when their tab is first opened.
const ChangesTab = lazy(() =>
  import("../../features/changes/ChangesTab.tsx").then((m) => ({ default: m.ChangesTab })),
);
const CommentsTab = lazy(() =>
  import("../../features/github/CommentsTab.tsx").then((m) => ({ default: m.CommentsTab })),
);
const SecurityTab = lazy(() =>
  import("../../features/security/SecurityTab.tsx").then((m) => ({ default: m.SecurityTab })),
);

const useStyles = makeStyles({
  root: {
    gridArea: "main",
    display: "grid",
    gridTemplateRows: "auto auto 1fr auto",
    // One column that never grows with its content (long paths, long commands).
    gridTemplateColumns: "minmax(0, 1fr)",
    minHeight: 0,
    minWidth: 0,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalM,
    paddingInline: tokens.spacingHorizontalL,
    borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    minWidth: 0,
  },
  title: {
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    minWidth: 0,
    flexShrink: 1,
  },
});

interface Props {
  review: Review | undefined;
  /** A search result to show in this review (a new object each time one is chosen). */
  focus?: SearchTarget | undefined;
  onClosed: (note: string | null) => void;
  /** Starts a review; undefined while there is no project to review. */
  onNewReview?: (() => void) | undefined;
}

export function MainPane({ review, focus, onClosed, onNewReview }: Props) {
  const styles = useStyles();
  const [tab, setTab] = useState<ReviewTab>("conversation");
  const [closing, setClosing] = useState(false);
  // The review of an "Ask about #N": its composer takes focus once, then this is cleared.
  const [asking, setAsking] = useState<string>();
  // The finding to select when the Findings or Security tab opens from elsewhere.
  const [shownFinding, setShownFinding] = useState<number>();
  // The security finding to show when the Security tab opens from elsewhere, for its review only.
  const [shownSecurity, setShownSecurity] = useState<{ reviewId: string; number: number }>();
  // The file to select when the Changes tab opens from search.
  const [shownFile, setShownFile] = useState<string>();
  // A new search result: switch tabs while rendering (no effect, so no flash of the old tab).
  const [shownFocus, setShownFocus] = useState<SearchTarget>();
  if (focus !== shownFocus && focus?.reviewId === review?.id) {
    setShownFocus(focus);
    setAsking(undefined);
    setShownFinding(focus?.kind === "finding" ? focus.number : undefined);
    setShownFile(focus?.kind === "file" ? focus.path : undefined);
    setTab(
      focus?.kind === "finding"
        ? "findings"
        : focus?.kind === "file"
          ? "changes"
          : focus?.kind === "tab"
            ? focus.tab
            : "conversation",
    );
  }
  // A finding chosen in search or Activity may be a security finding: show it in its own tab.
  const reviewFindings = useFindings(review?.id);
  // Only right after that choice (`shownFocus` is this review's), and once: it moves to
  // `shownSecurity`, so a later report or switching reviews never changes the tab by itself.
  if (
    review &&
    tab === "findings" &&
    shownFinding !== undefined &&
    shownFocus?.reviewId === review.id &&
    reviewFindings.data?.some((f) => f.number === shownFinding && f.securityCategory !== null)
  ) {
    setShownSecurity({ reviewId: review.id, number: shownFinding });
    setShownFinding(undefined);
    setTab("security");
  }
  const projects = useProjects();
  // The "post to GitHub" preview, and the link of the review just posted.
  const [posting, setPosting] = useState(false);
  const [posted, setPosted] = useState<{ reviewId: string; url: string }>();
  const setDraft = useDrafts((state) => state.setDraft);

  const selectTab = (value: ReviewTab) => {
    setAsking(undefined);
    setShownFinding(undefined);
    setShownSecurity(undefined);
    setShownFile(undefined);
    setTab(value);
  };
  const reviewShortcuts = review
    ? {
        ...Object.fromEntries(TABS.map((value, index) => [`${index + 1}`, () => selectTab(value)])),
        r: () => {
          selectTab("conversation");
          setAsking(review.id);
        },
      }
    : {};
  useShortcuts(reviewShortcuts);

  if (!review) {
    // The same <main> as below, so it stays mounted when a review is selected.
    return (
      <main className={styles.root}>
        <NoReview onNewReview={onNewReview} />
      </main>
    );
  }

  const project = projects.data?.find((p) => p.id === review.projectId);
  const securityFinding = shownSecurity?.reviewId === review.id ? shownSecurity.number : undefined;
  const ask = (finding: Finding, request?: string) => {
    const prefix = request ?? `About #${finding.number} (${finding.title}): `;
    // A full request keeps what the user had typed, on its own paragraph below.
    const join = request !== undefined ? "\n\n" : "";
    setDraft(review.id, (current) =>
      current.startsWith(prefix)
        ? current
        : current.trim() === ""
          ? prefix
          : `${prefix}${join}${current}`,
    );
    setAsking(review.id);
    setTab("conversation");
  };

  return (
    <main className={styles.root}>
      <div className={styles.header}>
        <StatusDot review={review} />
        <Subtitle1 as="h2" className={styles.title} title={review.title}>
          {review.title}
        </Subtitle1>
        <ReviewTabList reviewId={review.id} selected={tab} onSelect={selectTab} />
        <Button icon={<DismissRegular />} appearance="subtle" onClick={() => setClosing(true)}>
          Close review
        </Button>
      </div>
      <ReviewDetails
        review={review}
        postedUrl={posted?.reviewId === review.id ? posted.url : undefined}
        onDismissPosted={() => setPosted(undefined)}
      />
      {/* One tab failing leaves the header, the other tabs and the review list working. */}
      <ErrorBoundary resetKey={`${review.id}:${tab}`} what="This tab">
        <Suspense fallback={<LoadingRows label="Loading" />}>
          {tab === "conversation" ? (
            <ConversationTab
              key={review.id}
              review={review}
              autoFocus={asking === review.id}
              onFocused={() => setAsking(undefined)}
            />
          ) : tab === "findings" ? (
            <>
              <FindingsTab
                key={`${review.id}:${shownFinding ?? ""}`}
                reviewId={review.id}
                onAsk={ask}
                initialSelected={shownFinding}
                onPost={() => setPosting(true)}
              />
              {/* The last grid row holds the composer on the Conversation tab. */}
              <div />
            </>
          ) : tab === "security" ? (
            <>
              <SecurityTab
                key={`${review.id}:${securityFinding ?? ""}`}
                reviewId={review.id}
                initialFinding={securityFinding}
                onAsk={(finding) => ask(finding)}
              />
              <div />
            </>
          ) : tab === "changes" ? (
            <>
              <ChangesTab
                key={`${review.id}:${shownFile ?? ""}`}
                review={review}
                initialFile={shownFile}
                project={project}
                onShowFinding={(finding) => {
                  if (finding.securityCategory !== null) {
                    setShownSecurity({ reviewId: review.id, number: finding.number });
                    setTab("security");
                    return;
                  }
                  setShownFinding(finding.number);
                  setTab("findings");
                }}
              />
              <div />
            </>
          ) : (
            <>
              <CommentsTab key={review.id} reviewId={review.id} onPost={() => setPosting(true)} />
              <div />
            </>
          )}
        </Suspense>
      </ErrorBoundary>
      {posting && (
        <PostReviewDialog
          reviewId={review.id}
          open
          onOpenChange={setPosting}
          onPosted={(url) => setPosted({ reviewId: review.id, url })}
        />
      )}
      <CloseReviewDialog
        review={review}
        open={closing}
        onOpenChange={setClosing}
        onClosed={onClosed}
      />
    </main>
  );
}
