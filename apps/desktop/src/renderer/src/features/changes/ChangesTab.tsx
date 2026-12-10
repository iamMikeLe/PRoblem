import {
  Button,
  Caption1,
  MessageBar,
  MessageBarBody,
  makeStyles,
  Text,
  Tooltip,
  tokens,
} from "@fluentui/react-components";
import { PanelLeftContractRegular, PanelLeftExpandRegular } from "@fluentui/react-icons";
import {
  DEFAULT_CHANGE_FILTERS,
  type Finding,
  hiddenBy,
  type Project,
  type Review,
} from "@problem/shared";
import { useMemo, useState } from "react";
import { LoadingRows } from "../../app/LoadingRows.tsx";
import { type PanelLimits, usePanel } from "../../lib/panel.ts";
import { ResizeHandle } from "../../lib/ResizeHandle.tsx";
import { useFindings } from "../findings/queries.ts";
import { FilterControls, HiddenFiles } from "./FileListControls.tsx";
import { FilePanel } from "./FilePanel.tsx";
import { FileTree } from "./FileTree.tsx";
import { type DiffMode, loadDiffMode, saveDiffMode } from "./model.ts";
import { useChangeSet } from "./queries.ts";
import { UpdateBanner } from "./UpdateBanner.tsx";

/** The file list's width: wide enough for a file name, never wider than most of the window. */
export const FILE_LIST_LIMITS: PanelLimits = { initial: 300, min: 180, max: 800 };

const useStyles = makeStyles({
  root: {
    display: "grid",
    gridTemplateRows: "auto minmax(0, 1fr)",
    gridTemplateColumns: "minmax(0, 1fr)",
    minHeight: 0,
  },
  banner: { padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalL} 0` },
  // Columns are set inline: the file list's width, the resize handle, the diff.
  body: {
    display: "grid",
    minHeight: 0,
    marginTop: tokens.spacingVerticalS,
    borderTop: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  side: {
    display: "grid",
    gridTemplateRows: "auto auto minmax(0, 1fr)",
    minHeight: 0,
    minWidth: 0,
    borderRight: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  sideHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.spacingHorizontalS,
    padding: `${tokens.spacingVerticalXXS} ${tokens.spacingHorizontalXS} ${tokens.spacingVerticalXXS} ${tokens.spacingHorizontalM}`,
    borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  // The collapsed file list: only the button that shows it again.
  rail: {
    display: "flex",
    justifyContent: "center",
    paddingTop: tokens.spacingVerticalXXS,
    borderRight: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  // Deep folders scroll sideways; the panel can also be widened.
  tree: { overflow: "auto", minHeight: 0, paddingBlock: tokens.spacingVerticalXS },
  main: { display: "grid", gridTemplateRows: "auto auto minmax(0, 1fr)", minHeight: 0 },
  center: {
    display: "grid",
    placeItems: "center",
    padding: tokens.spacingVerticalXXL,
    color: tokens.colorNeutralForeground3,
  },
});

interface Props {
  review: Review;
  project: Project | undefined;
  /** The file to select first (from search); otherwise the first file shown. */
  initialFile?: string | undefined;
  onShowFinding: (finding: Finding) => void;
}

/** The Changes tab: what the review changes since its merge base, with findings on their lines. */
export function ChangesTab({ review, project, initialFile, onShowFinding }: Props) {
  const styles = useStyles();
  const changes = useChangeSet(review.id, review.headSha);
  const findings = useFindings(review.id);
  const [selected, setSelected] = useState<string | undefined>(initialFile);
  const [mode, setMode] = useState<DiffMode>(loadDiffMode);
  const panel = usePanel("changes.files", FILE_LIST_LIMITS);
  const filters = project?.changeFilters ?? DEFAULT_CHANGE_FILTERS;

  const { visible, hidden } = useMemo(() => {
    const all = changes.data?.files ?? [];
    const reasons = all.map((file) => hiddenBy(file.path, filters));
    return {
      visible: all.filter((_, i) => reasons[i] === undefined),
      hidden: all.filter((_, i) => reasons[i] !== undefined),
    };
  }, [changes.data, filters]);
  const files = changes.data?.files ?? [];
  const current = files.find((file) => file.path === selected) ?? visible[0];
  const openFindings = (findings.data ?? []).filter((f) => f.withdrawnReason === null);

  return (
    <div className={styles.root}>
      <div className={styles.banner}>
        <UpdateBanner review={review} />
      </div>
      <div
        className={styles.body}
        style={{
          gridTemplateColumns: panel.collapsed
            ? "auto minmax(0, 1fr)"
            : `${panel.width}px auto minmax(0, 1fr)`,
        }}
      >
        {panel.collapsed ? (
          <div className={styles.rail}>
            <Tooltip content="Show the file list" relationship="label">
              <Button
                appearance="subtle"
                icon={<PanelLeftExpandRegular />}
                aria-expanded={false}
                onClick={() => panel.setCollapsed(false)}
              />
            </Tooltip>
          </div>
        ) : (
          <aside className={styles.side} aria-label="Changed files">
            <div className={styles.sideHeader}>
              <Caption1>
                {visible.length} {visible.length === 1 ? "file" : "files"} changed
              </Caption1>
              <Tooltip content="Hide the file list" relationship="label">
                <Button
                  size="small"
                  appearance="subtle"
                  icon={<PanelLeftContractRegular />}
                  aria-expanded
                  onClick={() => panel.setCollapsed(true)}
                />
              </Tooltip>
            </div>
            {project && (
              <FilterControls
                key={`${project.id}:${filters.exclude.join(",")}`}
                project={project}
                filters={filters}
              />
            )}
            <div className={styles.tree}>
              {changes.isLoading && <LoadingRows label="Loading changes" rows={5} />}
              {changes.error && (
                <MessageBar intent="error">
                  <MessageBarBody>{changes.error.message}</MessageBarBody>
                </MessageBar>
              )}
              {changes.data && visible.length === 0 && (
                <Text className={styles.center}>
                  {files.length === 0
                    ? "No changes against the merge base."
                    : "All changed files are hidden by the filters."}
                </Text>
              )}
              {visible.length > 0 && (
                <FileTree
                  files={visible}
                  selected={current?.path}
                  findings={openFindings}
                  onSelect={setSelected}
                />
              )}
              {hidden.length > 0 && (
                <HiddenFiles files={hidden} selected={current?.path} onSelect={setSelected} />
              )}
            </div>
          </aside>
        )}
        {!panel.collapsed && (
          <ResizeHandle
            label="Resize the file list"
            width={panel.width}
            limits={FILE_LIST_LIMITS}
            onWidth={panel.setWidth}
          />
        )}
        <section className={styles.main} aria-label="Diff">
          {current ? (
            <FilePanel
              review={review}
              file={current}
              mode={mode}
              onMode={(next) => {
                setMode(next);
                saveDiffMode(next);
              }}
              findings={openFindings.filter((f) => f.file === current.path)}
              onShowFinding={onShowFinding}
            />
          ) : (
            <>
              <div />
              <div />
              <Text className={styles.center}>Select a file.</Text>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
