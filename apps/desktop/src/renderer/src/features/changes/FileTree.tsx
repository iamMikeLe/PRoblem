import {
  Caption1,
  makeStyles,
  mergeClasses,
  Tree,
  TreeItem,
  TreeItemLayout,
  tokens,
} from "@fluentui/react-components";
import { DocumentRegular, FolderOpenRegular, FolderRegular } from "@fluentui/react-icons";
import type { ChangedFile, Finding } from "@problem/shared";
import { useMemo, useState } from "react";
import { useTheme } from "../../lib/theme.ts";
import { fileIconName, folderIconName, type IconTone, iconUrl } from "./fileIcons.ts";
import { buildTree, type TreeNode } from "./model.ts";

const STATUS_LETTER: Record<ChangedFile["status"], string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
  copied: "C",
  "type-changed": "T",
};

const useStyles = makeStyles({
  // The file-type icons are pictures, at the size of Fluent's small tree icons.
  icon: { width: "16px", height: "16px", display: "block" },
  fileName: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  selected: { backgroundColor: tokens.colorNeutralBackground1Selected },
  counts: {
    display: "flex",
    gap: tokens.spacingHorizontalXS,
    fontFamily: tokens.fontFamilyMonospace,
  },
  added: { color: tokens.colorPaletteGreenForeground1 },
  deleted: { color: tokens.colorPaletteRedForeground1 },
  letter: {
    fontFamily: tokens.fontFamilyMonospace,
    color: tokens.colorNeutralForeground3,
    textDecorationLine: "none",
  },
});

export function FileTree({
  files,
  selected,
  findings,
  onSelect,
}: {
  files: readonly ChangedFile[];
  selected: string | undefined;
  findings: readonly Finding[];
  onSelect: (path: string) => void;
}) {
  const nodes = useMemo(() => buildTree(files), [files]);
  // Folders start open, new ones too (after a refresh); the ones the user closed stay closed.
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const openItems = useMemo(
    () => allFolders(nodes).filter((value) => !closed.has(value)),
    [nodes, closed],
  );
  return (
    <Tree
      aria-label="Changed files"
      size="small"
      openItems={openItems}
      onOpenChange={(_, data) => {
        const value = String(data.value);
        setClosed((previous) => {
          const next = new Set(previous);
          if (data.open) next.delete(value);
          else next.add(value);
          return next;
        });
      }}
    >
      <TreeNodes
        nodes={nodes}
        selected={selected}
        findings={findings}
        closed={closed}
        onSelect={onSelect}
      />
    </Tree>
  );
}

function allFolders(nodes: readonly TreeNode[]): string[] {
  return nodes.flatMap((node) =>
    node.kind === "folder" ? [`dir:${node.path}`, ...allFolders(node.children)] : [],
  );
}

/** A Material Icon Theme icon; decorative, the tree item's text names the file or folder. */
function MaterialIcon({
  name,
  fallback,
}: {
  name: string;
  fallback: "file" | "folder" | "folder-open";
}) {
  const styles = useStyles();
  const url = iconUrl(name, fallback);
  if (url === undefined) {
    return fallback === "file" ? (
      <DocumentRegular />
    ) : fallback === "folder" ? (
      <FolderRegular />
    ) : (
      <FolderOpenRegular />
    );
  }
  return <img className={styles.icon} src={url} alt="" aria-hidden draggable={false} />;
}

function TreeNodes({
  nodes,
  selected,
  findings,
  closed,
  onSelect,
}: {
  nodes: readonly TreeNode[];
  selected: string | undefined;
  findings: readonly Finding[];
  closed: ReadonlySet<string>;
  onSelect: (path: string) => void;
}) {
  const styles = useStyles();
  const tone: IconTone = useTheme((state) => (state.name === "light" ? "light" : "dark"));
  return (
    <>
      {nodes.map((node) => {
        if (node.kind === "folder") {
          const open = !closed.has(`dir:${node.path}`);
          return (
            <TreeItem key={node.path} itemType="branch" value={`dir:${node.path}`}>
              <TreeItemLayout
                iconBefore={
                  <MaterialIcon
                    name={folderIconName(node.name, open, tone)}
                    fallback={open ? "folder-open" : "folder"}
                  />
                }
              >
                {node.name}
              </TreeItemLayout>
              <Tree>
                <TreeNodes
                  nodes={node.children}
                  selected={selected}
                  findings={findings}
                  closed={closed}
                  onSelect={onSelect}
                />
              </Tree>
            </TreeItem>
          );
        }
        const { file } = node;
        const count = findings.filter((f) => f.file === file.path).length;
        const isSelected = file.path === selected;
        return (
          <TreeItem
            key={file.path}
            itemType="leaf"
            value={file.path}
            aria-current={isSelected ? "true" : undefined}
            onClick={() => onSelect(file.path)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") onSelect(file.path);
            }}
          >
            <TreeItemLayout
              className={mergeClasses(isSelected && styles.selected)}
              iconBefore={<MaterialIcon name={fileIconName(node.name, tone)} fallback="file" />}
              aside={
                <span className={styles.counts}>
                  {count > 0 && <Caption1>{count} ⚑</Caption1>}
                  {file.additions === null ? (
                    <Caption1>bin</Caption1>
                  ) : (
                    <>
                      <Caption1 className={styles.added}>+{file.additions}</Caption1>
                      <Caption1 className={styles.deleted}>−{file.deletions}</Caption1>
                    </>
                  )}
                </span>
              }
            >
              <span
                className={styles.fileName}
                title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
              >
                <abbr className={styles.letter} title={file.status}>
                  {STATUS_LETTER[file.status]}
                </abbr>{" "}
                {node.name}
              </span>
            </TreeItemLayout>
          </TreeItem>
        );
      })}
    </>
  );
}
