import {
  Button,
  Caption1,
  Field,
  Input,
  makeStyles,
  Switch,
  tokens,
} from "@fluentui/react-components";
import type { ChangedFile, ChangeFilters, Project } from "@problem/shared";
import { useState } from "react";
import { useUpdateProject } from "../projects/queries.ts";

const useStyles = makeStyles({
  filters: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalXS,
    padding: tokens.spacingHorizontalM,
    borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  hidden: {
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`,
    color: tokens.colorNeutralForeground3,
  },
  hiddenFile: {
    display: "flex",
    justifyContent: "flex-start",
    width: "100%",
    fontFamily: tokens.fontFamilyMonospace,
    overflowWrap: "anywhere",
    textAlign: "left",
  },
});

/**
 * Files the filters hide, listed by name (collapsed): a change can always be found, even one a
 * pull request placed in a folder that looks generated.
 */
export function HiddenFiles({
  files,
  selected,
  onSelect,
}: {
  files: readonly ChangedFile[];
  selected: string | undefined;
  onSelect: (path: string) => void;
}) {
  const styles = useStyles();
  return (
    <details className={styles.hidden}>
      <summary>
        <Caption1>
          {files.length} hidden {files.length === 1 ? "file" : "files"}
        </Caption1>
      </summary>
      {files.map((file) => (
        <Button
          key={file.path}
          size="small"
          appearance={file.path === selected ? "secondary" : "subtle"}
          className={styles.hiddenFile}
          onClick={() => onSelect(file.path)}
        >
          {file.path}
        </Button>
      ))}
    </details>
  );
}

/** The project's change filters (hide tests, hide generated files, glob patterns), saved on change. */
export function FilterControls({ project, filters }: { project: Project; filters: ChangeFilters }) {
  const styles = useStyles();
  const update = useUpdateProject();
  const [patterns, setPatterns] = useState(filters.exclude.join(", "));
  const save = (next: ChangeFilters) =>
    update.mutate({ id: project.id, body: { changeFilters: next } });
  const savePatterns = () => {
    const exclude = patterns
      .split(/[,\n]/)
      .map((p) => p.trim())
      .filter((p) => p !== "")
      .slice(0, 50);
    if (exclude.join(",") !== filters.exclude.join(",")) save({ ...filters, exclude });
  };
  return (
    <div className={styles.filters}>
      <Switch
        label="Hide tests"
        checked={filters.hideTests}
        onChange={(_, data) => save({ ...filters, hideTests: data.checked })}
      />
      <Switch
        label="Hide generated files"
        checked={filters.hideGenerated}
        onChange={(_, data) => save({ ...filters, hideGenerated: data.checked })}
      />
      <Field label="Hide patterns" hint="Globs, comma-separated, e.g. docs/**, *.svg" size="small">
        <Input
          size="small"
          value={patterns}
          onChange={(_, data) => setPatterns(data.value)}
          onBlur={savePatterns}
          onKeyDown={(event) => {
            if (event.key === "Enter") savePatterns();
          }}
        />
      </Field>
      <Caption1>Saved for {project.name}</Caption1>
      {update.error && <Caption1 role="alert">{update.error.message}</Caption1>}
    </div>
  );
}
