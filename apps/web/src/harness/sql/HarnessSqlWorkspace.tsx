/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { useNavigate } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  AlignLeftIcon,
  BookmarkIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Columns3Icon,
  CopyIcon,
  DatabaseIcon,
  ExternalLinkIcon,
  FileCode2Icon,
  HistoryIcon,
  KeyRoundIcon,
  Link2Icon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SaveIcon,
  SearchIcon,
  SquareIcon,
  Table2Icon,
  TablePropertiesIcon,
  Trash2Icon,
  ViewIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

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
import { Label } from "../../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { toastManager } from "../../components/ui/toast";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { isElectron } from "../../env";
import { randomUUID } from "~/lib/utils";
import { checkBridgeHealth } from "../localBridgeClient";
import "./sql.css";
import { SqlBridgeAuthCard } from "./SqlBridgeAuthCard";
import { SqlCodeEditor, type SqlCodeEditorHandle } from "./SqlCodeEditor";
import { SqlConnectionModal } from "./SqlConnectionModal";
import {
  applySqlTableChanges,
  cancelSqlQuery,
  deleteSqlHistory,
  deleteSqlSavedQuery,
  executeSqlQuery,
  fetchSqlCapabilities,
  fetchSqlTableDetail,
  fetchSqlTableRows,
  isSqlAuthError,
  listSqlConnections,
  listSqlDatabases,
  listSqlHistory,
  listSqlObjects,
  listSqlSavedQueries,
  saveSqlSavedQuery,
} from "./sqlBridgeClient";
import {
  buildCodeMirrorSqlSchema,
  buildSelectPreviewSql,
  extractActiveSqlStatement,
  formatDurationMs,
} from "./sqlHelpers";
import { SqlResultGrid } from "./SqlResultGrid";
import { useSqlWorkspaceStore } from "./sqlStore";
import type {
  SqlCapabilities,
  SqlConnectionProfile,
  SqlDriver,
  SqlHistoryItem,
  SqlObjectsResult,
  SqlQueryResult,
  SqlQueryTab,
  SqlSavedQueryItem,
  SqlStructureTab,
  SqlTableDetail,
  SqlTableFilter,
  SqlTableObject,
  SqlTableRowsResult,
  SqlTableTab,
} from "./types";

const NO_CONN_VALUE = "__none__";

export interface HarnessSqlWorkspaceProps {
  readonly mode?: "page" | "panel" | undefined;
}

type BridgePhase = "checking" | "offline" | "auth-required" | "connected";

function shortDriverTag(driver: SqlDriver): string {
  switch (driver) {
    case "postgres":
      return "PG";
    case "mysql":
      return "MY";
    case "sqlite":
      return "SL";
  }
}

async function copyToClipboard(text: string, title: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toastManager.add({ type: "success", title });
  } catch {
    toastManager.add({ type: "error", title: "Failed to copy to clipboard." });
  }
}

function tableDetailKey(
  connectionId: string,
  database: string | null,
  schema: string,
  table: string,
): string {
  return `${connectionId}::${database ?? ""}::${schema}.${table}`;
}

interface TableTabPaneProps {
  readonly tab: SqlTableTab;
  readonly connection: SqlConnectionProfile | null;
}

function TableTabPane({ tab, connection }: TableTabPaneProps) {
  const [pageSize, setPageSize] = useState(100);
  const [offset, setOffset] = useState(0);
  const [sortBy, setSortBy] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [filter, setFilter] = useState<SqlTableFilter | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [state, setState] = useState<{
    readonly requestKey: string;
    readonly data: SqlTableRowsResult | null;
    readonly error: string | null;
  }>({ requestKey: "", data: null, error: null });

  const requestKey = JSON.stringify([
    tab.connectionId,
    tab.database ?? "",
    tab.schema,
    tab.table,
    pageSize,
    offset,
    sortBy ?? "",
    sortDir,
    filter?.column ?? "",
    filter?.op ?? "",
    filter?.value ?? "",
    reloadTick,
  ]);
  const loading = state.requestKey !== requestKey;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches table rows from the local SQL bridge whenever pagination, sort, or filter changes
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const load = async () => {
      try {
        const result = await fetchSqlTableRows(
          {
            connectionId: tab.connectionId,
            table: tab.table,
            limit: pageSize,
            offset,
            ...(tab.database ? { database: tab.database } : {}),
            ...(tab.schema ? { schema: tab.schema } : {}),
            ...(sortBy ? { orderBy: sortBy, orderDir: sortDir } : {}),
            ...(filter
              ? {
                  filterColumn: filter.column,
                  filterOp: filter.op,
                  filterValue: filter.value,
                }
              : {}),
          },
          controller.signal,
        );
        if (!cancelled) {
          setState({ requestKey, data: result, error: null });
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setState({
          requestKey,
          data: null,
          error: err instanceof Error ? err.message : "Failed to load table rows.",
        });
      }
    };
    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    filter,
    offset,
    pageSize,
    requestKey,
    sortBy,
    sortDir,
    tab.connectionId,
    tab.database,
    tab.schema,
    tab.table,
  ]);

  if (!connection) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
        Connection for this table tab is no longer available.
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {state.error ? (
        <div data-sql-error-banner>
          <span className="min-w-0 flex-1 break-words">{state.error}</span>
          <Button variant="outline" size="xs" onClick={() => setReloadTick((n) => n + 1)}>
            Retry
          </Button>
        </div>
      ) : null}
      <SqlResultGrid
        mode="table"
        driver={connection.driver}
        tableName={tab.table}
        schemaName={tab.schema}
        columns={state.data?.columns ?? []}
        rows={state.data?.rows ?? []}
        loading={loading}
        durationMs={state.data?.durationMs ?? null}
        hasMore={state.data?.hasMore ?? false}
        readOnly={connection.readOnly}
        primaryKeys={state.data?.primaryKeys ?? []}
        pageSize={pageSize}
        offset={offset}
        sortBy={sortBy}
        sortDir={sortDir}
        filter={filter}
        onServerSortChange={(col, dir) => {
          setSortBy(col);
          setSortDir(dir);
          setOffset(0);
        }}
        onFilterChange={(nextFilter) => {
          setFilter(nextFilter);
          setOffset(0);
        }}
        onPageChange={(nextOffset) => setOffset(nextOffset)}
        onPageSizeChange={(nextSize) => {
          setPageSize(nextSize);
          setOffset(0);
        }}
        onRefresh={() => setReloadTick((n) => n + 1)}
        onPreviewChanges={(payload) =>
          applySqlTableChanges({
            connectionId: tab.connectionId,
            table: tab.table,
            primaryKeys: state.data?.primaryKeys ?? [],
            inserts: payload.inserts,
            updates: payload.updates,
            deletes: payload.deletes,
            dryRun: true,
            ...(tab.database ? { database: tab.database } : {}),
            ...(tab.schema ? { schema: tab.schema } : {}),
          })
        }
        onCommitChanges={(payload) =>
          applySqlTableChanges({
            connectionId: tab.connectionId,
            table: tab.table,
            primaryKeys: state.data?.primaryKeys ?? [],
            inserts: payload.inserts,
            updates: payload.updates,
            deletes: payload.deletes,
            dryRun: false,
            ...(tab.database ? { database: tab.database } : {}),
            ...(tab.schema ? { schema: tab.schema } : {}),
          })
        }
      />
    </div>
  );
}

interface StructureTabPaneProps {
  readonly tab: SqlStructureTab;
  readonly connection: SqlConnectionProfile | null;
  readonly cachedDetail: SqlTableDetail | undefined;
  readonly onDetailLoaded: (key: string, detail: SqlTableDetail) => void;
  readonly onOpenSelectQuery: (sql: string) => void;
}

function StructureTabPane({
  tab,
  connection,
  cachedDetail,
  onDetailLoaded,
  onOpenSelectQuery,
}: StructureTabPaneProps) {
  const detailKey = tableDetailKey(tab.connectionId, tab.database, tab.schema, tab.table);
  const [state, setState] = useState<{
    readonly key: string;
    readonly error: string | null;
    readonly detail: SqlTableDetail | null;
  }>({
    key: cachedDetail ? detailKey : "",
    error: null,
    detail: cachedDetail ?? null,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches table structure and DDL from the local SQL bridge
  useEffect(() => {
    if (cachedDetail) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetchSqlTableDetail({
          connectionId: tab.connectionId,
          table: tab.table,
          ...(tab.database ? { database: tab.database } : {}),
          ...(tab.schema ? { schema: tab.schema } : {}),
        });
        if (!cancelled) {
          onDetailLoaded(detailKey, res);
          setState({ key: detailKey, error: null, detail: res });
        }
      } catch (err) {
        if (!cancelled) {
          setState({
            key: detailKey,
            error: err instanceof Error ? err.message : "Failed to load table structure.",
            detail: null,
          });
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [
    cachedDetail,
    detailKey,
    onDetailLoaded,
    tab.connectionId,
    tab.database,
    tab.schema,
    tab.table,
  ]);

  const detail = cachedDetail ?? state.detail;
  const loading = !detail && state.key !== detailKey;

  if (!connection) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
        Connection for this table structure tab is no longer available.
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold">
            {tab.schema}.{tab.table}
          </h3>
          <p className="text-xs text-muted-foreground">
            {connection.name} · {detail?.columns.length ?? 0} columns ·{" "}
            {detail?.indexes.length ?? 0} indexes · {detail?.foreignKeys.length ?? 0} foreign keys
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="xs"
            onClick={() =>
              onOpenSelectQuery(buildSelectPreviewSql(connection.driver, tab.schema, tab.table))
            }
          >
            <FileCode2Icon /> Open SELECT Query
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={!detail?.ddl}
            onClick={() => void copyToClipboard(detail?.ddl ?? "", "DDL copied")}
          >
            <CopyIcon /> Copy DDL
          </Button>
        </div>
      </div>

      {state.error ? (
        <div data-sql-error-banner className="rounded-md border border-border">
          <span>{state.error}</span>
        </div>
      ) : null}

      {loading ? (
        <div className="text-xs text-muted-foreground">Loading structure...</div>
      ) : detail ? (
        <>
          <section className="flex flex-col gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Columns
            </h4>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-card text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 font-medium">Type</th>
                    <th className="px-3 py-2 font-medium">Nullable</th>
                    <th className="px-3 py-2 font-medium">Default</th>
                    <th className="px-3 py-2 font-medium">Keys</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono">
                  {detail.columns.map((col) => (
                    <tr key={col.name} className="hover:bg-muted/40">
                      <td className="px-3 py-1.5 font-medium">{col.name}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{col.type || "-"}</td>
                      <td className="px-3 py-1.5">{col.nullable ? "YES" : "NO"}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">
                        {col.defaultValue ?? "-"}
                      </td>
                      <td className="px-3 py-1.5 font-sans">
                        <div className="flex items-center gap-1">
                          {col.isPrimaryKey ? (
                            <span className="rounded bg-primary/15 px-1.5 py-0.5 text-3xs font-semibold text-primary">
                              PK
                            </span>
                          ) : null}
                          {col.isForeignKey ? (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-3xs font-semibold text-foreground">
                              FK
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="flex flex-col gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Indexes
            </h4>
            {detail.indexes.length === 0 ? (
              <p className="text-xs text-muted-foreground">No indexes.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-card text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Name</th>
                      <th className="px-3 py-2 font-medium">Columns</th>
                      <th className="px-3 py-2 font-medium">Flags</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border font-mono">
                    {detail.indexes.map((idx) => (
                      <tr key={idx.name} className="hover:bg-muted/40">
                        <td className="px-3 py-1.5 font-medium">{idx.name}</td>
                        <td className="px-3 py-1.5">{idx.columns.join(", ")}</td>
                        <td className="px-3 py-1.5 font-sans text-2xs text-muted-foreground">
                          {[idx.primary ? "PRIMARY" : "", idx.unique ? "UNIQUE" : ""]
                            .filter(Boolean)
                            .join(" · ") || "INDEX"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="flex flex-col gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Foreign Keys
            </h4>
            {detail.foreignKeys.length === 0 ? (
              <p className="text-xs text-muted-foreground">No foreign keys.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-card text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Constraint</th>
                      <th className="px-3 py-2 font-medium">Column</th>
                      <th className="px-3 py-2 font-medium">References</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border font-mono">
                    {detail.foreignKeys.map((fk) => (
                      <tr key={fk.name} className="hover:bg-muted/40">
                        <td className="px-3 py-1.5">{fk.name}</td>
                        <td className="px-3 py-1.5">{fk.column}</td>
                        <td className="px-3 py-1.5 text-muted-foreground">
                          {fk.referencedTable}.{fk.referencedColumn}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="flex flex-col gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              DDL
            </h4>
            <pre data-sql-code-block>{detail.ddl || "-- No DDL available"}</pre>
          </section>
        </>
      ) : null}
    </div>
  );
}

interface QueryTabPaneProps {
  readonly tab: SqlQueryTab;
  readonly connection: SqlConnectionProfile | null;
  readonly activeDatabase: string | null;
  readonly maxRows: number;
  readonly schemaMap: Readonly<Record<string, readonly string[]>>;
  readonly editorHeightRatio: number;
  readonly onEditorHeightRatioChange: (ratio: number) => void;
  readonly onMaxRowsChange: (maxRows: number) => void;
  readonly onSqlChange: (sql: string) => void;
  readonly onOpenSaveDialog: (tab: SqlQueryTab) => void;
  readonly onHistoryUpdated: () => void;
  readonly result: SqlQueryResult | null;
  readonly queryError: string | null;
  readonly runningQueryId: string | null;
  readonly onQueryStateChange: (
    tabId: string,
    patch: {
      readonly result?: SqlQueryResult | null;
      readonly error?: string | null;
      readonly runningQueryId?: string | null;
    },
  ) => void;
}

function QueryTabPane({
  tab,
  connection,
  activeDatabase,
  maxRows,
  schemaMap,
  editorHeightRatio,
  onEditorHeightRatioChange,
  onMaxRowsChange,
  onSqlChange,
  onOpenSaveDialog,
  onHistoryUpdated,
  result,
  queryError,
  runningQueryId,
  onQueryStateChange,
}: QueryTabPaneProps) {
  const editorRef = useRef<SqlCodeEditorHandle | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [draggingSplit, setDraggingSplit] = useState(false);

  const isRunning = runningQueryId !== null;
  const effectiveDb = activeDatabase ?? tab.database ?? null;

  const runQuery = async (selection?: { readonly from: number; readonly to: number }) => {
    if (!connection || isRunning) return;
    const sel = selection ?? editorRef.current?.getSelection() ?? { from: 0, to: 0 };
    const statement = extractActiveSqlStatement(tab.sql, sel.from, sel.to);
    if (!statement) {
      toastManager.add({ type: "info", title: "Enter a SQL statement to run." });
      return;
    }
    const queryId = randomUUID();
    const controller = new AbortController();
    abortRef.current = controller;
    onQueryStateChange(tab.id, { runningQueryId: queryId, error: null });
    try {
      const res = await executeSqlQuery(
        {
          connectionId: connection.id,
          sql: statement,
          queryId,
          maxRows,
          ...(effectiveDb ? { database: effectiveDb } : {}),
        },
        controller.signal,
      );
      onQueryStateChange(tab.id, { result: res, error: null, runningQueryId: null });
      onHistoryUpdated();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        onQueryStateChange(tab.id, { error: "Query cancelled.", runningQueryId: null });
      } else {
        onQueryStateChange(tab.id, {
          error: err instanceof Error ? err.message : "Query execution failed.",
          runningQueryId: null,
        });
      }
      onHistoryUpdated();
    } finally {
      abortRef.current = null;
    }
  };

  const handleCancel = async () => {
    if (!runningQueryId) return;
    abortRef.current?.abort();
    await cancelSqlQuery(runningQueryId).catch(() => undefined);
    onQueryStateChange(tab.id, { runningQueryId: null });
  };

  const startVerticalResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    setDraggingSplit(true);
    const onMove = (moveEvent: PointerEvent) => {
      if (rect.height <= 0) return;
      const ratio = (moveEvent.clientY - rect.top) / rect.height;
      onEditorHeightRatioChange(ratio);
    };
    const onUp = () => {
      setDraggingSplit(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const topPercent = `${Math.round(editorHeightRatio * 100)}%`;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {isRunning ? (
            <Button variant="destructive-outline" size="xs" onClick={() => void handleCancel()}>
              <SquareIcon /> Cancel
            </Button>
          ) : (
            <SharedTooltipTrigger
              label="Run selection or active statement (Ctrl+Enter)"
              render={
                <Button
                  variant="default"
                  size="xs"
                  disabled={!connection}
                  onClick={() => void runQuery()}
                >
                  <PlayIcon /> Run
                </Button>
              }
            />
          )}
          <SharedTooltipTrigger
            label="Format SQL (Shift+Alt+F)"
            render={
              <Button variant="outline" size="xs" onClick={() => editorRef.current?.format()}>
                <AlignLeftIcon /> Format
              </Button>
            }
          />
          <Button variant="outline" size="xs" onClick={() => onOpenSaveDialog(tab)}>
            <SaveIcon /> Save Query
          </Button>
          <div data-sql-toolbar-compact-select>
            <Select
              value={String(maxRows)}
              onValueChange={(val) => onMaxRowsChange(Number(val ?? 500))}
            >
              <SelectTrigger size="compact" aria-label="Max rows">
                <SelectValue>{`Max ${maxRows}`}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                <SelectItem value="100">Max 100</SelectItem>
                <SelectItem value="500">Max 500</SelectItem>
                <SelectItem value="1000">Max 1000</SelectItem>
                <SelectItem value="5000">Max 5000</SelectItem>
              </SelectPopup>
            </Select>
          </div>
        </div>
        <div className="flex items-center gap-2 text-2xs text-muted-foreground">
          {isRunning ? (
            <span>Executing...</span>
          ) : result ? (
            <span>
              {result.command} · {result.rowCount} rows · {formatDurationMs(result.durationMs)}
            </span>
          ) : connection ? (
            <span>Ready</span>
          ) : (
            <span>Select a connection</span>
          )}
        </div>
      </div>

      <div ref={splitContainerRef} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-col overflow-hidden" style={{ height: topPercent }}>
          <SqlCodeEditor
            ref={editorRef}
            value={tab.sql}
            driver={connection?.driver ?? null}
            schema={schemaMap}
            onChange={onSqlChange}
            onRun={(sel) => void runQuery(sel)}
          />
        </div>
        <div
          data-sql-split-h
          data-dragging={draggingSplit ? "true" : undefined}
          onPointerDown={startVerticalResize}
        />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {queryError ? (
            <div data-sql-error-banner>
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{queryError}</span>
            </div>
          ) : null}
          <SqlResultGrid
            mode="query"
            driver={connection?.driver ?? "postgres"}
            columns={result?.columns ?? []}
            rows={result?.rows ?? []}
            loading={isRunning}
            durationMs={result?.durationMs ?? null}
            command={result?.command ?? null}
            affectedRows={result?.affectedRows ?? null}
            hasMore={result?.hasMore ?? false}
            truncated={result?.truncated ?? false}
            readOnly
          />
        </div>
      </div>
    </div>
  );
}

interface QueryRunState {
  readonly result: SqlQueryResult | null;
  readonly error: string | null;
  readonly runningQueryId: string | null;
}

const SQL_TREE_ROW_HEIGHT = 26;

type SqlSidebarFlatRow =
  | {
      readonly kind: "schema";
      readonly key: string;
      readonly schemaName: string;
      readonly open: boolean;
      readonly count: number;
    }
  | {
      readonly kind: "table";
      readonly key: string;
      readonly schemaName: string;
      readonly table: SqlTableObject;
      readonly open: boolean;
    }
  | {
      readonly kind: "column";
      readonly key: string;
      readonly name: string;
      readonly type: string;
      readonly isPrimaryKey: boolean;
      readonly isForeignKey: boolean;
    }
  | {
      readonly kind: "meta";
      readonly key: string;
      readonly text: string;
    };

function SqlObjectBrowserSidebar({
  sidebarWidth,
  objectFilter,
  onObjectFilterChange,
  effectiveConnectionId,
  schemaLoading,
  onRefreshSchema,
  activeConnection,
  activeDatabase,
  schemaError,
  visibleSchemas,
  expandedSchemas,
  onToggleSchema,
  expandedTables,
  onToggleTable,
  tableDetailsByKey,
  capabilities,
  onNewConnection,
  onOpenTable,
  onOpenStructure,
  onOpenSelectQuery,
}: {
  readonly sidebarWidth: number;
  readonly objectFilter: string;
  readonly onObjectFilterChange: (value: string) => void;
  readonly effectiveConnectionId: string | null;
  readonly schemaLoading: boolean;
  readonly onRefreshSchema: () => void;
  readonly activeConnection: SqlConnectionProfile | null;
  readonly activeDatabase: string | null;
  readonly schemaError: string | null;
  readonly visibleSchemas: readonly {
    readonly name: string;
    readonly tables: readonly SqlTableObject[];
  }[];
  readonly expandedSchemas: Readonly<Record<string, boolean>>;
  readonly onToggleSchema: (schemaName: string, currentlyOpen: boolean) => void;
  readonly expandedTables: Readonly<Record<string, boolean>>;
  readonly onToggleTable: (schemaName: string, table: SqlTableObject) => void;
  readonly tableDetailsByKey: Readonly<Record<string, SqlTableDetail>>;
  readonly capabilities: SqlCapabilities | null;
  readonly onNewConnection: () => void;
  readonly onOpenTable: (schemaName: string, tableName: string) => void;
  readonly onOpenStructure: (schemaName: string, tableName: string) => void;
  readonly onOpenSelectQuery: (schemaName: string, tableName: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const flatRows: SqlSidebarFlatRow[] = [];

  if (activeConnection && !schemaError && !schemaLoading) {
    for (const schema of visibleSchemas) {
      const schemaOpen = expandedSchemas[schema.name] ?? true;
      flatRows.push({
        kind: "schema",
        key: `s:${schema.name}`,
        schemaName: schema.name,
        open: schemaOpen,
        count: schema.tables.length,
      });
      if (!schemaOpen) continue;
      for (const tbl of schema.tables) {
        const tblKey = tableDetailKey(activeConnection.id, activeDatabase, schema.name, tbl.name);
        const tblOpen = Boolean(expandedTables[tblKey]);
        flatRows.push({
          kind: "table",
          key: `t:${tblKey}`,
          schemaName: schema.name,
          table: tbl,
          open: tblOpen,
        });
        const detail = tblOpen ? tableDetailsByKey[tblKey] : undefined;
        if (!detail) continue;
        for (const col of detail.columns) {
          flatRows.push({
            kind: "column",
            key: `c:${tblKey}:${col.name}`,
            name: col.name,
            type: col.type,
            isPrimaryKey: col.isPrimaryKey,
            isForeignKey: col.isForeignKey,
          });
        }
        if (detail.indexes.length > 0) {
          flatRows.push({
            kind: "meta",
            key: `idx:${tblKey}`,
            text: `Indexes: ${detail.indexes.map((i) => i.name).join(", ")}`,
          });
        }
        if (detail.foreignKeys.length > 0) {
          flatRows.push({
            kind: "meta",
            key: `fk:${tblKey}`,
            text: `FKs: ${detail.foreignKeys.map((fk) => `${fk.column}->${fk.referencedTable}.${fk.referencedColumn}`).join(", ")}`,
          });
        }
      }
    }
  }

  // oxlint-disable-next-line react/incompatible-library -- @tanstack/react-virtual useVirtualizer is required for virtualized SQL schema sidebar rows
  const virtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => SQL_TREE_ROW_HEIGHT,
    overscan: 15,
  });

  return (
    <aside data-sql-sidebar style={{ width: sidebarWidth }}>
      <div className="flex items-center gap-1 border-b border-border p-2">
        <div className="relative min-w-0 flex-1">
          <Input
            size="compact"
            placeholder="Filter tables..."
            value={objectFilter}
            onChange={(event) => onObjectFilterChange(event.currentTarget.value)}
          />
        </div>
        <SharedTooltipTrigger
          label="Refresh schema"
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              disabled={!effectiveConnectionId || schemaLoading}
              onClick={onRefreshSchema}
            >
              <RefreshCwIcon />
            </Button>
          }
        />
      </div>
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-1.5">
        {!activeConnection ? (
          <div className="flex flex-col items-center gap-2 p-4 text-center text-xs text-muted-foreground">
            <SearchIcon className="size-4 opacity-50" />
            <span>Add a database connection to browse schemas and tables.</span>
            <Button variant="outline" size="xs" onClick={onNewConnection}>
              <PlusIcon /> New Connection
            </Button>
          </div>
        ) : schemaError ? (
          <div data-sql-error-banner className="rounded-md border border-border">
            <span>{schemaError}</span>
          </div>
        ) : schemaLoading ? (
          <div className="p-3 text-xs text-muted-foreground">Loading schema...</div>
        ) : visibleSchemas.length === 0 ? (
          <div className="p-3 text-xs text-muted-foreground">No tables or views found.</div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              position: "relative",
              width: "100%",
            }}
          >
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const row = flatRows[virtualRow.index];
              if (!row) return null;
              const style = {
                position: "absolute" as const,
                top: 0,
                left: 0,
                width: "100%",
                height: `${SQL_TREE_ROW_HEIGHT}px`,
                transform: `translateY(${virtualRow.start}px)`,
              };
              if (row.kind === "schema") {
                return (
                  <button
                    key={row.key}
                    type="button"
                    data-sql-tree-row
                    style={style}
                    onClick={() => onToggleSchema(row.schemaName, row.open)}
                  >
                    {row.open ? (
                      <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <DatabaseIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate font-semibold">{row.schemaName}</span>
                    <span className="ml-auto text-3xs text-muted-foreground">{row.count}</span>
                  </button>
                );
              }
              if (row.kind === "table") {
                return (
                  <div key={row.key} data-sql-tree-row style={{ ...style, paddingLeft: "18px" }}>
                    <button
                      type="button"
                      className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-muted"
                      aria-label={row.open ? "Collapse table" : "Expand table"}
                      onClick={() => onToggleTable(row.schemaName, row.table)}
                    >
                      {row.open ? (
                        <ChevronDownIcon className="size-3 text-muted-foreground" />
                      ) : (
                        <ChevronRightIcon className="size-3 text-muted-foreground" />
                      )}
                    </button>
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      onClick={() => onOpenTable(row.schemaName, row.table.name)}
                    >
                      {row.table.type === "table" ? (
                        <Table2Icon className="size-3.5 shrink-0 text-primary" />
                      ) : (
                        <ViewIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span className="truncate">{row.table.name}</span>
                    </button>
                    <span data-sql-tree-actions>
                      <SharedTooltipTrigger
                        label="Structure & DDL"
                        render={
                          <button
                            type="button"
                            className="inline-flex size-4 items-center justify-center rounded-sm hover:bg-muted"
                            onClick={() => onOpenStructure(row.schemaName, row.table.name)}
                          >
                            <TablePropertiesIcon className="size-3" />
                          </button>
                        }
                      />
                      <SharedTooltipTrigger
                        label="New SELECT query"
                        render={
                          <button
                            type="button"
                            className="inline-flex size-4 items-center justify-center rounded-sm hover:bg-muted"
                            onClick={() => onOpenSelectQuery(row.schemaName, row.table.name)}
                          >
                            <FileCode2Icon className="size-3" />
                          </button>
                        }
                      />
                    </span>
                  </div>
                );
              }
              if (row.kind === "column") {
                return (
                  <div
                    key={row.key}
                    style={{ ...style, paddingLeft: "36px", paddingRight: "4px" }}
                    className="flex items-center gap-1 overflow-hidden font-mono text-2xs text-muted-foreground"
                  >
                    <Columns3Icon className="size-3 shrink-0 opacity-60" />
                    <span className="truncate text-foreground">{row.name}</span>
                    {row.isPrimaryKey ? (
                      <span className="text-3xs font-semibold text-primary">PK</span>
                    ) : null}
                    {row.isForeignKey ? <Link2Icon className="size-2.5 shrink-0" /> : null}
                    <span className="ml-auto truncate text-3xs">{row.type}</span>
                  </div>
                );
              }
              return (
                <div
                  key={row.key}
                  style={{ ...style, paddingLeft: "36px", paddingRight: "4px" }}
                  className="flex items-center truncate text-3xs text-muted-foreground"
                >
                  <span className="truncate">{row.text}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {capabilities ? (
        <div className="flex items-center justify-between border-t border-border px-2.5 py-1.5 text-3xs text-muted-foreground">
          <span>
            Drivers: PG {capabilities.postgres ? "on" : "off"} · MySQL{" "}
            {capabilities.mysql ? "on" : "off"} · SQLite {capabilities.sqlite ? "on" : "off"}
          </span>
        </div>
      ) : null}
    </aside>
  );
}

export default function HarnessSqlWorkspace({ mode = "page" }: HarnessSqlWorkspaceProps) {
  const navigate = useNavigate();

  const tabs = useSqlWorkspaceStore((s) => s.tabs);
  const activeTabId = useSqlWorkspaceStore((s) => s.activeTabId);
  const activeConnectionId = useSqlWorkspaceStore((s) => s.activeConnectionId);
  const activeDatabaseByConnection = useSqlWorkspaceStore((s) => s.activeDatabaseByConnection);
  const maxRows = useSqlWorkspaceStore((s) => s.maxRows);
  const sidebarOpen = useSqlWorkspaceStore((s) => s.sidebarOpen);
  const sidebarWidth = useSqlWorkspaceStore((s) => s.sidebarWidth);
  const editorHeightRatio = useSqlWorkspaceStore((s) => s.editorHeightRatio);
  const setActiveConnection = useSqlWorkspaceStore((s) => s.setActiveConnection);
  const setActiveDatabase = useSqlWorkspaceStore((s) => s.setActiveDatabase);
  const setMaxRows = useSqlWorkspaceStore((s) => s.setMaxRows);
  const toggleSidebar = useSqlWorkspaceStore((s) => s.toggleSidebar);
  const setSidebarWidth = useSqlWorkspaceStore((s) => s.setSidebarWidth);
  const setEditorHeightRatio = useSqlWorkspaceStore((s) => s.setEditorHeightRatio);
  const openQueryTab = useSqlWorkspaceStore((s) => s.openQueryTab);
  const openTableTab = useSqlWorkspaceStore((s) => s.openTableTab);
  const openStructureTab = useSqlWorkspaceStore((s) => s.openStructureTab);
  const updateQueryTab = useSqlWorkspaceStore((s) => s.updateQueryTab);
  const setActiveTab = useSqlWorkspaceStore((s) => s.setActiveTab);
  const closeTab = useSqlWorkspaceStore((s) => s.closeTab);
  const clearConnectionReferences = useSqlWorkspaceStore((s) => s.clearConnectionReferences);

  const [bridgePhase, setBridgePhase] = useState<BridgePhase>("checking");
  const [tokenPath, setTokenPath] = useState<string | null>(null);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<SqlCapabilities | null>(null);
  const [connections, setConnections] = useState<readonly SqlConnectionProfile[]>([]);
  const [databases, setDatabases] = useState<readonly string[]>([]);
  const [objectsResult, setObjectsResult] = useState<SqlObjectsResult | null>(null);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [schemaReloadTick, setSchemaReloadTick] = useState(0);
  const [loadedSchemaKey, setLoadedSchemaKey] = useState("");
  const [loadedDbConnId, setLoadedDbConnId] = useState("");
  const [objectFilter, setObjectFilter] = useState("");
  const [expandedSchemas, setExpandedSchemas] = useState<Readonly<Record<string, boolean>>>({});
  const [expandedTables, setExpandedTables] = useState<Readonly<Record<string, boolean>>>({});
  const [tableDetailsByKey, setTableDetailsByKey] = useState<
    Readonly<Record<string, SqlTableDetail>>
  >({});
  const [queryStatesByTab, setQueryStatesByTab] = useState<Readonly<Record<string, QueryRunState>>>(
    {},
  );
  const [connectionModal, setConnectionModal] = useState<{
    readonly open: boolean;
    readonly target: SqlConnectionProfile | null;
  }>({ open: false, target: null });
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"history" | "saved" | null>(null);
  const [drawerSearch, setDrawerSearch] = useState("");
  const [historyItems, setHistoryItems] = useState<readonly SqlHistoryItem[]>([]);
  const [savedItems, setSavedItems] = useState<readonly SqlSavedQueryItem[]>([]);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [saveDialogTab, setSaveDialogTab] = useState<SqlQueryTab | null>(null);
  const [saveName, setSaveName] = useState("");
  const [saveFolder, setSaveFolder] = useState("");
  const [draggingSidebar, setDraggingSidebar] = useState(false);
  const [bootstrapTick, setBootstrapTick] = useState(0);

  const activeConnection =
    connections.find((c) => c.id === activeConnectionId) ?? connections[0] ?? null;
  const effectiveConnectionId = activeConnection?.id ?? null;
  const activeDatabase = effectiveConnectionId
    ? (activeDatabaseByConnection[effectiveConnectionId] ?? activeConnection?.database ?? null)
    : null;
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null;
  const schemaRequestKey =
    bridgePhase === "connected" && effectiveConnectionId
      ? `${effectiveConnectionId}::${activeDatabase ?? ""}::${schemaReloadTick}`
      : "";
  const schemaLoading = Boolean(schemaRequestKey) && loadedSchemaKey !== schemaRequestKey;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checks local bridge health, SQL capabilities, and saved connections on mount or retry
  useEffect(() => {
    let cancelled = false;
    const bootstrap = async () => {
      const health = await checkBridgeHealth(bootstrapTick > 0);
      if (cancelled) return;
      if (!health) {
        setBridgePhase("offline");
        setBridgeError(null);
        return;
      }
      if (!health.sqlCapabilities) {
        setBridgePhase("offline");
        setBridgeError(
          "Local bridge is running an older version without SQL support. Restart T3HarnessBridge and click Retry.",
        );
        return;
      }
      try {
        const caps = await fetchSqlCapabilities();
        if (cancelled) return;
        const connRes = await listSqlConnections();
        if (cancelled) return;
        setCapabilities(caps);
        setConnections(connRes.connections);
        setBridgePhase("connected");
        setBridgeError(null);
        const currentId = useSqlWorkspaceStore.getState().activeConnectionId;
        if (!currentId && connRes.connections[0]) {
          setActiveConnection(connRes.connections[0].id);
        }
      } catch (err) {
        if (cancelled) return;
        if (isSqlAuthError(err)) {
          setTokenPath(err.tokenPath ?? null);
          setBridgePhase("auth-required");
          setBridgeError(null);
        } else if (
          err instanceof TypeError ||
          (err instanceof Error && err.message.includes("Failed to fetch"))
        ) {
          const originInfo = typeof window !== "undefined" ? window.location.origin : "unknown";
          setBridgePhase("offline");
          setBridgeError(
            `Bridge /health is reachable, but /api/sql/* failed (${err instanceof Error ? err.message : "network/CORS error"}) from origin "${originInfo}". Check bridge CORS/origin settings or restart T3HarnessBridge.`,
          );
        } else {
          setBridgePhase("offline");
          setBridgeError(err instanceof Error ? err.message : "Failed to initialize SQL bridge.");
        }
      }
    };
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [bootstrapTick, setActiveConnection]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads database list when the active SQL connection changes
  useEffect(() => {
    if (bridgePhase !== "connected" || !effectiveConnectionId) return;
    if (loadedDbConnId === effectiveConnectionId && schemaReloadTick === 0) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await listSqlDatabases(effectiveConnectionId);
        if (cancelled) return;
        setDatabases(res.databases);
        setLoadedDbConnId(effectiveConnectionId);
        const currentDb =
          useSqlWorkspaceStore.getState().activeDatabaseByConnection[effectiveConnectionId];
        if (!currentDb && res.currentDatabase) {
          setActiveDatabase(effectiveConnectionId, res.currentDatabase);
        }
      } catch (err) {
        if (cancelled) return;
        if (isSqlAuthError(err)) {
          setTokenPath(err.tokenPath ?? null);
          setBridgePhase("auth-required");
          return;
        }
        setDatabases([]);
        setLoadedDbConnId(effectiveConnectionId);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [bridgePhase, effectiveConnectionId, loadedDbConnId, schemaReloadTick, setActiveDatabase]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads schema objects for the active connection and database
  useEffect(() => {
    if (!schemaRequestKey || !effectiveConnectionId) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await listSqlObjects(effectiveConnectionId, activeDatabase);
        if (cancelled) return;
        setObjectsResult(res);
        setSchemaError(null);
        setLoadedSchemaKey(schemaRequestKey);
        if (res.schemas.length > 0) {
          setExpandedSchemas((prev) => {
            if (Object.keys(prev).length > 0) return prev;
            const next: Record<string, boolean> = {};
            for (const s of res.schemas) next[s.name] = true;
            return next;
          });
        }
      } catch (err) {
        if (cancelled) return;
        if (isSqlAuthError(err)) {
          setTokenPath(err.tokenPath ?? null);
          setBridgePhase("auth-required");
          return;
        }
        setObjectsResult(null);
        setSchemaError(err instanceof Error ? err.message : "Failed to load schema objects.");
        setLoadedSchemaKey(schemaRequestKey);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeDatabase, effectiveConnectionId, schemaRequestKey]);

  const refreshDrawer = async (tab: "history" | "saved", search: string) => {
    const trimmed = search.trim();
    try {
      if (tab === "history") {
        const res = await listSqlHistory({
          limit: 100,
          ...(trimmed ? { search: trimmed } : {}),
        });
        setHistoryItems(res.items);
      } else {
        const res = await listSqlSavedQueries(trimmed ? { search: trimmed } : {});
        setSavedItems(res.items);
      }
    } catch (err) {
      if (isSqlAuthError(err)) {
        setTokenPath(err.tokenPath ?? null);
        setBridgePhase("auth-required");
      }
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads history or saved queries from the bridge when the drawer is open
  useEffect(() => {
    if (bridgePhase !== "connected" || drawerTab === null) return;
    let cancelled = false;
    const trimmed = drawerSearch.trim();
    const load = async () => {
      try {
        if (drawerTab === "history") {
          const res = await listSqlHistory({
            limit: 100,
            ...(trimmed ? { search: trimmed } : {}),
          });
          if (!cancelled) setHistoryItems(res.items);
        } else {
          const res = await listSqlSavedQueries(trimmed ? { search: trimmed } : {});
          if (!cancelled) setSavedItems(res.items);
        }
      } catch (err) {
        if (!cancelled && isSqlAuthError(err)) {
          setTokenPath(err.tokenPath ?? null);
          setBridgePhase("auth-required");
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [bridgePhase, drawerSearch, drawerTab]);

  const columnsByKey: Record<string, readonly string[]> = {};
  for (const [key, detail] of Object.entries(tableDetailsByKey)) {
    const prefix = `${effectiveConnectionId}::${activeDatabase ?? ""}::`;
    if (key.startsWith(prefix)) {
      columnsByKey[key.slice(prefix.length)] = detail.columns.map((c) => c.name);
    }
  }
  const schemaMap = buildCodeMirrorSqlSchema(objectsResult?.schemas ?? [], columnsByKey);

  const handleToggleTableExpand = async (schemaName: string, table: SqlTableObject) => {
    if (!effectiveConnectionId) return;
    const key = tableDetailKey(effectiveConnectionId, activeDatabase, schemaName, table.name);
    const willExpand = !expandedTables[key];
    setExpandedTables((prev) => ({ ...prev, [key]: willExpand }));
    if (willExpand && !tableDetailsByKey[key]) {
      try {
        const detail = await fetchSqlTableDetail({
          connectionId: effectiveConnectionId,
          schema: schemaName,
          table: table.name,
          ...(activeDatabase ? { database: activeDatabase } : {}),
        });
        setTableDetailsByKey((prev) => ({ ...prev, [key]: detail }));
      } catch (err) {
        toastManager.add({
          type: "error",
          title: err instanceof Error ? err.message : "Failed to inspect table details.",
        });
      }
    }
  };

  const handleConnectionSaved = (saved: SqlConnectionProfile) => {
    setConnections((prev) => {
      const exists = prev.some((c) => c.id === saved.id);
      return exists ? prev.map((c) => (c.id === saved.id ? saved : c)) : [...prev, saved];
    });
    setActiveConnection(saved.id);
    setLoadedDbConnId("");
    setSchemaReloadTick((n) => n + 1);
  };

  const handleConnectionDeleted = (id: string) => {
    setConnections((prev) => prev.filter((c) => c.id !== id));
    clearConnectionReferences(id);
    setObjectsResult(null);
    setDatabases([]);
    setLoadedDbConnId("");
    setSchemaReloadTick((n) => n + 1);
  };

  const handleQueryStateChange = (
    tabId: string,
    patch: {
      readonly result?: SqlQueryResult | null;
      readonly error?: string | null;
      readonly runningQueryId?: string | null;
    },
  ) => {
    setQueryStatesByTab((prev) => {
      const current = prev[tabId] ?? { result: null, error: null, runningQueryId: null };
      return {
        ...prev,
        [tabId]: {
          result: patch.result !== undefined ? patch.result : current.result,
          error: patch.error !== undefined ? patch.error : current.error,
          runningQueryId:
            patch.runningQueryId !== undefined ? patch.runningQueryId : current.runningQueryId,
        },
      };
    });
  };

  const handleOpenSaveDialog = (tab: SqlQueryTab) => {
    setSaveDialogTab(tab);
    setSaveName(tab.title);
    setSaveFolder("");
  };

  const handleSaveQuery = async () => {
    if (!saveDialogTab || !saveName.trim()) return;
    try {
      const res = await saveSqlSavedQuery({
        ...(saveDialogTab.savedQueryId ? { id: saveDialogTab.savedQueryId } : {}),
        name: saveName.trim(),
        folder: saveFolder.trim(),
        connectionId: effectiveConnectionId,
        databaseName: activeDatabase,
        sqlText: saveDialogTab.sql,
      });
      updateQueryTab(saveDialogTab.id, {
        title: res.item.name,
        savedQueryId: res.item.id,
      });
      setSaveDialogTab(null);
      if (drawerTab === "saved") void refreshDrawer("saved", drawerSearch);
      toastManager.add({ type: "success", title: "Query saved" });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: err instanceof Error ? err.message : "Failed to save query.",
      });
    }
  };

  const startSidebarResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    setDraggingSidebar(true);
    const onMove = (moveEvent: PointerEvent) => {
      setSidebarWidth(startWidth + (moveEvent.clientX - startX));
    };
    const onUp = () => {
      setDraggingSidebar(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleBridgeConnected = (caps: SqlCapabilities) => {
    setCapabilities(caps);
    setTokenModalOpen(false);
    setBridgePhase("checking");
    setBootstrapTick((n) => n + 1);
  };

  const filterLower = objectFilter.trim().toLowerCase();
  const visibleSchemas = (objectsResult?.schemas ?? [])
    .map((schema) => ({
      name: schema.name,
      tables: filterLower
        ? schema.tables.filter((t) => t.name.toLowerCase().includes(filterLower))
        : schema.tables,
    }))
    .filter((schema) => !filterLower || schema.tables.length > 0);

  const toolbarContent = (
    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 [-webkit-app-region:no-drag]">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <SharedTooltipTrigger
          label={sidebarOpen ? "Hide object browser" : "Show object browser"}
          render={
            <Button variant="ghost-muted" size="icon-xs" onClick={toggleSidebar}>
              {sidebarOpen ? <PanelLeftCloseIcon /> : <PanelLeftOpenIcon />}
            </Button>
          }
        />
        <DatabaseIcon className="size-4 shrink-0 text-primary" />
        <span className="truncate text-sm font-semibold">SQL Editor</span>
        {bridgePhase === "connected" ? (
          <>
            <div data-sql-toolbar-select>
              <Select
                value={effectiveConnectionId ?? NO_CONN_VALUE}
                onValueChange={(val) => {
                  const nextId = val === NO_CONN_VALUE ? null : String(val ?? "") || null;
                  if (nextId === effectiveConnectionId) return;
                  setActiveConnection(nextId);
                  setObjectsResult(null);
                  setDatabases([]);
                  setTableDetailsByKey({});
                  setExpandedSchemas({});
                  setLoadedDbConnId("");
                  setLoadedSchemaKey("");
                  setSchemaError(null);
                }}
              >
                <SelectTrigger size="compact" aria-label="Database connection">
                  <SelectValue>
                    {activeConnection
                      ? `${shortDriverTag(activeConnection.driver)} · ${activeConnection.name}`
                      : "No connections"}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false} className="min-w-64 max-w-96">
                  {connections.length === 0 ? (
                    <SelectItem value={NO_CONN_VALUE}>No connections</SelectItem>
                  ) : (
                    connections.map((conn) => (
                      <SelectItem key={conn.id} value={conn.id}>
                        <span className="flex items-center gap-1.5">
                          <span data-sql-env-badge={conn.environment}>{conn.environment}</span>
                          <span className="text-3xs font-semibold text-muted-foreground">
                            {shortDriverTag(conn.driver)}
                          </span>
                          <span className="truncate">{conn.name}</span>
                          {conn.readOnly ? <span data-sql-ro-badge>RO</span> : null}
                        </span>
                      </SelectItem>
                    ))
                  )}
                </SelectPopup>
              </Select>
            </div>
            {activeConnection && databases.length > 0 ? (
              <div data-sql-toolbar-db-select>
                <Select
                  value={activeDatabase ?? databases[0] ?? ""}
                  onValueChange={(val) => {
                    if (
                      effectiveConnectionId &&
                      typeof val === "string" &&
                      val !== activeDatabase
                    ) {
                      setActiveDatabase(effectiveConnectionId, val);
                    }
                  }}
                >
                  <SelectTrigger size="compact" aria-label="Database">
                    <SelectValue>{activeDatabase ?? databases[0] ?? "Database"}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false} className="min-w-48 max-w-80">
                    {databases.map((db) => (
                      <SelectItem key={db} value={db}>
                        {db}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
            {activeConnection ? (
              <span data-sql-env-badge={activeConnection.environment}>
                {activeConnection.environment}
              </span>
            ) : null}
            {activeConnection?.readOnly ? <span data-sql-ro-badge>RO</span> : null}
          </>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {bridgePhase === "connected" ? (
          <>
            <SharedTooltipTrigger
              label="New connection"
              render={
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => setConnectionModal({ open: true, target: null })}
                >
                  <PlusIcon /> Connection
                </Button>
              }
            />
            {activeConnection ? (
              <SharedTooltipTrigger
                label="Edit active connection"
                render={
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    onClick={() => setConnectionModal({ open: true, target: activeConnection })}
                  >
                    <PencilIcon />
                  </Button>
                }
              />
            ) : null}
            <SharedTooltipTrigger
              label="Query history"
              render={
                <Button
                  variant={drawerTab === "history" ? "secondary" : "ghost-muted"}
                  size="icon-xs"
                  onClick={() => setDrawerTab((prev) => (prev === "history" ? null : "history"))}
                >
                  <HistoryIcon />
                </Button>
              }
            />
            <SharedTooltipTrigger
              label="Saved queries"
              render={
                <Button
                  variant={drawerTab === "saved" ? "secondary" : "ghost-muted"}
                  size="icon-xs"
                  onClick={() => setDrawerTab((prev) => (prev === "saved" ? null : "saved"))}
                >
                  <BookmarkIcon />
                </Button>
              }
            />
          </>
        ) : null}
        <SharedTooltipTrigger
          label="Bridge token settings"
          render={
            <Button variant="ghost-muted" size="icon-xs" onClick={() => setTokenModalOpen(true)}>
              <KeyRoundIcon />
            </Button>
          }
        />
        {mode === "panel" ? (
          <SharedTooltipTrigger
            label="Open full SQL Editor page"
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                onClick={() => void navigate({ to: "/sql" })}
              >
                <ExternalLinkIcon />
              </Button>
            }
          />
        ) : null}
      </div>
    </div>
  );

  return (
    <div data-sql-root lang="en">
      {mode === "page" ? (
        <WorkspacePageHeader electron={isElectron} className="border-b border-border">
          {toolbarContent}
        </WorkspacePageHeader>
      ) : (
        <div className="flex min-h-10 shrink-0 items-center border-b border-border bg-card px-2 py-1.5">
          {toolbarContent}
        </div>
      )}

      {bridgePhase === "checking" ? (
        <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
          Connecting to local SQL bridge...
        </div>
      ) : bridgePhase === "offline" || bridgePhase === "auth-required" ? (
        <SqlBridgeAuthCard
          status={bridgePhase}
          tokenPath={tokenPath}
          errorMessage={bridgeError}
          onConnected={handleBridgeConnected}
          onRetry={() => {
            setBridgePhase("checking");
            setBootstrapTick((n) => n + 1);
          }}
        />
      ) : (
        <div data-sql-body>
          {sidebarOpen ? (
            <>
              <SqlObjectBrowserSidebar
                sidebarWidth={sidebarWidth}
                objectFilter={objectFilter}
                onObjectFilterChange={setObjectFilter}
                effectiveConnectionId={effectiveConnectionId}
                schemaLoading={schemaLoading}
                onRefreshSchema={() => {
                  setTableDetailsByKey({});
                  setSchemaReloadTick((n) => n + 1);
                }}
                activeConnection={activeConnection}
                activeDatabase={activeDatabase}
                schemaError={schemaError}
                visibleSchemas={visibleSchemas}
                expandedSchemas={expandedSchemas}
                onToggleSchema={(schemaName, currentlyOpen) =>
                  setExpandedSchemas((prev) => ({
                    ...prev,
                    [schemaName]: !currentlyOpen,
                  }))
                }
                expandedTables={expandedTables}
                onToggleTable={(schemaName, tbl) => void handleToggleTableExpand(schemaName, tbl)}
                tableDetailsByKey={tableDetailsByKey}
                capabilities={capabilities}
                onNewConnection={() => setConnectionModal({ open: true, target: null })}
                onOpenTable={(schemaName, tableName) => {
                  if (!activeConnection) return;
                  openTableTab({
                    connectionId: activeConnection.id,
                    database: activeDatabase,
                    schema: schemaName,
                    table: tableName,
                  });
                }}
                onOpenStructure={(schemaName, tableName) => {
                  if (!activeConnection) return;
                  openStructureTab({
                    connectionId: activeConnection.id,
                    database: activeDatabase,
                    schema: schemaName,
                    table: tableName,
                  });
                }}
                onOpenSelectQuery={(schemaName, tableName) => {
                  if (!activeConnection) return;
                  openQueryTab({
                    title: tableName,
                    connectionId: activeConnection.id,
                    database: activeDatabase,
                    sql: buildSelectPreviewSql(activeConnection.driver, schemaName, tableName),
                  });
                }}
              />
              <div
                data-sql-split-v
                data-dragging={draggingSidebar ? "true" : undefined}
                onPointerDown={startSidebarResize}
              />
            </>
          ) : null}

          <main data-sql-main>
            <div data-sql-tab-strip>
              {tabs.map((tab) => {
                const isActive = activeTab?.id === tab.id;
                return (
                  <div
                    key={tab.id}
                    data-sql-tab
                    data-active={isActive ? "true" : undefined}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    {tab.kind === "query" ? (
                      <FileCode2Icon className="size-3.5 shrink-0" />
                    ) : tab.kind === "table" ? (
                      <Table2Icon className="size-3.5 shrink-0" />
                    ) : (
                      <TablePropertiesIcon className="size-3.5 shrink-0" />
                    )}
                    <span className="truncate">{tab.title}</span>
                    <button
                      type="button"
                      className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-muted"
                      aria-label={`Close ${tab.title}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        closeTab(tab.id);
                      }}
                    >
                      <XIcon className="size-3" />
                    </button>
                  </div>
                );
              })}
              <SharedTooltipTrigger
                label="New query tab"
                render={
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    onClick={() =>
                      openQueryTab({
                        connectionId: effectiveConnectionId,
                        database: activeDatabase,
                      })
                    }
                  >
                    <PlusIcon />
                  </Button>
                }
              />
            </div>

            {activeTab?.kind === "query" ? (
              <QueryTabPane
                key={activeTab.id}
                tab={activeTab}
                connection={activeConnection}
                activeDatabase={activeDatabase}
                maxRows={maxRows}
                schemaMap={schemaMap}
                editorHeightRatio={editorHeightRatio}
                onEditorHeightRatioChange={setEditorHeightRatio}
                onMaxRowsChange={setMaxRows}
                onSqlChange={(sql) => updateQueryTab(activeTab.id, { sql })}
                onOpenSaveDialog={handleOpenSaveDialog}
                onHistoryUpdated={() => {
                  if (drawerTab === "history") void refreshDrawer("history", drawerSearch);
                }}
                result={queryStatesByTab[activeTab.id]?.result ?? null}
                queryError={queryStatesByTab[activeTab.id]?.error ?? null}
                runningQueryId={queryStatesByTab[activeTab.id]?.runningQueryId ?? null}
                onQueryStateChange={handleQueryStateChange}
              />
            ) : activeTab?.kind === "table" ? (
              <TableTabPane
                key={activeTab.id}
                tab={activeTab}
                connection={connections.find((c) => c.id === activeTab.connectionId) ?? null}
              />
            ) : activeTab?.kind === "structure" ? (
              <StructureTabPane
                key={activeTab.id}
                tab={activeTab}
                connection={connections.find((c) => c.id === activeTab.connectionId) ?? null}
                cachedDetail={
                  tableDetailsByKey[
                    tableDetailKey(
                      activeTab.connectionId,
                      activeTab.database,
                      activeTab.schema,
                      activeTab.table,
                    )
                  ]
                }
                onDetailLoaded={(key, detail) =>
                  setTableDetailsByKey((prev) => ({ ...prev, [key]: detail }))
                }
                onOpenSelectQuery={(sql) =>
                  openQueryTab({
                    title: `${activeTab.table} query`,
                    connectionId: activeTab.connectionId,
                    database: activeTab.database,
                    sql,
                  })
                }
              />
            ) : null}
          </main>

          {drawerTab ? (
            <aside data-sql-drawer>
              <div className="flex items-center justify-between gap-2 border-b border-border px-2.5 py-2">
                <div className="flex items-center gap-1">
                  <Button
                    variant={drawerTab === "history" ? "secondary" : "ghost-muted"}
                    size="xs"
                    onClick={() => setDrawerTab("history")}
                  >
                    <HistoryIcon /> History
                  </Button>
                  <Button
                    variant={drawerTab === "saved" ? "secondary" : "ghost-muted"}
                    size="xs"
                    onClick={() => setDrawerTab("saved")}
                  >
                    <BookmarkIcon /> Saved
                  </Button>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    onClick={() => void refreshDrawer(drawerTab, drawerSearch)}
                  >
                    <RefreshCwIcon />
                  </Button>
                  <Button variant="ghost-muted" size="icon-xs" onClick={() => setDrawerTab(null)}>
                    <XIcon />
                  </Button>
                </div>
              </div>
              <div className="flex items-center gap-1.5 border-b border-border p-2">
                <div className="min-w-0 flex-1">
                  <Input
                    size="compact"
                    placeholder={drawerTab === "history" ? "Search history..." : "Search saved..."}
                    value={drawerSearch}
                    onChange={(event) => setDrawerSearch(event.currentTarget.value)}
                  />
                </div>
                {drawerTab === "history" && historyItems.length > 0 ? (
                  <Button
                    variant={confirmClearHistory ? "destructive" : "outline"}
                    size="xs"
                    onClick={() => {
                      if (!confirmClearHistory) {
                        setConfirmClearHistory(true);
                        return;
                      }
                      void deleteSqlHistory({ clearAll: true }).then(() => {
                        setConfirmClearHistory(false);
                        setHistoryItems([]);
                      });
                    }}
                  >
                    {confirmClearHistory ? "Confirm" : "Clear"}
                  </Button>
                ) : null}
              </div>
              <div className="flex-1 overflow-y-auto p-2">
                {drawerTab === "history" ? (
                  historyItems.length === 0 ? (
                    <p className="p-2 text-xs text-muted-foreground">No history entries yet.</p>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {historyItems.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-col gap-1 rounded-md border border-border bg-background p-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-1 text-3xs text-muted-foreground">
                            <span>
                              {item.status.toUpperCase()} · {formatDurationMs(item.durationMs)} ·{" "}
                              {item.rowCount} rows
                            </span>
                            <div className="flex items-center gap-0.5">
                              <SharedTooltipTrigger
                                label="Open in query tab"
                                render={
                                  <Button
                                    variant="ghost-muted"
                                    size="icon-xs"
                                    onClick={() =>
                                      openQueryTab({
                                        sql: item.sqlText,
                                        connectionId: item.connectionId,
                                        database: item.databaseName,
                                      })
                                    }
                                  >
                                    <FileCode2Icon />
                                  </Button>
                                }
                              />
                              <SharedTooltipTrigger
                                label="Delete entry"
                                render={
                                  <Button
                                    variant="ghost-muted"
                                    size="icon-xs"
                                    onClick={() =>
                                      void deleteSqlHistory({ id: item.id }).then(() =>
                                        setHistoryItems((prev) =>
                                          prev.filter((entry) => entry.id !== item.id),
                                        ),
                                      )
                                    }
                                  >
                                    <Trash2Icon />
                                  </Button>
                                }
                              />
                            </div>
                          </div>
                          <pre className="line-clamp-3 whitespace-pre-wrap break-all font-mono text-2xs">
                            {item.sqlText}
                          </pre>
                        </div>
                      ))}
                    </div>
                  )
                ) : savedItems.length === 0 ? (
                  <p className="p-2 text-xs text-muted-foreground">No saved queries yet.</p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {savedItems.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col gap-1 rounded-md border border-border bg-background p-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div className="min-w-0">
                            <div className="truncate font-semibold">{item.name}</div>
                            {item.folder ? (
                              <div className="truncate text-3xs text-muted-foreground">
                                {item.folder}
                              </div>
                            ) : null}
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <Button
                              variant="ghost-muted"
                              size="icon-xs"
                              onClick={() =>
                                openQueryTab({
                                  title: item.name,
                                  sql: item.sqlText,
                                  connectionId: item.connectionId ?? effectiveConnectionId,
                                  database: item.databaseName ?? activeDatabase,
                                  savedQueryId: item.id,
                                })
                              }
                            >
                              <FileCode2Icon />
                            </Button>
                            <Button
                              variant="ghost-muted"
                              size="icon-xs"
                              onClick={() =>
                                void deleteSqlSavedQuery(item.id).then(() =>
                                  setSavedItems((prev) =>
                                    prev.filter((entry) => entry.id !== item.id),
                                  ),
                                )
                              }
                            >
                              <Trash2Icon />
                            </Button>
                          </div>
                        </div>
                        <pre className="line-clamp-3 whitespace-pre-wrap break-all font-mono text-2xs text-muted-foreground">
                          {item.sqlText}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          ) : null}
        </div>
      )}

      <SqlConnectionModal
        open={connectionModal.open}
        connection={connectionModal.target}
        onClose={() => setConnectionModal({ open: false, target: null })}
        onSaved={handleConnectionSaved}
        onDeleted={handleConnectionDeleted}
      />

      <Dialog open={tokenModalOpen} onOpenChange={setTokenModalOpen}>
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>SQL Bridge Connection</DialogTitle>
            <DialogDescription>
              Manage the token used to authenticate requests to the local bridge.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <SqlBridgeAuthCard
              compact
              status={
                bridgePhase === "connected"
                  ? "connected"
                  : bridgePhase === "offline"
                    ? "offline"
                    : "auth-required"
              }
              tokenPath={tokenPath}
              errorMessage={bridgeError}
              onConnected={handleBridgeConnected}
              onRetry={() => {
                setTokenModalOpen(false);
                setBridgePhase("checking");
                setBootstrapTick((n) => n + 1);
              }}
            />
          </DialogPanel>
        </DialogPopup>
      </Dialog>

      <Dialog
        open={saveDialogTab !== null}
        onOpenChange={(open) => {
          if (!open) setSaveDialogTab(null);
        }}
      >
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save Query</DialogTitle>
            <DialogDescription>Save this SQL query to the local bridge database.</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sql-save-name">Name</Label>
                <Input
                  id="sql-save-name"
                  value={saveName}
                  onChange={(event) => setSaveName(event.currentTarget.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sql-save-folder">Folder (optional)</Label>
                <Input
                  id="sql-save-folder"
                  placeholder="e.g. Reports"
                  value={saveFolder}
                  onChange={(event) => setSaveFolder(event.currentTarget.value)}
                />
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setSaveDialogTab(null)}>
              Cancel
            </Button>
            <Button variant="default" size="sm" onClick={() => void handleSaveQuery()}>
              Save
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
