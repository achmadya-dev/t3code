/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { randomUUID } from "~/lib/utils";
import type { SqlQueryTab, SqlStructureTab, SqlTableTab, SqlWorkspaceTab } from "./types";

const SQL_WORKSPACE_STORAGE_KEY = "t3code:harness-sql-workspace";
const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 480;
const MIN_EDITOR_RATIO = 0.18;
const MAX_EDITOR_RATIO = 0.82;

function createInitialQueryTab(
  partial?: Partial<
    Pick<SqlQueryTab, "title" | "sql" | "connectionId" | "database" | "savedQueryId">
  >,
): SqlQueryTab {
  return {
    id: `query:${randomUUID()}`,
    kind: "query",
    title: partial?.title ?? "Query 1",
    sql: partial?.sql ?? "",
    connectionId: partial?.connectionId ?? null,
    database: partial?.database ?? null,
    ...(partial?.savedQueryId !== undefined ? { savedQueryId: partial.savedQueryId } : {}),
  };
}

function clampSidebarWidth(width: number): number {
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)));
}

function clampEditorRatio(ratio: number): number {
  return Math.min(MAX_EDITOR_RATIO, Math.max(MIN_EDITOR_RATIO, ratio));
}

function nextQueryTitle(tabs: readonly SqlWorkspaceTab[]): string {
  let maxNum = 0;
  for (const tab of tabs) {
    if (tab.kind !== "query") continue;
    const match = /^Query (\d+)$/.exec(tab.title);
    if (match) {
      maxNum = Math.max(maxNum, Number(match[1]));
    }
  }
  return `Query ${maxNum + 1}`;
}

export interface SqlWorkspaceStoreState {
  readonly tabs: readonly SqlWorkspaceTab[];
  readonly activeTabId: string | null;
  readonly activeConnectionId: string | null;
  readonly activeDatabaseByConnection: Readonly<Record<string, string>>;
  readonly maxRows: number;
  readonly sidebarOpen: boolean;
  readonly sidebarWidth: number;
  readonly editorHeightRatio: number;

  setActiveConnection: (connectionId: string | null) => void;
  setActiveDatabase: (connectionId: string, database: string | null) => void;
  setMaxRows: (maxRows: number) => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  setEditorHeightRatio: (ratio: number) => void;

  openQueryTab: (input?: {
    readonly title?: string;
    readonly sql?: string;
    readonly connectionId?: string | null;
    readonly database?: string | null;
    readonly savedQueryId?: string | null;
  }) => SqlQueryTab;
  openTableTab: (input: {
    readonly connectionId: string;
    readonly database: string | null;
    readonly schema: string;
    readonly table: string;
  }) => SqlTableTab;
  openStructureTab: (input: {
    readonly connectionId: string;
    readonly database: string | null;
    readonly schema: string;
    readonly table: string;
  }) => SqlStructureTab;
  updateQueryTab: (
    tabId: string,
    patch: Partial<
      Pick<SqlQueryTab, "title" | "sql" | "connectionId" | "database" | "savedQueryId">
    >,
  ) => void;
  setActiveTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
  closeOtherTabs: (tabId: string) => void;
  clearConnectionReferences: (connectionId: string) => void;
}

const initialTab = createInitialQueryTab({ title: "Query 1" });

export const useSqlWorkspaceStore = create<SqlWorkspaceStoreState>()(
  persist(
    (set, get) => ({
      tabs: [initialTab],
      activeTabId: initialTab.id,
      activeConnectionId: null,
      activeDatabaseByConnection: {},
      maxRows: 500,
      sidebarOpen: true,
      sidebarWidth: 260,
      editorHeightRatio: 0.42,

      setActiveConnection: (connectionId) => set({ activeConnectionId: connectionId }),
      setActiveDatabase: (connectionId, database) =>
        set((state) => {
          const next = { ...state.activeDatabaseByConnection };
          if (database) next[connectionId] = database;
          else delete next[connectionId];
          return { activeDatabaseByConnection: next };
        }),
      setMaxRows: (maxRows) =>
        set({
          maxRows: Number.isFinite(maxRows)
            ? Math.min(5000, Math.max(10, Math.trunc(maxRows)))
            : 500,
        }),
      setSidebarOpen: (open) => set({ sidebarOpen: open }),
      toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
      setSidebarWidth: (width) => set({ sidebarWidth: clampSidebarWidth(width) }),
      setEditorHeightRatio: (ratio) => set({ editorHeightRatio: clampEditorRatio(ratio) }),

      openQueryTab: (input) => {
        const state = get();
        const connectionId =
          input?.connectionId !== undefined ? input.connectionId : state.activeConnectionId;
        const database =
          input?.database !== undefined
            ? input.database
            : connectionId
              ? (state.activeDatabaseByConnection[connectionId] ?? null)
              : null;
        const tab = createInitialQueryTab({
          title: input?.title ?? nextQueryTitle(state.tabs),
          sql: input?.sql ?? "",
          connectionId,
          database,
          ...(input?.savedQueryId !== undefined ? { savedQueryId: input.savedQueryId } : {}),
        });
        set((current) => ({
          tabs: [...current.tabs, tab],
          activeTabId: tab.id,
        }));
        return tab;
      },

      openTableTab: (input) => {
        const tabId = `table:${input.connectionId}:${input.database ?? ""}:${input.schema}:${input.table}`;
        const existing = get().tabs.find((t): t is SqlTableTab => t.id === tabId);
        if (existing) {
          set({ activeTabId: existing.id });
          return existing;
        }
        const tab: SqlTableTab = {
          id: tabId,
          kind: "table",
          title: input.table,
          connectionId: input.connectionId,
          database: input.database,
          schema: input.schema,
          table: input.table,
        };
        set((state) => ({
          tabs: [...state.tabs, tab],
          activeTabId: tab.id,
        }));
        return tab;
      },

      openStructureTab: (input) => {
        const tabId = `structure:${input.connectionId}:${input.database ?? ""}:${input.schema}:${input.table}`;
        const existing = get().tabs.find((t): t is SqlStructureTab => t.id === tabId);
        if (existing) {
          set({ activeTabId: existing.id });
          return existing;
        }
        const tab: SqlStructureTab = {
          id: tabId,
          kind: "structure",
          title: `${input.table} (DDL)`,
          connectionId: input.connectionId,
          database: input.database,
          schema: input.schema,
          table: input.table,
        };
        set((state) => ({
          tabs: [...state.tabs, tab],
          activeTabId: tab.id,
        }));
        return tab;
      },

      updateQueryTab: (tabId, patch) =>
        set((state) => ({
          tabs: state.tabs.map((tab) => {
            if (tab.id !== tabId || tab.kind !== "query") return tab;
            return {
              ...tab,
              ...(patch.title !== undefined ? { title: patch.title } : {}),
              ...(patch.sql !== undefined ? { sql: patch.sql } : {}),
              ...(patch.connectionId !== undefined ? { connectionId: patch.connectionId } : {}),
              ...(patch.database !== undefined ? { database: patch.database } : {}),
              ...(patch.savedQueryId !== undefined ? { savedQueryId: patch.savedQueryId } : {}),
            };
          }),
        })),

      setActiveTab: (tabId) => set({ activeTabId: tabId }),

      closeTab: (tabId) =>
        set((state) => {
          const idx = state.tabs.findIndex((t) => t.id === tabId);
          if (idx < 0) return state;
          const remaining = state.tabs.filter((t) => t.id !== tabId);
          if (remaining.length === 0) {
            const fallback = createInitialQueryTab({
              title: "Query 1",
              connectionId: state.activeConnectionId,
              database: state.activeConnectionId
                ? (state.activeDatabaseByConnection[state.activeConnectionId] ?? null)
                : null,
            });
            return { tabs: [fallback], activeTabId: fallback.id };
          }
          const activeTabId =
            state.activeTabId === tabId
              ? (remaining[Math.min(idx, remaining.length - 1)]?.id ?? remaining[0]!.id)
              : state.activeTabId;
          return { tabs: remaining, activeTabId };
        }),

      closeOtherTabs: (tabId) =>
        set((state) => {
          const kept = state.tabs.find((t) => t.id === tabId);
          if (!kept) return state;
          return { tabs: [kept], activeTabId: kept.id };
        }),

      clearConnectionReferences: (connectionId) =>
        set((state) => {
          const nextDbs = { ...state.activeDatabaseByConnection };
          delete nextDbs[connectionId];
          const nextTabs = state.tabs
            .filter((t) => t.kind === "query" || t.connectionId !== connectionId)
            .map((t) =>
              t.kind === "query" && t.connectionId === connectionId
                ? { ...t, connectionId: null, database: null }
                : t,
            );
          const ensuredTabs =
            nextTabs.length > 0 ? nextTabs : [createInitialQueryTab({ title: "Query 1" })];
          const nextActiveTabId = ensuredTabs.some((t) => t.id === state.activeTabId)
            ? state.activeTabId
            : ensuredTabs[0]!.id;
          return {
            activeConnectionId:
              state.activeConnectionId === connectionId ? null : state.activeConnectionId,
            activeDatabaseByConnection: nextDbs,
            tabs: ensuredTabs,
            activeTabId: nextActiveTabId,
          };
        }),
    }),
    {
      name: SQL_WORKSPACE_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      version: 1,
      partialize: (state) => ({
        tabs: state.tabs,
        activeTabId: state.activeTabId,
        activeConnectionId: state.activeConnectionId,
        activeDatabaseByConnection: state.activeDatabaseByConnection,
        maxRows: state.maxRows,
        sidebarOpen: state.sidebarOpen,
        sidebarWidth: state.sidebarWidth,
        editorHeightRatio: state.editorHeightRatio,
      }),
    },
  ),
);
