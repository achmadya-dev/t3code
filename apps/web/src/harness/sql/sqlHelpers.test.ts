import { describe, expect, it } from "vite-plus/test";

import {
  buildCodeMirrorSqlSchema,
  buildPrimaryKeyRowId,
  buildSelectPreviewSql,
  exportRowsToCsv,
  exportRowsToInsertSql,
  exportRowsToJson,
  extractActiveSqlStatement,
  formatCellDisplay,
  formatSqlLiteral,
  formatSqlText,
  parseEditedCellInput,
  qualifySqlTable,
  quoteSqlIdentifier,
} from "./sqlHelpers";

describe("sqlHelpers", () => {
  it("quotes identifiers and qualifies tables per dialect", () => {
    expect(quoteSqlIdentifier("postgres", 'weird"table')).toBe('"weird""table"');
    expect(quoteSqlIdentifier("sqlite", 'a"b')).toBe('"a""b"');
    expect(quoteSqlIdentifier("mysql", "my`table")).toBe("`my``table`");

    expect(qualifySqlTable("postgres", "public", "users")).toBe('"public"."users"');
    expect(qualifySqlTable("mysql", "app", "orders")).toBe("`app`.`orders`");
    expect(qualifySqlTable("sqlite", "main", "users")).toBe('"users"');
  });

  it("formats SQL literals per dialect", () => {
    expect(formatSqlLiteral("postgres", null)).toBe("NULL");
    expect(formatSqlLiteral("postgres", true)).toBe("TRUE");
    expect(formatSqlLiteral("sqlite", true)).toBe("1");
    expect(formatSqlLiteral("sqlite", false)).toBe("0");
    expect(formatSqlLiteral("postgres", "it's")).toBe("'it''s'");
    expect(formatSqlLiteral("mysql", "a\\b'c")).toBe("'a\\\\b''c'");
    expect(formatSqlLiteral("postgres", { ok: true })).toBe("'{\"ok\":true}'");
  });

  it("exports CSV using RFC 4180 escaping", () => {
    const csv = exportRowsToCsv(
      [
        { name: "id", dataType: "int" },
        { name: "note", dataType: "text" },
      ],
      [
        [1, 'hello, "world"'],
        [2, "line1\nline2"],
        [3, null],
      ],
    );
    expect(csv).toBe('id,note\r\n1,"hello, ""world"""\r\n2,"line1\nline2"\r\n3,');
  });

  it("exports pretty JSON and disambiguates duplicate column names", () => {
    const json = exportRowsToJson(
      [
        { name: "id", dataType: "int" },
        { name: "id", dataType: "int" },
      ],
      [[1, 99]],
    );
    expect(JSON.parse(json)).toEqual([{ id: 1, id_2: 99 }]);
  });

  it("exports SQL INSERT statements per dialect", () => {
    const pgSql = exportRowsToInsertSql({
      driver: "postgres",
      schema: "public",
      tableName: "users",
      columns: [
        { name: "id", dataType: "int" },
        { name: "name", dataType: "text" },
        { name: "active", dataType: "bool" },
      ],
      rows: [[1, "O'Reilly", true]],
    });
    expect(pgSql).toBe(
      'INSERT INTO "public"."users" ("id", "name", "active") VALUES (1, \'O\'\'Reilly\', TRUE);',
    );

    const mysqlSql = exportRowsToInsertSql({
      driver: "mysql",
      schema: "shop",
      tableName: "items",
      columns: [
        { name: "id", dataType: "int" },
        { name: "label", dataType: "varchar" },
      ],
      rows: [[7, "a\\b"]],
    });
    expect(mysqlSql).toBe("INSERT INTO `shop`.`items` (`id`, `label`) VALUES (7, 'a\\\\b');");
  });

  it("formats cell displays for null, boolean, number, blob, json, and text", () => {
    expect(formatCellDisplay(null).kind).toBe("null");
    expect(formatCellDisplay(false)).toMatchObject({ kind: "boolean", text: "false" });
    expect(formatCellDisplay(42)).toMatchObject({ kind: "number", text: "42" });
    expect(formatCellDisplay("0xdeadbeef").kind).toBe("blob");
    expect(formatCellDisplay('{"a":1}')).toMatchObject({
      kind: "json",
      fullText: '{\n  "a": 1\n}',
      isLong: false,
    });
    const longText = "x".repeat(160);
    const formattedLong = formatCellDisplay(longText);
    expect(formattedLong.kind).toBe("text");
    expect(formattedLong.isLong).toBe(true);
    expect(formattedLong.fullText).toBe(longText);
  });

  it("extracts selection or active SQL statement around cursor including dollar quotes", () => {
    const script =
      "SELECT 1;\nSELECT 'a;b' AS s;\nCREATE FUNCTION f() RETURNS void AS $$ BEGIN SELECT 2; END; $$ LANGUAGE plpgsql;\nSELECT 3;";
    expect(extractActiveSqlStatement(script, 0, 8)).toBe("SELECT 1");
    expect(extractActiveSqlStatement(script, 2, 2)).toBe("SELECT 1");
    expect(extractActiveSqlStatement(script, 14, 14)).toBe("SELECT 'a;b' AS s");
    const dollarIdx = script.indexOf("SELECT 2");
    expect(extractActiveSqlStatement(script, dollarIdx, dollarIdx)).toContain(
      "$$ LANGUAGE plpgsql",
    );
    const tailIdx = script.indexOf("SELECT 3") + 2;
    expect(extractActiveSqlStatement(script, tailIdx, tailIdx)).toBe("SELECT 3");
  });

  it("builds CodeMirror SQL schema maps with qualified and unqualified table keys", () => {
    const map = buildCodeMirrorSqlSchema(
      [
        {
          name: "public",
          tables: [
            { name: "users", type: "table", rowEstimate: 10 },
            { name: "orders", type: "view", rowEstimate: null },
          ],
        },
      ],
      { "public.users": ["id", "email"] },
    );
    expect(map["public.users"]).toEqual(["id", "email"]);
    expect(map.users).toEqual(["id", "email"]);
    expect(map["public.orders"]).toEqual([]);
  });

  it("formats SQL text cleanly and parses edited cells", () => {
    expect(formatSqlText("select id,name from users where id=1", "postgres")).toContain("SELECT");
    expect(parseEditedCellInput("true", false, "boolean")).toBe(true);
    expect(parseEditedCellInput("42", 1, "integer")).toBe(42);
    expect(parseEditedCellInput("9007199254740993", 1, "bigint")).toBe("9007199254740993");
    expect(parseEditedCellInput("", 1, "integer")).toBeNull();
    expect(parseEditedCellInput("", "abc", "text")).toBe("");
    expect(buildSelectPreviewSql("postgres", "public", "users", 50)).toBe(
      'SELECT *\nFROM "public"."users"\nLIMIT 50;',
    );
    expect(buildPrimaryKeyRowId(["tenant_id", "id"], { tenant_id: "t1", id: 5 })).toBe('["t1",5]');
  });
});
