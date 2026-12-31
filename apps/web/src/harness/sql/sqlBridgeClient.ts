import * as Schema from "effect/Schema";

import { getBridgeBaseUrl } from "../localBridgeClient";
import type {
  SqlApplyChangesCommitResult,
  SqlApplyChangesDryRunResult,
  SqlApplyChangesInput,
  SqlCapabilities,
  SqlConnectionDeleteResult,
  SqlConnectionSaveInput,
  SqlConnectionSaveResult,
  SqlConnectionsListResult,
  SqlConnectionTestInput,
  SqlConnectionTestResult,
  SqlDatabasesResult,
  SqlDeleteCountResult,
  SqlHistoryListResult,
  SqlObjectsResult,
  SqlQueryCancelResult,
  SqlQueryResult,
  SqlSavedQueryListResult,
  SqlSavedQuerySaveInput,
  SqlSavedQuerySaveResult,
  SqlTableDetail,
  SqlTableRowsInput,
  SqlTableRowsResult,
} from "./types";

const SQL_BRIDGE_TOKEN_STORAGE_KEY = "t3code:harness-sql-bridge-token";

export class SqlAuthError extends Schema.TaggedError<SqlAuthError>()("SqlAuthError", {
  message: Schema.String,
  tokenPath: Schema.optionalKey(Schema.String),
}) {}

export class SqlBridgeError extends Schema.TaggedError<SqlBridgeError>()("SqlBridgeError", {
  message: Schema.String,
  status: Schema.optionalKey(Schema.Number),
  code: Schema.optionalKey(Schema.String),
}) {}

export const isSqlAuthError = Schema.is(SqlAuthError);
export const isSqlBridgeError = Schema.is(SqlBridgeError);

export function getSqlBridgeToken(): string {
  try {
    return localStorage.getItem(SQL_BRIDGE_TOKEN_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setSqlBridgeToken(token: string): void {
  try {
    const trimmed = token.trim();
    if (!trimmed) {
      localStorage.removeItem(SQL_BRIDGE_TOKEN_STORAGE_KEY);
      return;
    }
    localStorage.setItem(SQL_BRIDGE_TOKEN_STORAGE_KEY, trimmed);
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

export function clearSqlBridgeToken(): void {
  try {
    localStorage.removeItem(SQL_BRIDGE_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

interface PostSqlOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly tokenOverride?: string;
}

interface BridgeErrorEnvelope {
  readonly ok?: boolean;
  readonly error?: string;
  readonly code?: string;
  readonly tokenPath?: string;
}

async function postSql<T>(
  route: string,
  body: Record<string, unknown>,
  options: PostSqlOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 25_000;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(
      new Error(`SQL bridge request timed out after ${Math.round(timeoutMs / 1000)}s (${route})`),
    );
  }, timeoutMs);

  const externalSignal = options.signal;
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new DOMException("Aborted", "AbortError");
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const token =
    options.tokenOverride !== undefined ? options.tokenOverride.trim() : getSqlBridgeToken().trim();

  try {
    const res = await fetch(`${getBridgeBaseUrl()}${route}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-T3-Harness": "1",
        ...(token ? { "X-T3-Harness-Token": token } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as T & BridgeErrorEnvelope;
    if (res.status === 401 || data?.code === "SQL_AUTH_REQUIRED") {
      throw new SqlAuthError({
        message: data?.error || "A valid SQL bridge token is required.",
        ...(typeof data?.tokenPath === "string" ? { tokenPath: data.tokenPath } : {}),
      });
    }
    if (!res.ok || data?.ok === false) {
      throw new SqlBridgeError({
        message: data?.error || `SQL bridge request failed (${res.status})`,
        status: res.status,
        ...(typeof data?.code === "string" ? { code: data.code } : {}),
      });
    }
    return data;
  } catch (err) {
    if (isSqlAuthError(err) || isSqlBridgeError(err)) throw err;
    if (timedOut) {
      throw new SqlBridgeError({
        message: `SQL bridge timed out after ${Math.round(timeoutMs / 1000)}s (${route}).`,
        code: "TIMEOUT",
      });
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
  }
}

export function fetchSqlCapabilities(options?: {
  readonly tokenOverride?: string;
}): Promise<SqlCapabilities> {
  return postSql<SqlCapabilities>(
    "/api/sql/capabilities",
    {},
    {
      timeoutMs: 8_000,
      ...(options?.tokenOverride !== undefined ? { tokenOverride: options.tokenOverride } : {}),
    },
  );
}

export function listSqlConnections(): Promise<SqlConnectionsListResult> {
  return postSql<SqlConnectionsListResult>("/api/sql/connections/list", {});
}

export function saveSqlConnection(input: SqlConnectionSaveInput): Promise<SqlConnectionSaveResult> {
  return postSql<SqlConnectionSaveResult>("/api/sql/connections/save", { ...input });
}

export function deleteSqlConnection(id: string): Promise<SqlConnectionDeleteResult> {
  return postSql<SqlConnectionDeleteResult>("/api/sql/connections/delete", { id });
}

export function testSqlConnection(input: SqlConnectionTestInput): Promise<SqlConnectionTestResult> {
  return postSql<SqlConnectionTestResult>(
    "/api/sql/connections/test",
    { ...input },
    { timeoutMs: 25_000 },
  );
}

export function listSqlDatabases(connectionId: string): Promise<SqlDatabasesResult> {
  return postSql<SqlDatabasesResult>("/api/sql/schema/databases", { connectionId });
}

export function listSqlObjects(
  connectionId: string,
  database?: string | null,
): Promise<SqlObjectsResult> {
  return postSql<SqlObjectsResult>("/api/sql/schema/objects", {
    connectionId,
    ...(database ? { database } : {}),
  });
}

export function fetchSqlTableDetail(input: {
  readonly connectionId: string;
  readonly database?: string | null;
  readonly schema?: string | null;
  readonly table: string;
}): Promise<SqlTableDetail> {
  return postSql<SqlTableDetail>("/api/sql/schema/table-detail", {
    connectionId: input.connectionId,
    table: input.table,
    ...(input.database ? { database: input.database } : {}),
    ...(input.schema ? { schema: input.schema } : {}),
  });
}

export function fetchSqlTableRows(
  input: SqlTableRowsInput,
  signal?: AbortSignal,
): Promise<SqlTableRowsResult> {
  return postSql<SqlTableRowsResult>(
    "/api/sql/table/rows",
    { ...input },
    { timeoutMs: 45_000, ...(signal ? { signal } : {}) },
  );
}

export function applySqlTableChanges(
  input: SqlApplyChangesInput & { readonly dryRun: true },
): Promise<SqlApplyChangesDryRunResult>;
export function applySqlTableChanges(
  input: SqlApplyChangesInput & { readonly dryRun?: false },
): Promise<SqlApplyChangesCommitResult>;
export function applySqlTableChanges(
  input: SqlApplyChangesInput,
): Promise<SqlApplyChangesDryRunResult | SqlApplyChangesCommitResult> {
  return postSql<SqlApplyChangesDryRunResult | SqlApplyChangesCommitResult>(
    "/api/sql/table/apply-changes",
    { ...input },
    { timeoutMs: 60_000 },
  );
}

export function executeSqlQuery(
  input: {
    readonly connectionId: string;
    readonly database?: string | null;
    readonly sql: string;
    readonly queryId?: string;
    readonly maxRows?: number;
    readonly timeoutMs?: number;
  },
  signal?: AbortSignal,
): Promise<SqlQueryResult> {
  const clientTimeout = Math.max((input.timeoutMs ?? 30_000) + 15_000, 60_000);
  return postSql<SqlQueryResult>(
    "/api/sql/query/execute",
    {
      connectionId: input.connectionId,
      sql: input.sql,
      ...(input.database ? { database: input.database } : {}),
      ...(input.queryId !== undefined ? { queryId: input.queryId } : {}),
      ...(input.maxRows !== undefined ? { maxRows: input.maxRows } : {}),
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    },
    { timeoutMs: clientTimeout, ...(signal ? { signal } : {}) },
  );
}

export function cancelSqlQuery(queryId: string): Promise<SqlQueryCancelResult> {
  return postSql<SqlQueryCancelResult>("/api/sql/query/cancel", { queryId }, { timeoutMs: 10_000 });
}

export function listSqlHistory(input: {
  readonly connectionId?: string | null;
  readonly search?: string;
  readonly status?: string;
  readonly limit?: number;
  readonly offset?: number;
}): Promise<SqlHistoryListResult> {
  return postSql<SqlHistoryListResult>("/api/sql/history/list", {
    ...(input.connectionId ? { connectionId: input.connectionId } : {}),
    ...(input.search ? { search: input.search } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
    ...(input.offset !== undefined ? { offset: input.offset } : {}),
  });
}

export function deleteSqlHistory(input: {
  readonly id?: string;
  readonly ids?: readonly string[];
  readonly connectionId?: string;
  readonly clearAll?: boolean;
}): Promise<SqlDeleteCountResult> {
  return postSql<SqlDeleteCountResult>("/api/sql/history/delete", { ...input });
}

export function listSqlSavedQueries(input: {
  readonly connectionId?: string | null;
  readonly folder?: string;
  readonly search?: string;
}): Promise<SqlSavedQueryListResult> {
  return postSql<SqlSavedQueryListResult>("/api/sql/saved/list", {
    ...(input.connectionId ? { connectionId: input.connectionId } : {}),
    ...(input.folder ? { folder: input.folder } : {}),
    ...(input.search ? { search: input.search } : {}),
  });
}

export function saveSqlSavedQuery(input: SqlSavedQuerySaveInput): Promise<SqlSavedQuerySaveResult> {
  return postSql<SqlSavedQuerySaveResult>("/api/sql/saved/save", { ...input });
}

export function deleteSqlSavedQuery(id: string): Promise<SqlDeleteCountResult> {
  return postSql<SqlDeleteCountResult>("/api/sql/saved/delete", { id });
}
