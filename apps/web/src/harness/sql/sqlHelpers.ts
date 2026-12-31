import { format as formatSql } from "sql-formatter";

import type { SqlDriver, SqlResultColumn, SqlSchemaGroup } from "./types";

const MAX_INLINE_CELL_LENGTH = 120;

export type CellDisplayKind = "null" | "boolean" | "number" | "blob" | "json" | "text";

export interface FormattedCellDisplay {
  readonly kind: CellDisplayKind;
  readonly text: string;
  readonly fullText: string;
  readonly isLong: boolean;
}

export function quoteSqlIdentifier(driver: SqlDriver, ident: string): string {
  if (driver === "mysql") {
    return `\`${ident.replaceAll("`", "``")}\``;
  }
  return `"${ident.replaceAll('"', '""')}"`;
}

export function qualifySqlTable(
  driver: SqlDriver,
  schema: string | null | undefined,
  table: string,
): string {
  const quotedTable = quoteSqlIdentifier(driver, table);
  if (driver === "sqlite" || !schema || !schema.trim()) {
    return quotedTable;
  }
  return `${quoteSqlIdentifier(driver, schema.trim())}.${quotedTable}`;
}

export function formatSqlLiteral(driver: SqlDriver, value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "boolean") {
    if (driver === "sqlite") return value ? "1" : "0";
    return value ? "TRUE" : "FALSE";
  }
  if (value instanceof Date) {
    return `'${value.toISOString().replaceAll("'", "''")}'`;
  }
  const str = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (driver === "mysql") {
    return `'${str.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;
  }
  return `'${str.replaceAll("'", "''")}'`;
}

function escapeCsvField(raw: string): string {
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replaceAll('"', '""')}"`;
  }
  return raw;
}

function cellToRawString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function exportRowsToCsv(
  columns: readonly SqlResultColumn[],
  rows: readonly (readonly unknown[])[],
): string {
  const headerLine = columns.map((col) => escapeCsvField(col.name)).join(",");
  const dataLines = rows.map((row) =>
    columns.map((_, index) => escapeCsvField(cellToRawString(row[index]))).join(","),
  );
  return [headerLine, ...dataLines].join("\r\n");
}

function uniqueColumnKeys(columns: readonly SqlResultColumn[]): string[] {
  const counts = new Map<string, number>();
  return columns.map((col) => {
    const base = col.name || "column";
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    return seen === 0 ? base : `${base}_${seen + 1}`;
  });
}

export function exportRowsToJson(
  columns: readonly SqlResultColumn[],
  rows: readonly (readonly unknown[])[],
): string {
  const keys = uniqueColumnKeys(columns);
  const objects = rows.map((row) => {
    const entry: Record<string, unknown> = {};
    for (let i = 0; i < keys.length; i += 1) {
      entry[keys[i]!] = row[i] === undefined ? null : row[i];
    }
    return entry;
  });
  return JSON.stringify(objects, null, 2);
}

export function exportRowsToInsertSql(input: {
  readonly driver: SqlDriver;
  readonly tableName: string;
  readonly schema?: string | null;
  readonly columns: readonly SqlResultColumn[];
  readonly rows: readonly (readonly unknown[])[];
}): string {
  if (input.columns.length === 0 || input.rows.length === 0) return "";
  const target = qualifySqlTable(input.driver, input.schema, input.tableName);
  const colList = input.columns.map((col) => quoteSqlIdentifier(input.driver, col.name)).join(", ");
  return input.rows
    .map((row) => {
      const values = input.columns
        .map((_, idx) => formatSqlLiteral(input.driver, row[idx]))
        .join(", ");
      return `INSERT INTO ${target} (${colList}) VALUES (${values});`;
    })
    .join("\n");
}

function tryFormatJsonString(raw: string): string | null {
  const trimmed = raw.trim();
  if (
    !(trimmed.startsWith("{") && trimmed.endsWith("}")) &&
    !(trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return null;
  }
}

export function formatCellDisplay(value: unknown): FormattedCellDisplay {
  if (value === null || value === undefined) {
    return { kind: "null", text: "NULL", fullText: "NULL", isLong: false };
  }
  if (typeof value === "boolean") {
    const text = value ? "true" : "false";
    return { kind: "boolean", text, fullText: text, isLong: false };
  }
  if (typeof value === "number" || typeof value === "bigint") {
    const text = String(value);
    return { kind: "number", text, fullText: text, isLong: text.length > MAX_INLINE_CELL_LENGTH };
  }
  if (typeof value === "object") {
    const fullText = JSON.stringify(value, null, 2);
    const compact = JSON.stringify(value);
    const isLong = compact.length > MAX_INLINE_CELL_LENGTH;
    return {
      kind: "json",
      text: isLong ? `${compact.slice(0, MAX_INLINE_CELL_LENGTH)}...` : compact,
      fullText,
      isLong,
    };
  }
  const str = String(value);
  if (/^0x[0-9a-f]+/i.test(str) && str.length >= 4) {
    const isLong = str.length > MAX_INLINE_CELL_LENGTH;
    return {
      kind: "blob",
      text: isLong ? `${str.slice(0, MAX_INLINE_CELL_LENGTH)}...` : str,
      fullText: str,
      isLong,
    };
  }
  const prettyJson = tryFormatJsonString(str);
  if (prettyJson !== null) {
    const isLong = str.length > MAX_INLINE_CELL_LENGTH;
    return {
      kind: "json",
      text: isLong ? `${str.slice(0, MAX_INLINE_CELL_LENGTH)}...` : str,
      fullText: prettyJson,
      isLong,
    };
  }
  const singleLine = str.replaceAll("\r\n", " ").replaceAll("\n", " ");
  const isLong = singleLine.length > MAX_INLINE_CELL_LENGTH || str.includes("\n");
  return {
    kind: "text",
    text:
      singleLine.length > MAX_INLINE_CELL_LENGTH
        ? `${singleLine.slice(0, MAX_INLINE_CELL_LENGTH)}...`
        : singleLine,
    fullText: str,
    isLong,
  };
}

interface StatementRange {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

function splitSqlStatementRanges(sql: string): StatementRange[] {
  const ranges: StatementRange[] = [];
  let start = 0;
  let i = 0;
  const len = sql.length;

  const pushRange = (end: number) => {
    const raw = sql.slice(start, end);
    const leadingWs = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed.length > 0) {
      ranges.push({
        start: start + leadingWs,
        end: start + leadingWs + trimmed.length,
        text: trimmed,
      });
    }
  };

  while (i < len) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    if (ch === "-" && next === "-") {
      i += 2;
      while (i < len && sql[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < len && !(sql[i] === "*" && sql[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (ch === "'") {
      i += 1;
      while (i < len) {
        if (sql[i] === "\\" && i + 1 < len) {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < len) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === "`") {
      i += 1;
      while (i < len) {
        if (sql[i] === "`") {
          if (sql[i + 1] === "`") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === "$") {
      const match = sql.slice(i).match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (match) {
        const tag = match[0];
        const closeIdx = sql.indexOf(tag, i + tag.length);
        i = closeIdx === -1 ? len : closeIdx + tag.length;
        continue;
      }
    }
    if (ch === ";") {
      pushRange(i);
      start = i + 1;
    }
    i += 1;
  }

  pushRange(len);
  return ranges;
}

export function extractActiveSqlStatement(
  fullSql: string,
  selectionStart: number,
  selectionEnd: number,
): string {
  const from = Math.max(0, Math.min(selectionStart, selectionEnd));
  const to = Math.max(from, Math.max(selectionStart, selectionEnd));
  if (to > from) {
    const selected = fullSql.slice(from, to).trim();
    if (selected.length > 0) return selected;
  }
  const ranges = splitSqlStatementRanges(fullSql);
  if (ranges.length === 0) return "";
  const containing = ranges.find((r) => from >= r.start && from <= r.end + 1);
  if (containing) return containing.text;
  const previous = [...ranges].reverse().find((r) => r.end < from);
  return previous?.text ?? ranges[0]!.text;
}

export function buildCodeMirrorSqlSchema(
  schemas: readonly SqlSchemaGroup[],
  columnsByKey: Readonly<Record<string, readonly string[]>>,
): Record<string, readonly string[]> {
  const schemaMap: Record<string, readonly string[]> = {};
  for (const schema of schemas) {
    for (const table of schema.tables) {
      const key = `${schema.name}.${table.name}`;
      const cols = columnsByKey[key] ?? [];
      schemaMap[key] = cols;
      if (!(table.name in schemaMap) || cols.length > 0) {
        schemaMap[table.name] = cols;
      }
    }
  }
  return schemaMap;
}

export function formatSqlText(sql: string, driver: SqlDriver): string {
  const trimmed = sql.trim();
  if (!trimmed) return sql;
  const language = driver === "postgres" ? "postgresql" : driver === "mysql" ? "mysql" : "sqlite";
  try {
    return formatSql(sql, {
      language,
      keywordCase: "upper",
      tabWidth: 2,
    });
  } catch {
    return sql;
  }
}

export function parseEditedCellInput(
  raw: string,
  originalValue: unknown,
  columnType?: string,
): unknown {
  if (raw === "") {
    if (typeof originalValue === "string") return "";
    return null;
  }
  const lowerType = (columnType ?? "").toLowerCase();
  if (typeof originalValue === "boolean" || lowerType.includes("bool")) {
    const lowered = raw.trim().toLowerCase();
    if (lowered === "true" || lowered === "1") return true;
    if (lowered === "false" || lowered === "0") return false;
  }
  if (
    typeof originalValue === "number" ||
    /\b(int|integer|bigint|smallint|numeric|decimal|real|float|double)\b/.test(lowerType)
  ) {
    const trimmed = raw.trim();
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isSafeInteger(num) || trimmed.includes(".")) {
        return Number.isFinite(num) ? num : raw;
      }
      return trimmed;
    }
  }
  if (typeof originalValue === "object" && originalValue !== null) {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return raw;
    }
  }
  return raw;
}

export function buildSelectPreviewSql(
  driver: SqlDriver,
  schema: string | null | undefined,
  table: string,
  limit = 100,
): string {
  const target = qualifySqlTable(driver, schema, table);
  return `SELECT *\nFROM ${target}\nLIMIT ${limit};`;
}

export function buildPrimaryKeyRowId(
  primaryKeys: readonly string[],
  pkValues: Readonly<Record<string, unknown>>,
): string {
  return JSON.stringify(primaryKeys.map((pk) => pkValues[pk] ?? null));
}

export function formatDurationMs(durationMs: number): string {
  if (durationMs < 1000) return `${Math.max(0, Math.round(durationMs))} ms`;
  return `${(durationMs / 1000).toFixed(2)} s`;
}
