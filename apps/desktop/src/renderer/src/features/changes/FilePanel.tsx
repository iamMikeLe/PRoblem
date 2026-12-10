import {
  Button,
  Caption1,
  MessageBar,
  MessageBarBody,
  makeStyles,
  Spinner,
  Tab,
  TabList,
  Text,
  tokens,
} from "@fluentui/react-components";
import type { ChangedFile, Finding, Review } from "@problem/shared";
import { useOpenInEditor } from "../findings/queries.ts";
import { DiffView, shownNewLines } from "./DiffView.tsx";
import type { DiffMode } from "./model.ts";
import { useFileDiff } from "./queries.ts";

const useStyles = makeStyles({
  fileHeader: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalM,
    padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalL}`,
    borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    minWidth: 0,
  },
  path: {
    fontFamily: tokens.fontFamilyMonospace,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    flexGrow: 1,
  },
  outside: {
    display: "flex",
    flexWrap: "wrap",
    gap: tokens.spacingHorizontalS,
    padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalL}`,
    color: tokens.colorNeutralForeground3,
  },
});

/** One file's header (path, layout, editor link) and its diff. */
export function FilePanel({
  review,
  file,
  mode,
  onMode,
  findings,
  onShowFinding,
}: {
  review: Review;
  file: ChangedFile;
  mode: DiffMode;
  onMode: (mode: DiffMode) => void;
  findings: readonly Finding[];
  onShowFinding: (finding: Finding) => void;
}) {
  const styles = useStyles();
  const diff = useFileDiff(review.id, review.headSha, file.path);
  const editor = useOpenInEditor();
  const shown = diff.data ? shownNewLines(diff.data) : undefined;
  const outside = shown ? findings.filter((f) => f.line === null || !shown.has(f.line)) : [];

  return (
    <>
      <div className={styles.fileHeader}>
        <Text className={styles.path} title={file.path}>
          {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
        </Text>
        <TabList
          size="small"
          selectedValue={mode}
          aria-label="Diff layout"
          onTabSelect={(_, data) => onMode(data.value === "split" ? "split" : "unified")}
        >
          <Tab value="unified">Unified</Tab>
          <Tab value="split">Split</Tab>
        </TabList>
        {file.status !== "deleted" && (
          <Button
            size="small"
            onClick={() => editor.mutate({ id: review.id, file: file.path, line: null })}
          >
            Open in editor
          </Button>
        )}
      </div>
      <div className={styles.outside}>
        {editor.error && <Caption1 role="alert">{editor.error.message}</Caption1>}
        {outside.length > 0 && (
          <>
            <Caption1>Findings outside the changed lines:</Caption1>
            {outside.map((f) => (
              <Button
                key={f.number}
                size="small"
                appearance="subtle"
                onClick={() => onShowFinding(f)}
              >
                #{f.number}
                {f.line !== null && ` (line ${f.line})`} {f.title}
              </Button>
            ))}
          </>
        )}
      </div>
      {diff.isLoading ? (
        <Spinner size="small" label="Loading diff" />
      ) : diff.error ? (
        <MessageBar intent="error">
          <MessageBarBody>{diff.error.message}</MessageBarBody>
        </MessageBar>
      ) : diff.data ? (
        <DiffView
          diff={diff.data}
          mode={mode}
          findings={findings}
          onOpenLine={(line) => editor.mutate({ id: review.id, file: file.path, line })}
          onShowFinding={onShowFinding}
        />
      ) : null}
    </>
  );
}
