export type SqlDriver = "postgres" | "mysql" | "sqlite";

export type SqlEnvironment = "local" | "dev" | "staging" | "prod";

export type SqlFilterOp = "=" | "!=" | "like" | "contains" | ">" | "<" | "is_null" | "is_not_null";

export interface SqlCapabilities {
  readonly ok?: boolean;
  readonly postgres: boolean;
  readonly mysql: boolean;
  readonly sqlite: boolean;
  readonly authRequired: boolean;
}

export interface SqlSslConfig {
  readonly enabled: boolean;
  readonly rejectUnauthorized: boolean;
}

export interface SqlSshConfig {
  readonly enabled: boolean;
  readonly mode?: "direct" | "ssh-config";
  readonly host?: string;
  readonly port?: number;
  readonly username?: string;
  readonly privateKeyPath?: string;
  readonly sshConfigHost?: string;
}

export interface SqlConnectionProfile {
  readonly id: string;
  readonly name: string;
  readonly driver: SqlDriver;
  readonly environment: SqlEnvironment;
  readonly color?: string | null;
  readonly readOnly: boolean;
  readonly host?: string;
  readonly port?: number;
  readonly database?: string;
  readonly username?: string;
  readonly filePath?: string;
  readonly ssl?: SqlSslConfig;
  readonly ssh?: SqlSshConfig;
  readonly hasPassword: boolean;
  readonly hasSshPassphrase: boolean;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface SqlConnectionSaveInput {
  readonly id?: string;
  readonly name: string;
  readonly driver: SqlDriver;
  readonly environment: SqlEnvironment;
  readonly color?: string | null;
  readonly readOnly: boolean;
  readonly host?: string;
  readonly port?: number;
  readonly database?: string;
  readonly username?: string;
  readonly password?: string;
  readonly clearPassword?: boolean;
  readonly filePath?: string;
  readonly ssl?: SqlSslConfig;
  readonly ssh?: SqlSshConfig;
}

export interface SqlConnectionTestInput {
  readonly connectionId?: string;
  readonly id?: string;
  readonly name?: string;
  readonly driver?: SqlDriver;
  readonly environment?: SqlEnvironment;
  readonly readOnly?: boolean;
  readonly host?: string;
  readonly port?: number;
  readonly database?: string;
  readonly username?: string;
  readonly password?: string;
  readonly filePath?: string;
  readonly ssl?: SqlSslConfig;
  readonly ssh?: SqlSshConfig;
}

export interface SqlConnectionTestResult {
  readonly ok: true;
  readonly driver: SqlDriver;
  readonly serverVersion: string;
  readonly database: string | null;
  readonly readOnly: boolean;
  readonly latencyMs: number;
}

export interface SqlConnectionSaveResult {
  readonly ok: true;
  readonly connection: SqlConnectionProfile;
}

export interface SqlConnectionDeleteResult {
  readonly ok: true;
  readonly deleted: boolean;
  readonly id: string;
}

export interface SqlConnectionsListResult {
  readonly ok: true;
  readonly connections: readonly SqlConnectionProfile[];
}

export interface SqlTableObject {
  readonly name: string;
  readonly type: "table" | "view" | "materialized_view";
  readonly rowEstimate: number | null;
}

export interface SqlSchemaGroup {
  readonly name: string;
  readonly tables: readonly SqlTableObject[];
}

export interface SqlDatabasesResult {
  readonly ok: true;
  readonly databases: readonly string[];
  readonly currentDatabase: string | null;
}

export interface SqlObjectsResult {
  readonly ok: true;
  readonly database: string;
  readonly schemas: readonly SqlSchemaGroup[];
}

export interface SqlColumnDetail {
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly defaultValue: string | null;
  readonly isPrimaryKey: boolean;
  readonly isForeignKey: boolean;
}

export interface SqlIndexDetail {
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
  readonly primary: boolean;
  readonly definition: string;
}

export interface SqlForeignKeyDetail {
  readonly name: string;
  readonly column: string;
  readonly referencedTable: string;
  readonly referencedColumn: string;
}

export interface SqlTableDetail {
  readonly ok: true;
  readonly database: string;
  readonly schema: string;
  readonly table: string;
  readonly columns: readonly SqlColumnDetail[];
  readonly indexes: readonly SqlIndexDetail[];
  readonly foreignKeys: readonly SqlForeignKeyDetail[];
  readonly ddl: string;
}

export interface SqlResultColumn {
  readonly name: string;
  readonly dataType: string;
}

export interface SqlQueryResult {
  readonly ok: true;
  readonly queryId: string;
  readonly command: string;
  readonly columns: readonly SqlResultColumn[];
  readonly rows: readonly (readonly unknown[])[];
  readonly rowCount: number;
  readonly affectedRows: number;
  readonly hasMore: boolean;
  readonly truncated: boolean;
  readonly durationMs: number;
}

export interface SqlQueryCancelResult {
  readonly ok: true;
  readonly queryId: string;
  readonly cancelled: boolean;
}

export interface SqlTableFilter {
  readonly column: string;
  readonly op: SqlFilterOp;
  readonly value: string;
}

export interface SqlTableRowsInput {
  readonly connectionId: string;
  readonly database?: string;
  readonly schema?: string;
  readonly table: string;
  readonly limit: number;
  readonly offset: number;
  readonly orderBy?: string;
  readonly orderDir?: "asc" | "desc";
  readonly filterColumn?: string;
  readonly filterOp?: SqlFilterOp;
  readonly filterValue?: string;
}

export interface SqlTableRowsResult {
  readonly ok: true;
  readonly columns: readonly SqlResultColumn[];
  readonly rows: readonly (readonly unknown[])[];
  readonly hasMore: boolean;
  readonly primaryKeys: readonly string[];
  readonly durationMs: number;
}

export interface SqlStagedRowInsert {
  readonly tempId: string;
  readonly values: Readonly<Record<string, unknown>>;
}

export interface SqlStagedRowUpdate {
  readonly rowKey: string;
  readonly key: Readonly<Record<string, unknown>>;
  readonly values: Readonly<Record<string, unknown>>;
}

export interface SqlStagedChanges {
  readonly inserts: readonly SqlStagedRowInsert[];
  readonly updates: readonly SqlStagedRowUpdate[];
  readonly deletes: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

export interface SqlApplyUpdatePayload {
  readonly key: Readonly<Record<string, unknown>>;
  readonly values: Readonly<Record<string, unknown>>;
}

export interface SqlApplyChangesInput {
  readonly connectionId: string;
  readonly database?: string;
  readonly schema?: string;
  readonly table: string;
  readonly primaryKeys: readonly string[];
  readonly inserts?: readonly Readonly<Record<string, unknown>>[];
  readonly updates?: readonly SqlApplyUpdatePayload[];
  readonly deletes?: readonly Readonly<Record<string, unknown>>[];
  readonly dryRun?: boolean;
}

export interface SqlApplyChangesDryRunResult {
  readonly ok: true;
  readonly dryRun: true;
  readonly statements: readonly string[];
}

export interface SqlApplyChangesCommitResult {
  readonly ok: true;
  readonly applied: {
    readonly inserted: number;
    readonly updated: number;
    readonly deleted: number;
  };
  readonly statements: readonly string[];
}

export interface SqlHistoryItem {
  readonly id: string;
  readonly connectionId: string;
  readonly databaseName: string | null;
  readonly sqlText: string;
  readonly status: "ok" | "error" | "cancelled" | string;
  readonly durationMs: number;
  readonly rowCount: number;
  readonly errorMessage: string | null;
  readonly executedAt: string;
}

export interface SqlHistoryListResult {
  readonly ok: true;
  readonly items: readonly SqlHistoryItem[];
  readonly total: number;
}

export interface SqlDeleteCountResult {
  readonly ok: true;
  readonly deleted: number;
}

export interface SqlSavedQueryItem {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly connectionId: string | null;
  readonly databaseName: string | null;
  readonly sqlText: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SqlSavedQueryListResult {
  readonly ok: true;
  readonly items: readonly SqlSavedQueryItem[];
}

export interface SqlSavedQuerySaveInput {
  readonly id?: string;
  readonly name: string;
  readonly folder?: string;
  readonly connectionId?: string | null;
  readonly databaseName?: string | null;
  readonly sqlText: string;
}

export interface SqlSavedQuerySaveResult {
  readonly ok: true;
  readonly item: SqlSavedQueryItem;
}

export interface SqlQueryTab {
  readonly id: string;
  readonly kind: "query";
  readonly title: string;
  readonly sql: string;
  readonly connectionId: string | null;
  readonly database: string | null;
  readonly savedQueryId?: string | null;
}

export interface SqlTableTab {
  readonly id: string;
  readonly kind: "table";
  readonly title: string;
  readonly connectionId: string;
  readonly database: string | null;
  readonly schema: string;
  readonly table: string;
}

export interface SqlStructureTab {
  readonly id: string;
  readonly kind: "structure";
  readonly title: string;
  readonly connectionId: string;
  readonly database: string | null;
  readonly schema: string;
  readonly table: string;
}

export type SqlWorkspaceTab = SqlQueryTab | SqlTableTab | SqlStructureTab;
