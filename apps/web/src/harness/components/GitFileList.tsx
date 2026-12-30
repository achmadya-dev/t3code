/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  FolderIcon,
  FolderTreeIcon,
  ListIcon,
  SearchIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { toastManager } from "../../components/ui/toast";
import type { BridgeGitCommitFile } from "../localBridgeClient";

export function splitFilePath(filePath: string): { readonly name: string; readonly dir: string } {
  const idx = filePath.lastIndexOf("/");
  if (idx < 0) return { name: filePath, dir: "" };
  return { name: filePath.slice(idx + 1), dir: filePath.slice(0, idx) };
}

function statusBadgeTone(status: string): "add" | "mod" | "del" | "ren" | "untracked" {
  const ch = status.toUpperCase();
  if (ch === "A") return "add";
  if (ch === "D" || ch === "U") return "del";
  if (ch === "R" || ch === "C") return "ren";
  if (ch === "?") return "untracked";
  return "mod";
}

interface TreeDirNode {
  readonly kind: "dir";
  readonly path: string;
  readonly name: string;
  readonly children: Array<TreeDirNode | TreeFileNode>;
}

interface TreeFileNode {
  readonly kind: "file";
  readonly file: BridgeGitCommitFile;
  readonly name: string;
}

function buildCollapsedTree(
  files: readonly BridgeGitCommitFile[],
): Array<TreeDirNode | TreeFileNode> {
  const root: TreeDirNode = { kind: "dir", path: "", name: "", children: [] };

  for (const file of files) {
    const parts = file.path.split("/").filter(Boolean);
    let current = root;
    let accum = "";
    for (let i = 0; i < parts.length - 1; i += 1) {
      const segment = parts[i]!;
      accum = accum ? `${accum}/${segment}` : segment;
      let next = current.children.find(
        (child): child is TreeDirNode => child.kind === "dir" && child.name === segment,
      );
      if (!next) {
        next = { kind: "dir", path: accum, name: segment, children: [] };
        current.children.push(next);
      }
      current = next;
    }
    current.children.push({
      kind: "file",
      file,
      name: parts.at(-1) ?? file.path,
    });
  }

  const collapse = (node: TreeDirNode): TreeDirNode => {
    const collapsedChildren = node.children.map((child) =>
      child.kind === "dir" ? collapse(child) : child,
    );
    collapsedChildren.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    if (
      node.path !== "" &&
      collapsedChildren.length === 1 &&
      collapsedChildren[0]?.kind === "dir"
    ) {
      const only = collapsedChildren[0];
      return {
        kind: "dir",
        path: only.path,
        name: `${node.name}/${only.name}`,
        children: only.children,
      };
    }
    return { ...node, children: collapsedChildren };
  };

  return collapse(root).children;
}

function flattenVisibleTreeFiles(
  nodes: readonly (TreeDirNode | TreeFileNode)[],
  collapsedDirs: ReadonlySet<string>,
): BridgeGitCommitFile[] {
  const result: BridgeGitCommitFile[] = [];
  for (const node of nodes) {
    if (node.kind === "file") {
      result.push(node.file);
    } else if (!collapsedDirs.has(node.path)) {
      result.push(...flattenVisibleTreeFiles(node.children, collapsedDirs));
    }
  }
  return result;
}

export function GitFileList({
  files,
  selectedPath,
  onSelect,
}: {
  readonly files: readonly BridgeGitCommitFile[];
  readonly selectedPath: string | null;
  readonly onSelect: (path: string) => void;
}) {
  const [viewMode, setViewMode] = useState<"flat" | "tree">(() =>
    files.length > 8 ? "tree" : "flat",
  );
  const [filterText, setFilterText] = useState("");
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(() => new Set());
  const rowRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const q = filterText.trim().toLowerCase();
  const filteredFiles = q ? files.filter((file) => file.path.toLowerCase().includes(q)) : files;
  const treeNodes = viewMode === "tree" ? buildCollapsedTree(filteredFiles) : [];
  const orderedVisibleFiles =
    viewMode === "tree" ? flattenVisibleTreeFiles(treeNodes, collapsedDirs) : filteredFiles;

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const copyPath = (filePath: string) => {
    void navigator.clipboard.writeText(filePath).then(() => {
      toastManager.add({ type: "success", title: "Copied file path" });
    });
  };

  const handleRowKeyDown = (event: React.KeyboardEvent, filePath: string) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const idx = orderedVisibleFiles.findIndex((f) => f.path === filePath);
    if (idx < 0) return;
    event.preventDefault();
    const target = orderedVisibleFiles[event.key === "ArrowDown" ? idx + 1 : idx - 1];
    if (!target) return;
    onSelect(target.path);
    requestAnimationFrame(() => rowRefs.current.get(target.path)?.focus());
  };

  const renderFileRow = (file: BridgeGitCommitFile, depth: number, showDir: boolean) => {
    const active = selectedPath === file.path;
    const { name, dir } = splitFilePath(file.path);
    return (
      <div
        key={file.path}
        className="group flex items-center gap-0.5 pr-1"
        style={depth > 0 ? { paddingInlineStart: `${depth * 0.75}rem` } : undefined}
      >
        <button
          ref={(el) => {
            if (el) rowRefs.current.set(file.path, el);
            else rowRefs.current.delete(file.path);
          }}
          type="button"
          className="harness-st-item flex-1"
          aria-pressed={active}
          onClick={() => onSelect(file.path)}
          onKeyDown={(e) => handleRowKeyDown(e, file.path)}
        >
          <span className="harness-git-status-badge" data-status={statusBadgeTone(file.status)}>
            {file.status}
          </span>
          <span className="min-w-0 flex-1 truncate">
            <span className="font-mono text-xs font-medium text-foreground">{name}</span>
            {showDir && dir ? (
              <span className="ms-1.5 font-mono text-2xs text-muted-foreground">{dir}</span>
            ) : null}
          </span>
          <span className="harness-git-live shrink-0 font-mono text-2xs">+{file.additions}</span>
          <span className="harness-git-critical shrink-0 font-mono text-2xs">
            -{file.deletions}
          </span>
        </button>
        <span className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
          <Button
            variant="ghost-muted"
            size="icon-tiny"
            aria-label={`Copy path ${file.path}`}
            onClick={() => copyPath(file.path)}
          >
            <CopyIcon />
          </Button>
        </span>
      </div>
    );
  };

  const renderNodes = (nodes: readonly (TreeDirNode | TreeFileNode)[], depth: number) =>
    nodes.map((node) => {
      if (node.kind === "file") {
        return renderFileRow(node.file, depth, false);
      }
      const collapsed = collapsedDirs.has(node.path);
      return (
        <div key={`dir:${node.path}`}>
          <button
            type="button"
            className="harness-st-item text-muted-foreground"
            style={depth > 0 ? { paddingInlineStart: `${depth * 0.75 + 0.25}rem` } : undefined}
            onClick={() => toggleDir(node.path)}
          >
            {collapsed ? (
              <ChevronRightIcon className="size-3 shrink-0" />
            ) : (
              <ChevronDownIcon className="size-3 shrink-0" />
            )}
            <FolderIcon className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate font-mono text-xs">{node.name}</span>
          </button>
          {!collapsed ? renderNodes(node.children, depth + 1) : null}
        </div>
      );
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2 pb-1.5">
        <span className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
          Changed files ({filteredFiles.length}
          {q ? `/${files.length}` : ""})
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            variant={viewMode === "flat" ? "secondary" : "ghost-muted"}
            size="icon-tiny"
            aria-label="Flat file list"
            aria-pressed={viewMode === "flat"}
            onClick={() => setViewMode("flat")}
          >
            <ListIcon />
          </Button>
          <Button
            variant={viewMode === "tree" ? "secondary" : "ghost-muted"}
            size="icon-tiny"
            aria-label="Tree file list"
            aria-pressed={viewMode === "tree"}
            onClick={() => setViewMode("tree")}
          >
            <FolderTreeIcon />
          </Button>
        </div>
      </div>

      {files.length > 6 ? (
        <div className="shrink-0 px-2.5 pb-1.5">
          <div className="harness-search">
            <SearchIcon />
            <Input
              size="compact"
              type="search"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter changed files…"
              aria-label="Filter changed files"
            />
          </div>
        </div>
      ) : null}

      <div className="harness-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-2">
        {filteredFiles.length === 0 ? (
          <p className="px-2 py-3 text-xs text-muted-foreground">No matching files.</p>
        ) : viewMode === "tree" ? (
          renderNodes(treeNodes, 0)
        ) : (
          filteredFiles.map((file) => renderFileRow(file, 0, true))
        )}
      </div>
    </div>
  );
}
