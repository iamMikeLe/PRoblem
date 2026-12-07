import {
  Caption1,
  createTableColumn,
  DataGrid,
  DataGridBody,
  DataGridCell,
  DataGridHeader,
  DataGridHeaderCell,
  DataGridRow,
  Link,
  makeStyles,
  type TableColumnDefinition,
  tokens,
} from "@fluentui/react-components";
import type { Finding } from "@problem/shared";
import { location, verdictText } from "./model.ts";
import { SeverityBadge } from "./Parts.tsx";

const useStyles = makeStyles({
  number: { fontFamily: tokens.fontFamilyMonospace, color: tokens.colorNeutralForeground3 },
  title: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  location: {
    fontFamily: tokens.fontFamilyMonospace,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "100%",
  },
  muted: { color: tokens.colorNeutralForeground3 },
});

interface Props {
  findings: Finding[];
  selected: number | undefined;
  onSelect: (number: number | undefined) => void;
  onOpen: (finding: Finding) => void;
}

/** The findings as a selectable grid. */
export function FindingsList({ findings, selected, onSelect, onOpen }: Props) {
  const styles = useStyles();
  const columns: TableColumnDefinition<Finding>[] = [
    createTableColumn<Finding>({
      columnId: "number",
      renderHeaderCell: () => "#",
      renderCell: (finding) => <span className={styles.number}>#{finding.number}</span>,
    }),
    createTableColumn<Finding>({
      columnId: "severity",
      renderHeaderCell: () => "Severity",
      renderCell: (finding) => <SeverityBadge severity={finding.severity} />,
    }),
    createTableColumn<Finding>({
      columnId: "title",
      renderHeaderCell: () => "Title",
      renderCell: (finding) => (
        <span className={styles.title} title={finding.title}>
          {finding.title}
        </span>
      ),
    }),
    createTableColumn<Finding>({
      columnId: "location",
      renderHeaderCell: () => "Location",
      renderCell: (finding) => {
        const where = location(finding);
        return where === null ? (
          <Caption1 className={styles.muted}>Whole change</Caption1>
        ) : (
          <Link
            className={styles.location}
            title={`Open ${where} in your editor`}
            onClick={(event) => {
              // The row would take the click as a selection too.
              event.stopPropagation();
              onOpen(finding);
            }}
          >
            {where}
          </Link>
        );
      },
    }),
    createTableColumn<Finding>({
      columnId: "verdict",
      renderHeaderCell: () => "Verdict",
      renderCell: (finding) => (
        <Caption1>
          {verdictText(finding)}
          {finding.changedSinceVerdict && " · changed"}
          {finding.postedUrl && " · posted"}
        </Caption1>
      ),
    }),
  ];

  return (
    <DataGrid
      items={findings}
      columns={columns}
      getRowId={(finding: Finding) => finding.number}
      selectionMode="single"
      selectedItems={selected === undefined ? [] : [selected]}
      onSelectionChange={(_, data) => {
        const [first] = [...data.selectedItems];
        onSelect(typeof first === "number" ? first : undefined);
      }}
      columnSizingOptions={{
        number: { idealWidth: 48, minWidth: 40 },
        severity: { idealWidth: 90, minWidth: 80 },
        title: { idealWidth: 360, minWidth: 160 },
        location: { idealWidth: 220, minWidth: 120 },
        verdict: { idealWidth: 140, minWidth: 100 },
      }}
      resizableColumns
      aria-label="Findings"
      focusMode="composite"
    >
      <DataGridHeader>
        <DataGridRow>
          {({ renderHeaderCell }) => <DataGridHeaderCell>{renderHeaderCell()}</DataGridHeaderCell>}
        </DataGridRow>
      </DataGridHeader>
      <DataGridBody<Finding>>
        {({ item, rowId }) => (
          <DataGridRow<Finding> key={rowId}>
            {({ renderCell }) => <DataGridCell>{renderCell(item)}</DataGridCell>}
          </DataGridRow>
        )}
      </DataGridBody>
    </DataGrid>
  );
}
