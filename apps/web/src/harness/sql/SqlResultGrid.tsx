/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import {
  columnResizingFeature,
  columnSizingFeature,
  createSortedRowModel,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type ColumnDef,
  type ColumnSizingState,
  type SortingState,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FilterIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { randomUUID } from "~/lib/utils";
import {
  buildPrimaryKeyRowId,
  exportRowsToCsv,
  exportRowsToInsertSql,
  exportRowsToJson,
  formatCellDisplay,
  formatDurationMs,
  parseEditedCellInput,
} from "./sqlHelpers";
import type {
  SqlApplyChangesCommitResult,
  SqlApplyChangesDryRunResult,
  SqlDriver,
  SqlFilterOp,
  SqlResultColumn,
  SqlTableFilter,
} from "./types";

const FILTER_OPS: ReadonlyArray<{ readonly value: SqlFilterOp; readonly label: string }> = [
  { value: "=", label: "=" },
  { value: "!=", label: "!=" },
  { value: "like", label: "LIKE" },
  { value: "contains", label: "Contains" },
  { value: ">", label: ">" },
  { value: "<", label: "<" },
  { value: "is_null", label: "IS NULL" },
  { value: "is_not_null", label: "IS NOT NULL" },
];

const NO_FILTER_COL = "__none__";
const ROW_HEIGHT = 28;
const GUTTER_WIDTH = 48;

const sqlTableFeatures = tableFeatures({
  columnSizingFeature,
  columnResizingFeature,
  rowSortingFeature,
  sortFns,
  sortedRowModel: createSortedRowModel(),
});

interface GridRowRecord {
  readonly rowId: string;
  readonly kind: "existing" | "inserted";
  readonly rowIndex: number;
  readonly values: readonly unknown[];
  readonly originalValues?: readonly unknown[];
  readonly pkValues?: Readonly<Record<string, unknown>>;
  readonly deleted: boolean;
  readonly dirtyColumns: ReadonlySet<string>;
}

interface SelectedCellInfo {
  readonly rowId: string;
  readonly rowKind: "existing" | "inserted";
  readonly colIndex: number;
  readonly columnName: string;
  readonly dataType: string;
  readonly pkValues?: Readonly<Record<string, unknown>>;
}

interface EditingCellState {
  readonly rowId: string;
  readonly colIndex: number;
  readonly columnName: string;
  readonly value: string;
}

interface StagedInsert {
  readonly tempId: string;
  readonly values: Record<string, unknown>;
}

interface StagedUpdate {
  readonly pkValues: Record<string, unknown>;
  readonly values: Record<string, unknown>;
}

export interface SqlResultGridProps {
  readonly mode: "query" | "table";
  readonly driver: SqlDriver;
  readonly tableName?: string | null;
  readonly schemaName?: string | null;
  readonly columns: readonly SqlResultColumn[];
  readonly rows: readonly (readonly unknown[])[];
  readonly loading?: boolean;
  readonly durationMs?: number | null;
  readonly command?: string | null;
  readonly affectedRows?: number | null;
  readonly hasMore?: boolean;
  readonly truncated?: boolean;
  readonly readOnly?: boolean;
  readonly primaryKeys?: readonly string[];
  readonly pageSize?: number;
  readonly offset?: number;
  readonly sortBy?: string | null;
  readonly sortDir?: "asc" | "desc";
  readonly filter?: SqlTableFilter | null;
  readonly onServerSortChange?: (column: string | null, dir: "asc" | "desc") => void;
  readonly onFilterChange?: (filter: SqlTableFilter | null) => void;
  readonly onPageChange?: (nextOffset: number) => void;
  readonly onPageSizeChange?: (nextPageSize: number) => void;
  readonly onRefresh?: () => void;
  readonly onPreviewChanges?: (payload: {
    readonly inserts: readonly Readonly<Record<string, unknown>>[];
    readonly updates: readonly {
      readonly key: Readonly<Record<string, unknown>>;
      readonly values: Readonly<Record<string, unknown>>;
    }[];
    readonly deletes: readonly Readonly<Record<string, unknown>>[];
  }) => Promise<SqlApplyChangesDryRunResult>;
  readonly onCommitChanges?: (payload: {
    readonly inserts: readonly Readonly<Record<string, unknown>>[];
    readonly updates: readonly {
      readonly key: Readonly<Record<string, unknown>>;
      readonly values: Readonly<Record<string, unknown>>;
    }[];
    readonly deletes: readonly Readonly<Record<string, unknown>>[];
  }) => Promise<SqlApplyChangesCommitResult>;
}

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text: string, successLabel: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toastManager.add({ type: "success", title: successLabel });
  } catch {
    toastManager.add({ type: "error", title: "Failed to copy to clipboard." });
  }
}

function renderFormattedCellValue(value: unknown) {
  const display = formatCellDisplay(value);
  switch (display.kind) {
    case "null":
      return <span data-sql-cell-null>NULL</span>;
    case "boolean":
      return <span data-sql-cell-bool={display.text}>{display.text}</span>;
    case "blob":
      return (
        <span data-sql-cell-blob className="truncate font-mono">
          {display.text}
        </span>
      );
    case "json":
      return (
        <span data-sql-cell-json className="truncate font-mono">
          {display.text}
        </span>
      );
    case "number":
      return <span className="truncate font-mono">{display.text}</span>;
    case "text":
      return <span className="truncate">{display.text}</span>;
  }
}

function extractPkValues(
  columns: readonly SqlResultColumn[],
  row: readonly unknown[],
  primaryKeys: readonly string[],
): Record<string, unknown> {
  const pkObj: Record<string, unknown> = {};
  for (const pk of primaryKeys) {
    const idx = columns.findIndex((c) => c.name === pk);
    pkObj[pk] = idx >= 0 ? (row[idx] ?? null) : null;
  }
  return pkObj;
}

export function SqlResultGrid({
  mode,
  driver,
  tableName,
  schemaName,
  columns,
  rows,
  loading = false,
  durationMs = null,
  command = null,
  affectedRows = null,
  hasMore = false,
  truncated = false,
  readOnly = false,
  primaryKeys = [],
  pageSize = 100,
  offset = 0,
  sortBy = null,
  sortDir = "asc",
  filter = null,
  onServerSortChange,
  onFilterChange,
  onPageChange,
  onPageSizeChange,
  onRefresh,
  onPreviewChanges,
  onCommitChanges,
}: SqlResultGridProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>({});
  const [clientFilter, setClientFilter] = useState("");
  const [filterDraftCol, setFilterDraftCol] = useState(filter?.column ?? NO_FILTER_COL);
  const [filterDraftOp, setFilterDraftOp] = useState<SqlFilterOp>(filter?.op ?? "=");
  const [filterDraftValue, setFilterDraftValue] = useState(filter?.value ?? "");
  const [selectedCell, setSelectedCell] = useState<SelectedCellInfo | null>(null);
  const [editingCell, setEditingCell] = useState<EditingCellState | null>(null);
  const [inspectorDraft, setInspectorDraft] = useState("");
  const [stagedInserts, setStagedInserts] = useState<readonly StagedInsert[]>([]);
  const [stagedUpdates, setStagedUpdates] = useState<Readonly<Record<string, StagedUpdate>>>({});
  const [stagedDeletes, setStagedDeletes] = useState<
    Readonly<Record<string, Readonly<Record<string, unknown>>>>
  >({});
  const [applying, setApplying] = useState(false);
  const [previewStatements, setPreviewStatements] = useState<
    readonly { readonly id: string; readonly sql: string }[] | null
  >(null);
  const [commitError, setCommitError] = useState<string | null>(null);

  const canEdit =
    mode === "table" &&
    !readOnly &&
    primaryKeys.length > 0 &&
    Boolean(onCommitChanges && onPreviewChanges);

  const stagedInsertCount = stagedInserts.length;
  const stagedUpdateCount = Object.keys(stagedUpdates).length;
  const stagedDeleteCount = Object.keys(stagedDeletes).length;
  const totalStagedChanges = stagedInsertCount + stagedUpdateCount + stagedDeleteCount;

  const columnIds = columns.map((col, idx) => `${col.name}__${idx}`);

  const rowRecords: GridRowRecord[] = [];
  for (const ins of stagedInserts) {
    rowRecords.push({
      rowId: ins.tempId,
      kind: "inserted",
      rowIndex: -1,
      values: columns.map((col) => (col.name in ins.values ? ins.values[col.name] : null)),
      deleted: false,
      dirtyColumns: new Set(Object.keys(ins.values)),
    });
  }

  const normalizedClientFilter = clientFilter.trim().toLowerCase();
  rows.forEach((rawRow, rowIdx) => {
    if (mode === "query" && normalizedClientFilter) {
      const matched = rawRow.some((cell) =>
        cell === null || cell === undefined
          ? "null".includes(normalizedClientFilter)
          : String(cell).toLowerCase().includes(normalizedClientFilter),
      );
      if (!matched) return;
    }
    const pkValues =
      primaryKeys.length > 0 ? extractPkValues(columns, rawRow, primaryKeys) : undefined;
    const rowId = pkValues ? buildPrimaryKeyRowId(primaryKeys, pkValues) : `row:${offset + rowIdx}`;
    const upd = stagedUpdates[rowId];
    const effectiveValues = upd
      ? columns.map((col, colIdx) =>
          col.name in upd.values ? upd.values[col.name] : rawRow[colIdx],
        )
      : rawRow;
    rowRecords.push({
      rowId,
      kind: "existing",
      rowIndex: rowIdx,
      values: effectiveValues,
      originalValues: rawRow,
      ...(pkValues ? { pkValues } : {}),
      deleted: Boolean(stagedDeletes[rowId]),
      dirtyColumns: new Set(upd ? Object.keys(upd.values) : []),
    });
  });

  const handleServerHeaderClick = (colName: string) => {
    if (mode !== "table" || !onServerSortChange) return;
    if (sortBy !== colName) {
      onServerSortChange(colName, "asc");
    } else if (sortDir === "asc") {
      onServerSortChange(colName, "desc");
    } else {
      onServerSortChange(null, "asc");
    }
  };

  const applyCellValue = (
    rowRecord: GridRowRecord,
    colIndex: number,
    columnName: string,
    nextValue: unknown,
  ) => {
    if (!canEdit) return;
    if (rowRecord.kind === "inserted") {
      setStagedInserts((prev) =>
        prev.map((ins) =>
          ins.tempId === rowRecord.rowId
            ? { ...ins, values: { ...ins.values, [columnName]: nextValue } }
            : ins,
        ),
      );
      return;
    }
    if (!rowRecord.pkValues) return;
    const original = rowRecord.originalValues?.[colIndex];
    const isSame = Object.is(original, nextValue);
    setStagedUpdates((prev) => {
      const next = { ...prev };
      const existing = next[rowRecord.rowId];
      const nextValues = existing ? { ...existing.values } : {};
      if (isSame) {
        delete nextValues[columnName];
      } else {
        nextValues[columnName] = nextValue;
      }
      if (Object.keys(nextValues).length === 0) {
        delete next[rowRecord.rowId];
      } else {
        next[rowRecord.rowId] = {
          pkValues: { ...rowRecord.pkValues },
          values: nextValues,
        };
      }
      return next;
    });
  };

  const startInlineEdit = (rowRecord: GridRowRecord, colIndex: number, columnName: string) => {
    if (!canEdit || rowRecord.deleted) return;
    const rawVal = rowRecord.values[colIndex];
    const text =
      rawVal === null || rawVal === undefined
        ? ""
        : typeof rawVal === "object"
          ? JSON.stringify(rawVal)
          : String(rawVal);
    setEditingCell({
      rowId: rowRecord.rowId,
      colIndex,
      columnName,
      value: text,
    });
  };

  const commitInlineEdit = (rowRecord: GridRowRecord) => {
    if (!editingCell || editingCell.rowId !== rowRecord.rowId) return;
    const col = columns[editingCell.colIndex];
    const originalVal = rowRecord.values[editingCell.colIndex];
    const parsed = parseEditedCellInput(editingCell.value, originalVal, col?.dataType);
    applyCellValue(rowRecord, editingCell.colIndex, editingCell.columnName, parsed);
    setEditingCell(null);
  };

  const handleAddRow = () => {
    if (!canEdit) return;
    const values: Record<string, unknown> = {};
    for (const col of columns) {
      values[col.name] = null;
    }
    const tempId = `insert:${randomUUID()}`;
    setStagedInserts((prev) => [{ tempId, values }, ...prev]);
    if (columns[0]) {
      setSelectedCell({
        rowId: tempId,
        rowKind: "inserted",
        colIndex: 0,
        columnName: columns[0].name,
        dataType: columns[0].dataType,
      });
      setInspectorDraft("");
    }
  };

  const toggleDeleteRow = (rowRecord: GridRowRecord) => {
    if (!canEdit) return;
    if (rowRecord.kind === "inserted") {
      setStagedInserts((prev) => prev.filter((item) => item.tempId !== rowRecord.rowId));
      if (selectedCell?.rowId === rowRecord.rowId) setSelectedCell(null);
      return;
    }
    if (!rowRecord.pkValues) return;
    const pkSnapshot = { ...rowRecord.pkValues };
    setStagedDeletes((prev) => {
      const next = { ...prev };
      if (next[rowRecord.rowId]) {
        delete next[rowRecord.rowId];
      } else {
        next[rowRecord.rowId] = pkSnapshot;
      }
      return next;
    });
  };

  const discardStagedChanges = () => {
    setStagedInserts([]);
    setStagedUpdates({});
    setStagedDeletes({});
    setEditingCell(null);
    setCommitError(null);
    setPreviewStatements(null);
  };

  const buildApplyPayload = () => {
    const inserts = stagedInserts.map((ins) => {
      const filtered: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(ins.values)) {
        if (val !== undefined) filtered[key] = val;
      }
      return filtered;
    });
    const updates = Object.values(stagedUpdates).map((upd) => ({
      key: upd.pkValues,
      values: upd.values,
    }));
    const deletes = Object.values(stagedDeletes);
    return { inserts, updates, deletes };
  };

  const handlePreviewSql = async () => {
    if (!onPreviewChanges || totalStagedChanges === 0) return;
    setApplying(true);
    setCommitError(null);
    try {
      const res = await onPreviewChanges(buildApplyPayload());
      setPreviewStatements(
        res.statements.map((sql, i) => ({ id: `stmt-${i}-${sql.length}`, sql })),
      );
    } catch (err) {
      setCommitError(err instanceof Error ? err.message : "Failed to generate SQL preview.");
    } finally {
      setApplying(false);
    }
  };

  const handleCommit = async () => {
    if (!onCommitChanges || totalStagedChanges === 0) return;
    setApplying(true);
    setCommitError(null);
    try {
      const res = await onCommitChanges(buildApplyPayload());
      toastManager.add({
        type: "success",
        title: `Committed: ${res.applied.inserted} inserted, ${res.applied.updated} updated, ${res.applied.deleted} deleted`,
      });
      discardStagedChanges();
      onRefresh?.();
    } catch (err) {
      setCommitError(err instanceof Error ? err.message : "Failed to commit table changes.");
    } finally {
      setApplying(false);
    }
  };

  const tableColumns: ColumnDef<typeof sqlTableFeatures, GridRowRecord>[] = columns.map(
    (col, colIdx) => ({
      id: columnIds[colIdx]!,
      accessorFn: (row) => row.values[colIdx],
      header: col.name,
      size: Math.min(260, Math.max(120, col.name.length * 9 + 48)),
      minSize: 72,
      maxSize: 640,
      enableSorting: mode === "query",
    }),
  );

  const table = useTable({
    features: sqlTableFeatures,
    data: rowRecords,
    columns: tableColumns,
    state: {
      sorting,
      columnSizing,
    },
    columnResizeMode: "onChange",
    enableColumnResizing: true,
    onSortingChange: setSorting,
    onColumnSizingChange: setColumnSizing,
    getRowId: (row) => row.rowId,
  });

  const tableRows = table.getRowModel().rows;
  // oxlint-disable-next-line react/incompatible-library -- @tanstack/react-virtual useVirtualizer is required for virtualized SQL grid rows
  const virtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const totalHeight = virtualizer.getTotalSize();

  const inspectedRow = selectedCell
    ? (rowRecords.find((r) => r.rowId === selectedCell.rowId) ?? null)
    : null;
  const inspectedValue =
    inspectedRow && selectedCell ? inspectedRow.values[selectedCell.colIndex] : undefined;
  const inspectedDisplay = selectedCell && inspectedRow ? formatCellDisplay(inspectedValue) : null;

  const selectCell = (record: GridRowRecord, colIndex: number) => {
    const col = columns[colIndex];
    if (!col) return;
    const raw = record.values[colIndex];
    setSelectedCell({
      rowId: record.rowId,
      rowKind: record.kind,
      colIndex,
      columnName: col.name,
      dataType: col.dataType,
      ...(record.pkValues ? { pkValues: record.pkValues } : {}),
    });
    const display = formatCellDisplay(raw);
    setInspectorDraft(raw === null || raw === undefined ? "" : display.fullText);
  };

  const handleApplyFilter = () => {
    if (!onFilterChange) return;
    if (filterDraftCol === NO_FILTER_COL) {
      onFilterChange(null);
      return;
    }
    onFilterChange({
      column: filterDraftCol,
      op: filterDraftOp,
      value: filterDraftValue,
    });
  };

  const handleClearFilter = () => {
    setFilterDraftCol(NO_FILTER_COL);
    setFilterDraftOp("=");
    setFilterDraftValue("");
    onFilterChange?.(null);
  };

  const exportRowsData = tableRows.map((r) => r.original.values);
  const exportBaseName = (tableName || "query-result").replace(/[^a-zA-Z0-9._-]+/g, "_");

  const handleExportCopyCsv = () =>
    void copyText(exportRowsToCsv(columns, exportRowsData), "CSV copied");
  const handleExportDownloadCsv = () =>
    downloadTextFile(
      `${exportBaseName}.csv`,
      exportRowsToCsv(columns, exportRowsData),
      "text/csv;charset=utf-8",
    );
  const handleExportCopyJson = () =>
    void copyText(exportRowsToJson(columns, exportRowsData), "JSON copied");
  const handleExportDownloadJson = () =>
    downloadTextFile(
      `${exportBaseName}.json`,
      exportRowsToJson(columns, exportRowsData),
      "application/json;charset=utf-8",
    );
  const handleExportCopyInsert = () => {
    const sqlText = exportRowsToInsertSql({
      driver,
      tableName: tableName || "table_name",
      ...(schemaName ? { schema: schemaName } : {}),
      columns,
      rows: exportRowsData,
    });
    void copyText(sqlText, "INSERT statements copied");
  };

  const hasFilterOpValue = filterDraftOp !== "is_null" && filterDraftOp !== "is_not_null";
  const pageStart = rows.length > 0 ? offset + 1 : 0;
  const pageEnd = offset + rows.length;
  const headerGroup = table.getHeaderGroups()[0];
  const totalWidth = table.getTotalSize() + GUTTER_WIDTH;

  return (
    <div data-sql-grid-shell>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-2.5 py-1.5">
        {mode === "table" ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <div data-sql-filter-col-select>
              <Select
                value={filterDraftCol}
                onValueChange={(val) => setFilterDraftCol(String(val ?? NO_FILTER_COL))}
              >
                <SelectTrigger size="compact" aria-label="Filter column">
                  <SelectValue>
                    {filterDraftCol === NO_FILTER_COL ? "\u00A0" : filterDraftCol}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false} className="min-w-52 max-w-80">
                  <SelectItem value={NO_FILTER_COL}>No filter</SelectItem>
                  {columns.map((col) => (
                    <SelectItem key={col.name} value={col.name}>
                      {col.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div data-sql-filter-op-select>
              <Select
                value={filterDraftOp}
                onValueChange={(val) => setFilterDraftOp((val ?? "=") as SqlFilterOp)}
              >
                <SelectTrigger size="compact" aria-label="Filter operator">
                  <SelectValue>
                    {FILTER_OPS.find((op) => op.value === filterDraftOp)?.label ?? filterDraftOp}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {FILTER_OPS.map((op) => (
                    <SelectItem key={op.value} value={op.value}>
                      {op.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {hasFilterOpValue ? (
              <div className="w-40">
                <Input
                  size="compact"
                  placeholder="Value..."
                  value={filterDraftValue}
                  onChange={(event) => setFilterDraftValue(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") handleApplyFilter();
                  }}
                />
              </div>
            ) : null}
            <Button variant="outline" size="xs" onClick={handleApplyFilter}>
              <FilterIcon /> Apply
            </Button>
            {filter ? (
              <Button variant="ghost-muted" size="xs" onClick={handleClearFilter}>
                <XIcon /> Clear
              </Button>
            ) : null}
            {canEdit ? (
              <Button variant="outline" size="xs" onClick={handleAddRow}>
                <PlusIcon /> Add Row
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <div className="w-48">
              <Input
                size="compact"
                placeholder="Filter rows..."
                value={clientFilter}
                onChange={(event) => setClientFilter(event.currentTarget.value)}
              />
            </div>
            {command ? (
              <span className="text-2xs font-medium text-muted-foreground">{command}</span>
            ) : null}
            {affectedRows !== null && columns.length === 0 ? (
              <span className="text-xs text-foreground">{affectedRows} rows affected</span>
            ) : null}
          </div>
        )}

        <div className="flex items-center gap-1.5">
          {durationMs !== null ? (
            <span className="text-2xs text-muted-foreground">{formatDurationMs(durationMs)}</span>
          ) : null}
          <span className="text-2xs text-muted-foreground">
            {rows.length} {rows.length === 1 ? "row" : "rows"}
            {truncated ? " (truncated)" : ""}
          </span>
          {mode === "table" && onRefresh ? (
            <SharedTooltipTrigger
              label="Refresh table rows"
              render={
                <Button variant="ghost-muted" size="icon-xs" onClick={onRefresh} disabled={loading}>
                  <RefreshCwIcon />
                </Button>
              }
            />
          ) : null}
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="outline"
                  size="xs"
                  disabled={columns.length === 0 || exportRowsData.length === 0}
                >
                  <DownloadIcon /> Export
                </Button>
              }
            />
            <MenuPopup align="end">
              <MenuItem onClick={handleExportCopyCsv}>
                <CopyIcon /> Copy CSV
              </MenuItem>
              <MenuItem onClick={handleExportDownloadCsv}>
                <DownloadIcon /> Download CSV
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={handleExportCopyJson}>
                <CopyIcon /> Copy JSON
              </MenuItem>
              <MenuItem onClick={handleExportDownloadJson}>
                <DownloadIcon /> Download JSON
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={handleExportCopyInsert}>
                <CopyIcon /> Copy SQL INSERT
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>

      {commitError ? (
        <div data-sql-error-banner>
          <span className="min-w-0 flex-1 break-words">{commitError}</span>
          <Button variant="ghost-muted" size="icon-xs" onClick={() => setCommitError(null)}>
            <XIcon />
          </Button>
        </div>
      ) : null}

      <div data-sql-grid-body>
        <div ref={scrollRef} data-sql-grid-scroll>
          {columns.length === 0 ? (
            <div className="flex h-full min-h-24 items-center justify-center p-6 text-center text-xs text-muted-foreground">
              {loading
                ? "Loading rows..."
                : command && affectedRows !== null
                  ? `${command} completed: ${affectedRows} rows affected.`
                  : "No result set to display."}
            </div>
          ) : (
            <div data-sql-grid-table style={{ width: totalWidth }}>
              <div data-sql-grid-header>
                <div data-sql-gutter-cell>#</div>
                {headerGroup?.headers.map((header, colIdx) => {
                  const colMeta = columns[colIdx]!;
                  const isPk = primaryKeys.includes(colMeta.name);
                  const isServerSorted = mode === "table" && sortBy === colMeta.name;
                  const clientSorted = mode === "query" ? header.column.getIsSorted() : false;
                  const sortState = isServerSorted ? sortDir : clientSorted;
                  const isSortable = mode === "query" || Boolean(onServerSortChange);
                  return (
                    <div
                      key={header.id}
                      data-sql-grid-th
                      data-sortable={isSortable ? "true" : undefined}
                      style={{ width: header.getSize() }}
                      onClick={(event) => {
                        if ((event.target as HTMLElement).dataset.sqlColResizer !== undefined)
                          return;
                        if (mode === "table") handleServerHeaderClick(colMeta.name);
                        else header.column.getToggleSortingHandler()?.(event);
                      }}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        <table.FlexRender header={header} />
                      </span>
                      {isPk ? (
                        <span className="text-3xs font-semibold text-muted-foreground">PK</span>
                      ) : null}
                      {colMeta.dataType ? (
                        <span className="hidden truncate text-3xs font-normal text-muted-foreground sm:inline">
                          {colMeta.dataType}
                        </span>
                      ) : null}
                      {sortState === "asc" ? (
                        <ArrowUpIcon className="size-3 shrink-0 text-primary" />
                      ) : sortState === "desc" ? (
                        <ArrowDownIcon className="size-3 shrink-0 text-primary" />
                      ) : isSortable ? (
                        <ArrowUpDownIcon className="size-3 shrink-0 opacity-35" />
                      ) : null}
                      <div
                        data-sql-col-resizer=""
                        data-resizing={header.column.getIsResizing() ? "true" : undefined}
                        onMouseDown={header.getResizeHandler()}
                        onTouchStart={header.getResizeHandler()}
                        onClick={(event) => event.stopPropagation()}
                      />
                    </div>
                  );
                })}
              </div>

              <div className="relative" style={{ height: totalHeight }}>
                {virtualItems.map((virtualRow) => {
                  const row = tableRows[virtualRow.index]!;
                  const record = row.original;
                  const rowState = record.deleted
                    ? "deleted"
                    : record.kind === "inserted"
                      ? "inserted"
                      : record.dirtyColumns.size > 0
                        ? "modified"
                        : undefined;
                  return (
                    <div
                      key={virtualRow.key}
                      data-sql-grid-row
                      data-row-state={rowState}
                      style={{
                        height: virtualRow.size,
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                    >
                      <div data-sql-gutter-cell>
                        {canEdit ? (
                          <SharedTooltipTrigger
                            label={record.deleted ? "Undo delete" : "Delete row"}
                            render={
                              <button
                                type="button"
                                className="inline-flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                                onClick={() => toggleDeleteRow(record)}
                              >
                                {record.deleted ? (
                                  <Undo2Icon className="size-3" />
                                ) : (
                                  <Trash2Icon className="size-3" />
                                )}
                              </button>
                            }
                          />
                        ) : (
                          <span>{offset + virtualRow.index + 1}</span>
                        )}
                      </div>
                      {row.getAllCells().map((cell, colIdx) => {
                        const colMeta = columns[colIdx]!;
                        const isSelected =
                          selectedCell?.rowId === record.rowId && selectedCell.colIndex === colIdx;
                        const isDirty = record.dirtyColumns.has(colMeta.name);
                        const isEditing =
                          editingCell !== null &&
                          editingCell.rowId === record.rowId &&
                          editingCell.colIndex === colIdx;
                        return (
                          <div
                            key={cell.id}
                            data-sql-grid-cell
                            data-selected={isSelected ? "true" : undefined}
                            data-dirty={isDirty ? "true" : undefined}
                            style={{ width: cell.column.getSize() }}
                            onClick={() => selectCell(record, colIdx)}
                            onDoubleClick={() => startInlineEdit(record, colIdx, colMeta.name)}
                          >
                            {isEditing ? (
                              <input
                                data-sql-inline-input
                                value={editingCell.value}
                                autoFocus
                                onChange={(event) => {
                                  const nextVal = event.currentTarget.value;
                                  setEditingCell((prev) =>
                                    prev ? { ...prev, value: nextVal } : null,
                                  );
                                }}
                                onBlur={() => commitInlineEdit(record)}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    event.preventDefault();
                                    commitInlineEdit(record);
                                  } else if (event.key === "Escape") {
                                    event.preventDefault();
                                    setEditingCell(null);
                                  }
                                }}
                              />
                            ) : (
                              renderFormattedCellValue(record.values[colIdx])
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {selectedCell && inspectedRow && inspectedDisplay ? (
          <aside data-sql-inspector>
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold">{selectedCell.columnName}</div>
                <div className="truncate text-3xs text-muted-foreground">
                  {selectedCell.dataType || "value"} · {inspectedDisplay.kind.toUpperCase()}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <SharedTooltipTrigger
                  label="Copy value"
                  render={
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      onClick={() => void copyText(inspectedDisplay.fullText, "Cell value copied")}
                    >
                      <CopyIcon />
                    </Button>
                  }
                />
                <Button variant="ghost-muted" size="icon-xs" onClick={() => setSelectedCell(null)}>
                  <XIcon />
                </Button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
              {canEdit && !inspectedRow.deleted ? (
                <>
                  <Textarea
                    value={inspectorDraft}
                    onChange={(event) => setInspectorDraft(event.currentTarget.value)}
                    rows={10}
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="default"
                      size="xs"
                      onClick={() => {
                        const parsed = parseEditedCellInput(
                          inspectorDraft,
                          inspectedValue,
                          selectedCell.dataType,
                        );
                        applyCellValue(
                          inspectedRow,
                          selectedCell.colIndex,
                          selectedCell.columnName,
                          parsed,
                        );
                      }}
                    >
                      <CheckIcon /> Apply Cell
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        setInspectorDraft("");
                        applyCellValue(
                          inspectedRow,
                          selectedCell.colIndex,
                          selectedCell.columnName,
                          null,
                        );
                      }}
                    >
                      Set NULL
                    </Button>
                  </div>
                </>
              ) : (
                <pre data-sql-code-block className="min-h-0 flex-1 whitespace-pre-wrap break-all">
                  {inspectedDisplay.fullText}
                </pre>
              )}
            </div>
          </aside>
        ) : null}
      </div>

      {totalStagedChanges > 0 ? (
        <div data-sql-staged-bar>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold">Pending changes:</span>
            {stagedInsertCount > 0 ? <span>+{stagedInsertCount} inserted</span> : null}
            {stagedUpdateCount > 0 ? <span>~{stagedUpdateCount} updated</span> : null}
            {stagedDeleteCount > 0 ? <span>-{stagedDeleteCount} deleted</span> : null}
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="xs"
              disabled={applying}
              onClick={() => void handlePreviewSql()}
            >
              <EyeIcon /> Preview SQL
            </Button>
            <Button
              variant="default"
              size="xs"
              disabled={applying}
              onClick={() => void handleCommit()}
            >
              <CheckIcon /> Commit
            </Button>
            <Button
              variant="ghost-muted"
              size="xs"
              disabled={applying}
              onClick={discardStagedChanges}
            >
              <RotateCcwIcon /> Discard
            </Button>
          </div>
        </div>
      ) : null}

      {mode === "table" && onPageChange ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-2.5 py-1.5 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <span>
              Rows {pageStart}-{pageEnd}
              {hasMore ? "+" : ""}
            </span>
            {readOnly ? <span data-sql-ro-badge>Read-only</span> : null}
            {!readOnly && primaryKeys.length === 0 ? (
              <span>No primary key: inline editing disabled</span>
            ) : null}
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
            <div data-sql-toolbar-compact-select>
              <Select
                value={String(pageSize)}
                onValueChange={(val) => onPageSizeChange?.(Number(val ?? 100))}
              >
                <SelectTrigger size="compact" aria-label="Rows per page">
                  <SelectValue>{`${pageSize} / page`}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  <SelectItem value="100">100 / page</SelectItem>
                  <SelectItem value="500">500 / page</SelectItem>
                </SelectPopup>
              </Select>
            </div>
            <Button
              variant="outline"
              size="xs"
              disabled={loading || offset <= 0}
              onClick={() => onPageChange(Math.max(0, offset - pageSize))}
            >
              <ChevronLeftIcon /> Prev
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={loading || !hasMore}
              onClick={() => onPageChange(offset + pageSize)}
            >
              Next <ChevronRightIcon />
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog
        open={previewStatements !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewStatements(null);
        }}
      >
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>SQL Change Preview</DialogTitle>
            <DialogDescription>
              Review generated statements before committing inside a single atomic transaction.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-2">
              {previewStatements?.map((entry) => (
                <pre key={entry.id} data-sql-code-block className="whitespace-pre-wrap break-all">
                  {entry.sql};
                </pre>
              ))}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void copyText(
                  previewStatements?.map((s) => `${s.sql};`).join("\n") ?? "",
                  "SQL preview copied",
                )
              }
            >
              <CopyIcon /> Copy SQL
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPreviewStatements(null)}>
              Close
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={applying}
              onClick={() => void handleCommit()}
            >
              <CheckIcon /> Commit Changes
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
